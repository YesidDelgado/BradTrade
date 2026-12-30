/**
 * Robot: ciclo continuo del servidor, con o sin la interfaz abierta y con o sin IA. Evalúa cada estrategia activa una vez por
 * vela cerrada y decide qué hacer con la señal según el modo de autonomía.
 */
import { aligned } from "../shared/options.ts";
import { candlesNeeded, prepare } from "../shared/strategies.ts";
import { AUTONOMY, type AutonomyMode, type Env, type Instrument, type RobotState, type RobotStatus, type Signal, type Strategy } from "../shared/types.ts";
import type { Account } from "./account.ts";
import type { Bus } from "./bus.ts";
import { now, type Db, type Row } from "./db.ts";
import { AppError, errorText } from "./errors.ts";
import type { Engine } from "./exec/engine.ts";
import type { Risk } from "./exec/risk.ts";
import type { Hub } from "./market/hub.ts";
import type { Notices } from "./notices.ts";
import { pool } from "./quant/scanner.ts";

export type VetoInput = { strategy: Strategy; instrument: Instrument; direction: Signal["direction"]; checks: Signal["checks"]; env: Env };
export type Advice = { enter: boolean; why: string };
/** Con tantos descartes que habrían ganado, la IA opina pero deja de decidir. */
const DOUBT = 30;
type Saved = { status: RobotStatus; mode: AutonomyMode; since: string | null };
type Found = { s: Strategy; i: Instrument; signalId: number; direction: Signal["direction"]; checks: Signal["checks"]; confirmations: number; candleT: number; validUntil: number; /** La IA la aprobó. */ liked?: boolean };

const toSignal = (r: Row): Signal => ({ id: Number(r.id), env: r.env as Env, strategyId: Number(r.strategy_id), strategyVersion: Number(r.strategy_version), strategyName: String(r.strategy_name), instrumentId: String(r.instrument_id), symbol: String(r.symbol), timeframe: Number(r.tf), candleT: Number(r.candle_t), direction: r.direction as Signal["direction"], price: Number(r.price), checks: JSON.parse(String(r.checks)) as Signal["checks"], outcome: String(r.outcome), ai: r.ai as Signal["ai"], aiWhy: r.ai_why as string | null, shadow: r.shadow as number | null, createdAt: String(r.created_at) });
/** La prueba histórica entra al abrir la vela siguiente: solo se evalúan velas recién cerradas y la orden debe salir enseguida. */
export const readSec = (tf: number) => Math.min(15, Math.max(8, tf * 0.05));
export const sendSec = (tf: number) => readSec(tf) + 10;
const MAX_VETOES = 6;
/** Tiempo que se reserva para enviar las órdenes: la práctica no espera a la IA más allá de esto. */
const SEND_MS = 10_000;

