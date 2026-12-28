/**
 * Laboratorio: busca reglas, las prueba con datos históricos, pone a operar en DEMO las que pasan y retira las que fallan.
 *
 * Trabaja solo y sin pedir permiso, pero únicamente en DEMO. No envía órdenes: activa una estrategia y el robot la opera con las
 * mismas reglas de riesgo que cualquier otra. La IA propone qué estudiar; quien decide si una regla pasa es la medición.
 */
import { Worker } from "node:worker_threads";
import { tool } from "ai";
import { z } from "zod";
import { breakevenFor, metrics } from "../../shared/stats.ts";
import { KINDS, STRATEGIES } from "../../shared/strategies.ts";
import { tfLabel, type LabCandidate, type LabNote, type LabRule, type LabState, type LabStudy, type LabTrial, type LabTrialStatus, type OptionKind } from "../../shared/types.ts";
import type { Account } from "../account.ts";
import type { Ai } from "../ai/providers.ts";
import type { Bus } from "../bus.ts";
import type { IqConnector } from "../broker/iqoption/connector.ts";
import { now, type Db } from "../db.ts";
import { AppError, errorText } from "../errors.ts";
import type { Hub } from "../market/hub.ts";
import type { Notices } from "../notices.ts";
import type { Robot } from "../robot.ts";
import type { Strategies } from "../strategies.ts";
import { catalogue, HORIZONS, signature, validIdea, type Idea, type Series, type StudyResult } from "./study.ts";
import type { WorkerMessage } from "./worker.ts";

const MAX_TRIALS = 3;
const INSTRUMENTS = 12;
const CANDLES = 20_000;
const MIN_CANDLES = 3_000;
const MIN_PAYOUT = 0.8;
const HOUR = 3_600_000;
/** Con esto se decide en DEMO. */
export const TRIAL = { needed: 100, early: 20, maxLoss: 12, most: 300 };
const AGENT = "laboratorio";

type Saved = { on: boolean; aiPerDay: number; seed: number };
export const ruleText = (r: LabRule) => STRATEGIES[r.kind].name + " (" + STRATEGIES[r.kind].params.map((p) => r.params[p.key]).join(", ") + "), velas de " + tfLabel(r.timeframe) + ", dura " + (r.timeframe * r.holdCandles) / 60 + " min";
const pc = (v: number | null) => (v === null ? "sin dato" : (v * 100).toFixed(1).replace(".", ",") + " %");

/** Qué hacer con una regla según sus operaciones en DEMO. Las cuentas son por 1 unidad arriesgada. */
export function judge(m: { trades: number; net: number; winLow: number | null; winHigh: number | null; breakeven: number | null }): { status: LabTrialStatus; reason: string } {
  const need = m.breakeven ?? 1;
  if (m.trades >= TRIAL.early && m.winHigh !== null && m.winHigh < need) return { status: "retirada", reason: "Con " + m.trades + " operaciones, su acierto ya no puede llegar al equilibrio de " + pc(need) + "." };
  if (m.net <= -TRIAL.maxLoss) return { status: "retirada", reason: "Perdió " + TRIAL.maxLoss + " veces el monto por operación." };
  if (m.trades >= TRIAL.needed && m.winLow !== null && m.winLow > need) return { status: "con-evidencia", reason: "Con " + m.trades + " operaciones, su acierto supera el equilibrio de " + pc(need) + " aun en el peor caso del margen de error." };
  if (m.trades >= TRIAL.needed && m.net <= 0) return { status: "retirada", reason: "Tras " + m.trades + " operaciones no gana." };
  if (m.trades >= TRIAL.most) return { status: "retirada", reason: "Tras " + m.trades + " operaciones no se distingue del azar." };
  return { status: "en-prueba", reason: "" };
}

export function createLab(deps: { db: Db; bus: Bus; hub: Hub; ai: Ai; account: Account; strategies: Strategies; notices: Notices; broker: IqConnector; robot(): Robot; /** Velas por instrumento; las pruebas usan menos. */ candles?: number }) {
  const { db, bus, hub, ai, account, strategies, notices, broker } = deps;
  let working: LabState["working"] = null;
  let running: Promise<void> | null = null;
  let message: string | null = null;
  let closed = false;
  let retryAt = 0;
  const abort = new AbortController();

  const saved = (): Saved => ({ on: false, aiPerDay: 12, seed: 1, ...db.getSetting<Partial<Saved>>("laboratorio") });
  const save = (x: Partial<Saved>) => db.setSetting("laboratorio", { ...saved(), ...x });
  const changed = () => bus.changed("laboratorio", "estado");
  const note = (kind: LabNote["kind"], title: string, body = "") => {
    db.run("INSERT INTO lab_notes(at,kind,title,body) VALUES(?,?,?,?)", now(), kind, title, body.slice(0, 2000));
    changed();
  };
  const step = (text: string, done = 0, total = 0) => {
    const same = working?.text === text && total > 0 && done < total && Math.floor((done / total) * 20) === Math.floor(((working?.done ?? 0) / total) * 20);
    working = { text, done, total };
    if (!same) changed();
  };

  function live(strategyId: number) {
    const rows = db.all("SELECT pnl, amount, payout FROM orders WHERE env='demo' AND strategy_id=? AND status='cerrada' AND pnl IS NOT NULL ORDER BY id", strategyId);
    // Por unidad arriesgada, para que cambiar el monto en Riesgo no altere el juicio.
    const m = metrics(rows.map((r) => Number(r.pnl) / Number(r.amount)), 0, rows.length ? rows.reduce((a, r) => a + breakevenFor(Number(r.payout ?? MIN_PAYOUT)), 0) / rows.length : null);
    return { unit: m, money: Math.round(rows.reduce((a, r) => a + Number(r.pnl), 0) * 100) / 100 };
  }
  const trials = (where = ""): LabTrial[] =>
    db.all("SELECT t.*, json_extract(s.data,'$.name') name FROM lab_trials t JOIN strategies s ON s.id=t.strategy_id " + where + " ORDER BY t.status='retirada', t.id DESC LIMIT 60").map((r) => {
      const c = JSON.parse(String(r.study)) as LabCandidate;
      const l = live(Number(r.strategy_id));
      return { id: Number(r.id), strategyId: Number(r.strategy_id), name: String(r.name), rule: c.rule, origin: c.origin, status: r.status as LabTrialStatus, reason: String(r.reason), startedAt: String(r.started_at), endedAt: r.ended_at as string | null, study: c, live: { ...l.unit, net: l.money } };
    });
  const active = () => trials("WHERE t.status<>'retirada'");
  const lastStudy = (): LabStudy | null => {
    const r = db.get("SELECT id, at, data FROM lab_studies ORDER BY id DESC LIMIT 1");
    return r ? { ...(JSON.parse(String(r.data)) as LabStudy), id: Number(r.id), at: String(r.at) } : null;
  };
  const aiToday = () => Number(db.get("SELECT count(*) n FROM ai_runs WHERE agent=? AND at>=?", AGENT, new Date(Date.now() - 24 * HOUR).toISOString())!.n);
  /** Con reglas en prueba no hay prisa; sin ninguna, se busca más seguido. */
  const nextAt = () => {
    const last = db.get("SELECT at FROM lab_studies ORDER BY id DESC LIMIT 1");
    return last ? Date.parse(String(last.at)) + (active().length ? 6 : 1) * HOUR : 0;
  };

  function retire(t: LabTrial, reason: string) {
    db.run("UPDATE lab_trials SET status='retirada', reason=?, ended_at=? WHERE id=?", reason, now(), t.id);
    const s = strategies.list().find((x) => x.id === t.strategyId);
    if (s?.activeDemo) strategies.labSwitch(t.strategyId, false, reason);
    note("retiro", "Retiró " + t.name, reason + " Resultado en DEMO: " + t.live.trades + " operaciones, acierto " + pc(t.live.winRate) + ", neto " + t.live.net.toFixed(2).replace(".", ",") + ".");
    notices.add({ kind: "ia", title: "El laboratorio retiró " + t.name, body: reason, link: "laboratorio" });
  }
  /** Revisa lo que está en prueba con sus resultados confirmados por IQ Option. */
  function review() {
    const all = new Map(strategies.list().map((s) => [s.id, s]));
    for (const t of active()) {
      const s = all.get(t.strategyId);
      if (!s) retire(t, "La eliminaste tú.");
      else if (s.version !== 1) retire(t, "La editaste tú: ya no es la regla que se estudió.");
      else if (!s.activeDemo) retire(t, "La apagaste tú.");
      else {
        const j = judge(live(t.strategyId).unit);
        if (j.status === "retirada") retire(t, j.reason);
        else if (j.status === "con-evidencia" && t.status !== "con-evidencia") {
          db.run("UPDATE lab_trials SET status='con-evidencia', reason=? WHERE id=?", j.reason, t.id);
          note("evidencia", t.name + " tiene evidencia", j.reason + " Sigue en DEMO. Pasarla a REAL es decisión tuya.");
          notices.add({ kind: "ia", level: "aviso", title: t.name + " tiene evidencia en DEMO", body: j.reason, link: "laboratorio" });
        }
      }
    }
  }

  /** Mercados reales con buen pago. Los OTC los cotiza el propio bróker y en ellos ninguna familia de reglas dio resultado. */
  function universe() {
    return hub
      .instruments()
      .filter((i) => i.source === "iqoption" && !i.otc && !/OTC/i.test(i.symbol))
      .map((i) => ({ i, modes: i.modes.filter((m) => (m.kind === "turbo" || m.kind === "binary") && m.executable && m.payout !== null && m.payout >= MIN_PAYOUT && (m.open || m.schedule.length)) }))
      .filter((x) => x.modes.length)
      .sort((a, b) => Number(b.i.open) - Number(a.i.open) || Number(b.i.category === "forex") - Number(a.i.category === "forex") || Math.max(...b.modes.map((m) => m.payout!)) - Math.max(...a.modes.map((m) => m.payout!)) || a.i.symbol.localeCompare(b.i.symbol))
      .slice(0, INSTRUMENTS);
  }
  async function load(): Promise<Series[]> {
    const list = universe();
    const out: Series[] = [];
    for (const [n, { i, modes }] of list.entries()) {
      if (closed) break;
      step("Leyendo el historial de " + i.symbol, n, list.length);
      const candles = await hub.history(i.id, 300, deps.candles ?? CANDLES).catch(() => []);
      if (candles.length < MIN_CANDLES) continue;
      out.push({ id: i.id, symbol: i.symbol, candles, offers: Object.fromEntries(modes.map((m) => [m.kind, { payout: m.payout!, schedule: m.schedule }])) as Series["offers"] });
    }
    return out;
  }

  /** La IA sugiere qué estudiar a partir de lo ya medido. Lo que proponga pasa por la misma medición que el resto. */
  async function askAi(): Promise<Idea[]> {
    if (!ai.summary().ready || aiToday() >= saved().aiPerDay) return [];
    const last = lastStudy();
    step("La IA piensa qué estudiar");
    try {
      const r = await ai.ask({
        agent: AGENT, task: "Proponer reglas para estudiar", complexity: 2, maxSteps: 1, timeoutMs: 90_000, provider: null, model: null, effort: "auto", signal: abort.signal,
        instructions: "Ayudas al laboratorio de BradTrade a elegir qué reglas de trading estudiar con datos históricos. Llama la herramienta proponer_reglas con hasta 6 reglas distintas de las ya medidas. Básate en lo que muestran los datos: qué familias pierden menos, qué horizontes y qué se retiró. No prometas resultados: la medición decide. La nota va en español, máximo dos frases, sin jerga.",
        prompt: JSON.stringify({
          tipos: KINDS.map((k) => ({ tipo: k, idea: STRATEGIES[k].about, parametros: STRATEGIES[k].params.map((p) => ({ clave: p.key, nombre: p.label, min: p.min, max: p.max, paso: p.step })) })),
          horizontes: HORIZONS.map((h, i) => ({ horizonte: i, velasDeMinutos: h.timeframe / 60, duraMinutos: (h.timeframe * h.holdCandles) / 60 })),
          ultimoEstudio: last && { familias: last.families, mejores: last.best.map((b) => ({ regla: ruleText(b.rule), ajuste: b.fit, comprobacion: b.check, final: b.final })) },
          retiradas: trials("WHERE t.status='retirada'").slice(0, 10).map((t) => ({ regla: ruleText(t.rule), motivo: t.reason, neto: t.live.net })),
        }),
        tools: { proponer_reglas: tool({ description: "Entrega las reglas por estudiar.", inputSchema: z.object({ reglas: z.array(z.object({ tipo: z.string(), parametros: z.record(z.string(), z.number()), horizonte: z.number().int(), confirmaciones: z.number().int() })).max(6), nota: z.string().max(400) }) }) },
      });
      const got = r.toolCalls.find((k) => k.name === "proponer_reglas")?.input as { reglas?: { tipo: string; parametros: Record<string, number>; horizonte: number; confirmaciones: number }[]; nota?: string } | undefined;
      const rules = (got?.reglas ?? []).map((x) => validIdea({ kind: x.tipo, params: x.parametros ?? {}, horizon: x.horizonte, minConfirm: x.confirmaciones })).filter((x) => x !== null);
      if (rules.length) note("ia", "La IA propuso " + rules.length + (rules.length === 1 ? " regla" : " reglas") + " para estudiar", (got?.nota ? got.nota + "\n" : "") + rules.map((x) => "• " + ruleText(x)).join("\n"));
      return rules.map((rule) => ({ rule, origin: "ia" }));
    } catch {
      return []; // queda en el historial de IA; el catálogo alcanza para estudiar
    }
  }

  let worker: Worker | null = null;
  const measure = (series: Series[], ideas: Idea[]) =>
    new Promise<StudyResult | null>((resolve, reject) => {
      const w = (worker = new Worker(new URL("./worker.ts", import.meta.url), { workerData: { series, ideas } }));
      w.on("message", (m: WorkerMessage) => ("result" in m ? resolve(m.result) : step("Probando reglas con datos históricos", m.done, m.total)));
      w.on("error", reject);
      w.on("exit", () => {
        worker = null;
        resolve(null); // sin efecto si ya había resultado
      });
    });

  async function work() {
    const started = Date.now();
    const series = await load();
    if (series.length < 3) {
      retryAt = Date.now() + 10 * 60_000;
      message = "Faltan mercados con historial suficiente. Se reintenta en unos minutos.";
      return;
    }
    const ideas = [...(await askAi()), ...catalogue(saved().seed)];
    if (closed) return;
    step("Probando reglas con datos históricos", 0, ideas.length);
    const r = await measure(series, ideas);
    if (!r || closed) return;
    save({ seed: saved().seed + 1 });
    db.run("INSERT INTO lab_studies(at,tested,passed,data) VALUES(?,?,?,?)", now(), r.tested, r.passed, JSON.stringify({ ...r, ms: Date.now() - started }));
    note("estudio", "Midió " + r.tested + " reglas en " + r.instruments.length + " mercados", r.passed ? r.passed + " ganaron en los tres tramos del historial." : "Ninguna ganó en los tres tramos. No se activa nada: operar sin ventaja es perder poco a poco.");
    message = null;
    promote(r, series);
  }
  function promote(r: Pick<LabStudy, "best">, series: Series[]) {
    if (!saved().on || account.env() !== "demo") return;
    const known = new Set(db.all("SELECT signature FROM lab_trials").map((x) => String(x.signature)));
    for (const c of r.best.filter((x) => x.passed)) {
      const now3 = active();
      if (now3.length >= MAX_TRIALS) return;
      const sig = signature(c.rule);
      // Dos versiones casi iguales darían las mismas señales: una por familia y duración.
      if (known.has(sig) || now3.some((t) => t.rule.kind === c.rule.kind && t.rule.mode === c.rule.mode)) continue;
      const n = Number(db.get("SELECT count(*) n FROM lab_trials")!.n) + 1;
      const s = strategies.fromLab({ ...c.rule, name: "Lab " + n + " · " + STRATEGIES[c.rule.kind].name, direction: "ambas", instruments: series.filter((x) => x.offers[c.rule.mode as OptionKind]).map((x) => x.id) }, "Pasó el estudio con datos históricos");
      db.run("INSERT INTO lab_trials(strategy_id,signature,status,study,reason,started_at) VALUES(?,?,'en-prueba',?,'',?)", s.id, sig, JSON.stringify(c), now());
      strategies.labSwitch(s.id, true, "Empieza su prueba en DEMO");
      note("prueba", "Empezó a probar " + s.name + " en DEMO", ruleText(c.rule) + ". En el historial acertó " + pc(c.final.winRate) + " en el tramo final y necesita " + pc(c.final.breakeven) + ". Se decide con " + TRIAL.needed + " operaciones.");
    }
  }
  function begin() {
    if (!broker.ready()) throw new AppError("Conecta IQ Option DEMO para estudiar con sus precios.", 409);
    return (running ??= work()
      .catch((e: unknown) => {
        message = errorText(e);
        retryAt = Date.now() + 10 * 60_000;
      })
      .finally(() => {
        running = null;
        working = null;
        if (!closed) changed();
      }));
  }

  return {
    on: () => saved().on,
    state: (): LabState => {
      const c = saved();
      const t = db.get("SELECT count(*) n, coalesce(sum(tested),0) s FROM lab_studies")!;
      const tr = db.get("SELECT count(*) n, coalesce(sum(status='retirada'),0) r FROM lab_trials")!;
      return {
        on: c.on, working, message, study: lastStudy(), nextStudyAt: c.on ? new Date(Math.max(Date.now(), nextAt(), retryAt)).toISOString() : null, trials: trials(), needed: TRIAL.needed,
        totals: { studies: Number(t.n), tested: Number(t.s), trials: Number(tr.n), retired: Number(tr.r) }, ai: { perDay: c.aiPerDay, today: aiToday(), ready: ai.summary().ready > 0 },
        notes: db.all("SELECT * FROM lab_notes ORDER BY id DESC LIMIT 60").map((r) => ({ id: Number(r.id), at: String(r.at), kind: r.kind as LabNote["kind"], title: String(r.title), body: String(r.body) })),
      };
    },
    summary: () => ({ on: saved().on, working: working?.text ?? null, trials: Number(db.get("SELECT count(*) n FROM lab_trials WHERE status<>'retirada'")!.n) }),
    configure(aiPerDay: number) {
      save({ aiPerDay });
      db.audit("yo", "Cambió el tope de IA del laboratorio", aiPerDay + " consultas al día", "demo");
      changed();
    },
    /** Un solo paso: enciende el laboratorio y el robot en DEMO. Las estrategias activas de la persona se apagan para medir limpio. */
    start(): { turnedOff: string[] } {
      if (account.env() !== "demo") throw new AppError("El laboratorio solo trabaja en DEMO. Cambia a DEMO primero.", 409);
      if (!broker.ready()) throw new AppError("Conecta IQ Option DEMO primero.", 409);
      if (deps.robot().state("demo").status === "emergencia") throw new AppError("Hay una parada de emergencia. Rearma el robot primero.", 409);
      const mine = strategies.list().filter((s) => s.activeDemo && s.origin === "persona");
      for (const s of mine) strategies.activate(s.id, "demo", false);
      const first = !saved().on;
      save({ on: true });
      for (const t of active()) if (strategies.list().some((s) => s.id === t.strategyId)) strategies.labSwitch(t.strategyId, true, "Laboratorio encendido");
      deps.robot().setMode("demo", "autonomo");
      deps.robot().start("demo");
      if (first) {
        db.audit("yo", "Encendió el laboratorio", "Autonomía completa en DEMO", "demo");
        note("sistema", "Laboratorio encendido", mine.length ? "Se apagaron en DEMO tus estrategias activas: " + mine.map((s) => s.name).join(", ") + ". Puedes volver a activarlas en Estrategias." : "");
      }
      return { turnedOff: mine.map((s) => s.name) };
    },
    stop() {
      if (!saved().on) return;
      save({ on: false });
      for (const t of active()) if (strategies.list().some((s) => s.id === t.strategyId)) strategies.labSwitch(t.strategyId, false, "Laboratorio apagado");
      const st = deps.robot().state("demo").status;
      if (st === "activo" || st === "pausado") deps.robot().stop("demo");
      db.audit("yo", "Apagó el laboratorio", "Lo que estaba en prueba queda en espera", "demo");
      note("sistema", "Laboratorio apagado", "Lo que estaba en prueba queda en espera y sigue donde iba al encenderlo.");
    },
    /** Empieza un estudio ahora, sin esperar el turno. */
    studyNow() {
      if (running) throw new AppError("Ya hay un estudio en curso.", 409);
      void begin();
    },
    tick() {
      if (!saved().on || account.env() !== "demo" || closed) return;
      review();
      if (!running && broker.ready() && Date.now() >= Math.max(nextAt(), retryAt)) void begin();
    },
    idle: () => running ?? Promise.resolve(),
    async close() {
      closed = true;
      abort.abort();
      await worker?.terminate();
      await running;
    },
  };
}
export type Lab = ReturnType<typeof createLab>;