export function createRobot(deps: { db: Db; bus: Bus; notices: Notices; hub: Hub; risk: Risk; account: Account; strategies: { active(env: Env): Strategy[] }; engine(): Engine; maxInstruments(): number; /** Opinión de la IA sobre una señal; null si no respondió. */ advise(v: VetoInput): Promise<Advice | null>; aiReady(): boolean; /** La persona pidió que la IA revise también sus estrategias. */ vetoOn(): boolean; /** El laboratorio está encendido: puede arrancar sin estrategias, porque las trae él. */ labOn(): boolean; /** Regla de práctica: opera seguido, pero nunca le quita el turno a las demás. */ isPractice(strategyId: number): boolean }) {
  const { db, bus, notices, hub, risk, account, strategies } = deps;
  const load = (env: Env): Saved => ({ status: "detenido", mode: "manual", since: null, ...db.getSetting<Partial<Saved>>("robot." + env) });
  const state: Record<Env, Saved> = { demo: load("demo"), real: load("real") };
  // REAL nunca arranca solo.
  if (state.real.status === "activo" || state.real.status === "pausado") state.real = { ...state.real, status: "detenido", since: null };
  const seen = new Map<string, number>();
  let running: Promise<void> | null = null;
  let settling: Promise<void> | null = null;
  let lastCycleAt: string | null = null;
  let lastCycleMs: number | null = null;
  let evaluated = 0;
  let message: string | null = null;

  const save = (env: Env) => {
    db.setSetting("robot." + env, state[env]);
    bus.changed("estado");
  };
  const label = (m: AutonomyMode) => AUTONOMY.find(([k]) => k === m)![1];
  function set(env: Env, status: RobotStatus, action: string, actor: "yo" | "sistema" = "yo") {
    state[env] = { ...state[env], status, since: status === "activo" ? now() : null };
    db.audit(actor, action, "Modo " + label(state[env].mode), env);
    save(env);
  }
  account.onSwitch((from) => {
    if (state[from].status === "activo") set(from, "pausado", "Pausó el robot por cambio de entorno", "sistema");
  });

  const inScope = (s: Strategy, env: Env): Instrument[] => {
    const all = hub.instruments().filter((i) => i.open);
    if (s.instruments.length) return all.filter((i) => s.instruments.includes(i.id));
    const allowed = risk.config(env).instruments;
    const iq = hub.source() === "iqoption";
    return all
      .filter((i) => (iq ? i.modes.some((m) => m.kind === s.mode && m.open) : true) && (!allowed.length || allowed.includes(i.id)))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite))
      .slice(0, deps.maxInstruments());
  };

  async function cycle(env: Env) {
    const started = Date.now();
    const found: Found[] = [];
    const jobs = strategies.active(env).flatMap((s) => inScope(s, env).map((i) => ({ s, i })));
    let count = 0;
    let failure: string | null = null;
    await pool(jobs, 5, async ({ s, i }) => {
      const at = hub.clock(i.id);
      const close = Math.floor(at / s.timeframe) * s.timeframe;
      const last = close - s.timeframe;
      const key = env + "|" + s.id + "|" + s.version + "|" + i.id;
      if (seen.get(key) === last || at - close < 1) return;
      if (!aligned(s.mode, close, s.timeframe * s.holdCandles)) return void seen.set(key, last); // desde esta vela no existe la duración exacta
      if (at - close > readSec(s.timeframe)) return void seen.set(key, last); // llegó tarde: espera la próxima vela
      try {
        const c = await hub.candles(i.id, s.timeframe, candlesNeeded(s), Math.max(500, (at - close) * 1000 - 200));
        const n = c.closed.length - 1;
        if (c.closed[n]?.t !== last) return; // la fuente aún no entrega la vela: se reintenta mientras valga
        seen.set(key, last);
        count++;
        const hit = prepare(s, c.closed)(n);
        if (!hit) return;
        const row = db.get(
          "INSERT INTO signals(env,strategy_id,strategy_version,strategy_name,instrument_id,symbol,tf,candle_t,direction,price,checks,outcome,created_at,hold,payout) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id",
          env, s.id, s.version, s.name, i.id, i.symbol, s.timeframe, last, hit.direction, c.closed[n].c, JSON.stringify(hit.checks), "Mostrada", now(), s.holdCandles, i.modes.find((m) => m.kind === s.mode)?.payout ?? null,
        );
        if (!row) return;
        // Si el robot opera solo, avisa la operación; una señal aparte sería ruido.
        if (state[env].mode === "manual" || state[env].mode === "asistido") notices.add({ kind: "senal", title: "Señal de " + (hit.direction === "alza" ? "compra" : "venta") + " en " + i.name, body: s.name + ": " + hit.checks.filter((k) => k.ok).map((k) => k.label).join(", ") + ".", link: "motor" });
        found.push({ s, i, signalId: Number(row.id), direction: hit.direction, checks: hit.checks, confirmations: hit.confirmations, candleT: last, validUntil: Date.now() + (close + sendSec(s.timeframe) - hub.clock(i.id)) * 1000 });
      } catch (e) {
        failure = i.symbol + ": " + errorText(e);
      }
    });
    if (found.length) bus.changed("senales");
    // Con varias señales a la vez, primero la de más condiciones cumplidas y luego la de mejor pago.
    const pay = (f: Found) => f.i.modes.find((m) => m.kind === f.s.mode)?.payout ?? 0;
    found.sort((a, b) => Number(deps.isPractice(a.s.id)) - Number(deps.isPractice(b.s.id)) || b.confirmations - a.confirmations || pay(b) - pay(a));
    // Las consultas a la IA van juntas: en fila, las últimas saldrían tarde.
    const vetoes = found.map((f, k) => ask(env, f, k));
    // En DEMO la IA opina sobre las reglas del robot, pero no las frena ni las demora: su orden sale cuando la midió el historial.
    const free = (f: Found) => env === "demo" && f.s.origin === "laboratorio" && !deps.isPractice(f.s.id);
    // En la práctica la IA ordena, no frena: primero las que aprobó a tiempo. La regla principal no espera a esto.
    const main = [...found.entries()].filter(([, f]) => !deps.isPractice(f.s.id));
    const later = [...found.entries()].filter(([, f]) => deps.isPractice(f.s.id));
    const order = async function* () {
      yield* main;
      if (later.length) {
        let timer: NodeJS.Timeout | undefined;
        const enough = new Promise<void>((ok) => (timer = setTimeout(ok, Math.max(0, Math.min(...later.map(([, f]) => f.validUntil)) - SEND_MS - Date.now()))));
        await Promise.race([Promise.allSettled(later.map(([k]) => vetoes[k])), enough]);
        clearTimeout(timer);
      }
      yield* later.sort(([, a], [, b]) => Number(b.liked ?? false) - Number(a.liked ?? false));
    };
    for await (const [k, f] of order()) {
      const outcome = await act(env, f, free(f) || deps.isPractice(f.s.id) ? Promise.resolve(null) : vetoes[k]).catch((e: unknown) => errorText(e));
      db.run("UPDATE signals SET outcome=? WHERE id=?", outcome.slice(0, 400), f.signalId);
      bus.changed("senales");
    }
    await Promise.allSettled(vetoes);
    if (found.length) bus.changed("senales");
    if (count) evaluated += count;
    lastCycleAt = now();
    lastCycleMs = Date.now() - started;
    message = failure;
  }

  /** Señales con opinión de la IA y resultado conocido, se hayan operado o no. */
  function record(practice?: boolean) {
    // La práctica se juzga aparte: no debe decidir si la IA frena a la regla principal.
    const group = practice === undefined ? "" : " AND strategy_id " + (practice ? "" : "NOT ") + "IN (SELECT strategy_id FROM lab_trials WHERE json_extract(study,'$.practice')=1)";
    const of = (ai: string) => {
      const r = db.get("SELECT count(*) n, coalesce(sum(shadow>0),0) w, coalesce(sum(shadow),0) s FROM signals WHERE ai=? AND shadow IS NOT NULL" + group, ai)!;
      return { n: Number(r.n), wins: Number(r.w), net: Math.round(Number(r.s) * 100) / 100 };
    };
    const pass = of("pasar");
    return { enter: of("entrar"), pass, trusted: pass.n < DOUBT || pass.net <= 0 };
  }
  /** Anota cómo terminó cada señal que la IA revisó, por unidad arriesgada y con los precios del bróker. */
  async function settle() {
    const rows = db.all("SELECT id, instrument_id, tf, candle_t, direction, hold, payout FROM signals WHERE ai IS NOT NULL AND shadow IS NULL AND hold IS NOT NULL AND payout IS NOT NULL AND created_at>? ORDER BY id LIMIT 40", new Date(Date.now() - 2 * 86_400_000).toISOString());
    let done = 0;
    for (const r of rows) {
      const tf = Number(r.tf);
      // Con la hora del bróker, que es la de sus velas.
      if (hub.clock(String(r.instrument_id)) < Number(r.candle_t) + tf * (Number(r.hold) + 1) + 5) continue;
      const c = (await hub.candles(String(r.instrument_id), tf, 1000, 30_000).catch(() => null))?.closed;
      const first = c?.find((x) => x.t === Number(r.candle_t) + tf);
      const last = c?.find((x) => x.t === Number(r.candle_t) + tf * Number(r.hold));
      if (!first || !last) continue;
      const move = (last.c - first.o) * (r.direction === "alza" ? 1 : -1);
      db.run("UPDATE signals SET shadow=? WHERE id=?", move > 0 ? Number(r.payout) : move < 0 ? -1 : 0, Number(r.id));
      done++;
    }
    if (done) bus.changed("senales", "mercado");
  }
  /** La IA revisa cada señal del robot. Si no responde a tiempo, decide la regla medida. En DEMO su opinión sobre las reglas del robot solo se anota. */
  async function ask(env: Env, f: Found, k: number): Promise<string | null> {
    const st = state[env];
    const own = f.s.origin === "laboratorio";
    if (st.status !== "activo" || (st.mode !== "autonomo" && st.mode !== "semiautonomo") || !deps.aiReady() || (!own && !deps.vetoOn())) return null;
    // En DEMO, la señal que no alcanza a consultarse también se intenta, sin opinión: si hay lugar, no se pierde.
    if (k >= MAX_VETOES) return own && env === "demo" ? null : "No se envió: había otras señales mejores";
    const a = await deps.advise({ strategy: f.s, instrument: f.i, direction: f.direction, checks: f.checks, env });
    if (!a) return null;
    db.run("UPDATE signals SET ai=?, ai_why=? WHERE id=?", a.enter ? "entrar" : "pasar", a.why.slice(0, 300), f.signalId);
    f.liked = a.enter;
    if (deps.isPractice(f.s.id)) return null;
    return a.enter || (own && !record(deps.isPractice(f.s.id)).trusted) ? null : "La IA la descartó: " + a.why;
  }
  async function act(env: Env, f: Found, veto: Promise<string | null>): Promise<string> {
    const st = state[env];
    if (st.mode === "manual") return "Mostrada: modo manual";
    if (st.status !== "activo") return "Mostrada: robot en pausa";
    if (env !== account.env()) return "Mostrada: cambió el entorno";
    if (!f.i.modes.some((m) => m.kind === f.s.mode && m.executable)) return "Solo análisis: este instrumento no se ejecuta en BradTrade";
    if (env === "real" && !account.armed()) return "Mostrada: ejecución REAL bloqueada";
    const auto = st.mode !== "asistido";
    const no = await veto;
    if (no) return no;
    if (deps.isPractice(f.s.id)) {
      const u = risk.usage(env);
      const c = risk.config(env);
      if (u.open >= c.maxOpen || (c.sizing === "fijo" && u.exposure + c.amount > c.maxExposure)) return "No se envió: ya usa todo tu límite de operaciones abiertas (" + u.open + ")";
    }
    // Pudo pausarse mientras la IA respondía.
    if (state[env].status !== "activo") return "Mostrada: robot en pausa";
    const o = await deps.engine().submit(
      {
        key: [env, f.s.id, f.i.id, f.s.timeframe, f.candleT].join("|"), env, origin: "robot", instrumentId: f.i.id, mode: f.s.mode, direction: f.direction, durationSec: f.s.timeframe * f.s.holdCandles, strategyId: f.s.id, strategyVersion: f.s.version,
        signalId: f.signalId, timeframe: f.s.timeframe, reason: f.s.name + ": " + f.checks.map((k) => (k.ok ? "✓ " : "✗ ") + k.label).join(", "), validUntil: f.validUntil,
      },
      !auto,
    );
    return { propuesta: "Propuesta: espera tu aprobación", rechazada: "Rechazada por riesgo: " + (o.message ?? ""), abierta: "Ejecutada", incierta: "Enviada sin confirmación", fallida: "No se ejecutó: " + (o.message ?? "") }[o.status as string] ?? o.status;
  }

  return {
    state: (env: Env): RobotState => ({ ...state[env], lastCycleAt, lastCycleMs, evaluated, message }),
    mode: (env: Env) => state[env].mode,
    tick() {
      const env = account.env();
      const s = state[env].status;
      if (running || (s !== "activo" && s !== "pausado")) return;
      running = cycle(env).catch((e: unknown) => void (message = errorText(e))).finally(() => (running = null));
    },
    record,
    settle: () => (settling ??= settle().catch(() => undefined).finally(() => (settling = null))),
    idle: async () => {
      await running;
      await settling;
    },
    start(env: Env) {
      if (env !== account.env()) throw new AppError("Cambia primero a ese entorno.", 409);
      if (state[env].status === "emergencia") throw new AppError("Hay una parada de emergencia. Rearma el robot primero.", 409);
      if (!strategies.active(env).length && !(env === "demo" && deps.labOn())) throw new AppError("Activa al menos una estrategia para " + env.toUpperCase() + ".", 409);
      if (env === "real" && state.real.mode !== "manual" && !account.armed()) throw new AppError("Habilita la ejecución REAL en Ajustes, Cuentas o usa el modo Manual.", 409);
      set(env, "activo", "Inició el robot");
    },
    pause(env: Env) {
      if (state[env].status !== "activo") throw new AppError("El robot no está activo.", 409);
      set(env, "pausado", "Pausó el robot");
    },
    stop(env: Env) {
      if (state[env].status === "emergencia") throw new AppError("Hay una parada de emergencia. Rearma el robot primero.", 409);
      set(env, "detenido", "Detuvo el robot");
    },
    setMode(env: Env, mode: AutonomyMode) {
      if (state[env].status === "activo" && env === "real" && mode !== "manual" && !account.armed()) throw new AppError("Habilita la ejecución REAL en Ajustes, Cuentas antes de usar ese modo.", 409);
      state[env] = { ...state[env], mode };
      db.audit("yo", "Cambió el modo a " + label(mode), "", env);
      save(env);
    },
    /** Corta en el acto toda orden nueva. Lo ya aceptado por el bróker no se puede cancelar: se sigue hasta su cierre. */
    kill() {
      deps.engine().setEmergency(true);
      for (const env of ["demo", "real"] as const) set(env, "emergencia", "PARADA DE EMERGENCIA");
      account.disarm("Parada de emergencia");
      const open = deps.engine().counts("demo").openOrders + deps.engine().counts("real").openOrders;
      notices.add({ kind: "riesgo", level: "critico", title: "Parada de emergencia activada", body: open ? "Hay " + open + " operaciones abiertas en el bróker: no se pueden cancelar y se vigilan hasta su cierre." : "No hay operaciones abiertas.", link: "panel" });
    },
    rearm() {
      deps.engine().setEmergency(false);
      for (const env of ["demo", "real"] as const) if (state[env].status === "emergencia") set(env, "detenido", "Rearmó el robot");
    },
    wasEmergency: () => state.demo.status === "emergencia" || state.real.status === "emergencia",
    signals: (env: Env, limit = 200) => db.all("SELECT * FROM signals WHERE env=? ORDER BY id DESC LIMIT ?", env, limit).map(toSignal),
  };
}
export type Robot = ReturnType<typeof createRobot>;
