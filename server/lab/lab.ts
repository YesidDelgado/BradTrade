/**
 * Aprendizaje del robot: estudia seguido, mantiene un equipo de reglas operando en DEMO y cambia las que fallan.
 *
 * Solo opera lo que ganó en los tres tramos del historial, y primero lo que además pasó el examen. Si nada llega, no opera y sigue
 * buscando. Nunca usa OTC. Trabaja sin pedir permiso, pero únicamente en DEMO. No envía órdenes: activa una estrategia y el robot la
 * opera con las mismas reglas de riesgo que cualquier otra. La IA propone qué estudiar; quien decide si una regla pasa es la medición.
 */
import { Worker } from "node:worker_threads";
import { tool } from "ai";
import { z } from "zod";
import { breakevenFor, metrics, wilson } from "../../shared/stats.ts";
import { PAIRS } from "../../shared/market.ts";
import { KINDS, STRATEGIES } from "../../shared/strategies.ts";
import { tfLabel, type LabActivity, type LabCandidate, type LabNote, type LabSegment, type LabRule, type LabState, type LabStudy, type LabTrial, type LabTrialStatus, type LabVerdict, type OptionKind } from "../../shared/types.ts";
import type { Account } from "../account.ts";
import type { Ai } from "../ai/providers.ts";
import type { Bus } from "../bus.ts";
import type { IqConnector } from "../broker/iqoption/connector.ts";
import { now, type Db } from "../db.ts";
import { AppError, errorText } from "../errors.ts";
import { today, type Risk } from "../exec/risk.ts";
import type { Hub } from "../market/hub.ts";
import type { Notices } from "../notices.ts";
import type { Robot } from "../robot.ts";
import type { Strategies } from "../strategies.ts";
import { catalogue, CORE, HORIZONS, pack, PRACTICE, signature, steady, STUDY_MEMORY, validIdea, type Again, type Idea, type Packed, type StudyResult } from "./study.ts";
import type { WorkerInput, WorkerMessage } from "./worker.ts";

/** Puestos del equipo. */
export const TEAM = 4;
const INSTRUMENTS = 28;
/** Casi 10 meses de velas de 5 minutos, que es todo lo que entrega IQ Option. */
const CANDLES = 60_000;
const MIN_CANDLES = 3_000;
const MIN_PAYOUT = 0.8;
/** Con menos operaciones, el historial no alcanza para retirar una regla que ya está a prueba. */
const MIN_AGAIN = 100;
/** Forma de medir. Al cambiarla se vuelve a estudiar enseguida. */
const METHOD = 6;
/** Descanso entre un estudio y el siguiente: deja libre el equipo de la persona y la conexión con el bróker. */
const REST_MS = 30 * 60_000;
/** Informes completos que se guardan; de los demás queda la cuenta. */
const KEEP_STUDIES = 200;
const HOUR = 3_600_000;
/** Los precios con que se examina una regla se renuevan en unos cinco meses. Hasta entonces, sus exámenes cuentan como intentos. */
const EXAM_DAYS = 150;
/** Con esto se decide en DEMO. */
export const TRIAL = { needed: 100, early: 20, maxLoss: 12, most: 300 };
/**
 * Certeza del 99 % para dar una regla por buena. Se revisa tras cada operación, y con el 95 % una regla que ni gana ni pierde
 * lo lograba por suerte 9 de cada 100 veces; así, entre 2 y 3.
 */
const SURE = 2.58;
const AGENT = "laboratorio";

type Saved = { on: boolean; aiPerDay: number; seed: number; method: number };
export const ruleText = (r: LabRule) => STRATEGIES[r.kind].name + " (" + STRATEGIES[r.kind].params.map((p) => r.params[p.key]).join(", ") + "), velas de " + tfLabel(r.timeframe) + ", dura " + (r.timeframe * r.holdCandles) / 60 + " min";
const pc = (v: number | null) => (v === null ? "sin dato" : (v * 100).toFixed(1).replace(".", ",") + " %");

/** Qué hacer con una regla según sus operaciones en DEMO. Las cuentas son por 1 unidad arriesgada. */
export function judge(m: { trades: number; wins: number; losses: number; net: number; winLow: number | null; winHigh: number | null; breakeven: number | null }): { status: LabTrialStatus; reason: string } {
  const need = m.breakeven ?? 1;
  if (m.trades >= TRIAL.early && m.winHigh !== null && m.winHigh < need) return { status: "retirada", reason: "Con " + m.trades + " operaciones, su acierto ya no puede llegar al equilibrio de " + pc(need) + "." };
  if (m.net <= -TRIAL.maxLoss) return { status: "retirada", reason: "Perdió " + TRIAL.maxLoss + " veces el monto por operación." };
  const low = wilson(m.wins, m.wins + m.losses, SURE)?.[0] ?? 0;
  if (m.trades >= TRIAL.needed && low > need) return { status: "con-evidencia", reason: "Con " + m.trades + " operaciones, su acierto supera el equilibrio de " + pc(need) + " aun en el peor caso del margen de error." };
  if (m.trades >= TRIAL.needed && m.net <= 0) return { status: "retirada", reason: "Tras " + m.trades + " operaciones no gana." };
  if (m.trades >= TRIAL.most) return { status: "retirada", reason: "Tras " + m.trades + " operaciones no se distingue del azar." };
  return { status: "en-prueba", reason: "" };
}

const seatOf = (r: LabRule) => r.kind + "|" + r.timeframe + "|" + r.holdCandles;
/** Reserva variada: pocas por familia y duración, sin las que ya operaron. Si una sola familia la llenara, quedarían puestos vacíos. */
export function mix(list: LabCandidate[], used: Set<string>, perSeat = 4): LabCandidate[] {
  const seen = new Set<string>();
  const seats = new Map<string, number>();
  return [...list].sort((a, b) => b.all!.net - a.all!.net).filter((c) => {
    const key = signature(c.rule);
    const n = seats.get(seatOf(c.rule)) ?? 0;
    if (used.has(key) || seen.has(key) || n >= perSeat) return false;
    seen.add(key);
    seats.set(seatOf(c.rule), n + 1);
    return true;
  });
}

export function createLab(deps: { db: Db; bus: Bus; hub: Hub; ai: Ai; account: Account; strategies: Strategies; notices: Notices; risk: Risk; broker: IqConnector; robot(): Robot; /** Velas por instrumento; las pruebas usan menos. */ candles?: number }) {
  const { db, bus, hub, ai, account, strategies, notices, risk, broker } = deps;
  let working: LabState["working"] = null;
  let running: Promise<void> | null = null;
  let message: string | null = null;
  let closed = false;
  let retryAt = 0;
  const abort = new AbortController();

  const saved = (): Saved => ({ on: false, aiPerDay: 12, seed: 1, method: 1, ...db.getSetting<Partial<Saved>>("laboratorio") });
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
  /** El equipo que compite por sus puestos. La práctica va aparte. */
  const team = () => active().filter((t) => !t.study.practice);
  const practising = () => db.getSetting<boolean>("laboratorio.practica") ?? true;
  const lastStudy = (): LabStudy | null => {
    const r = db.get("SELECT id, at, data FROM lab_studies ORDER BY id DESC LIMIT 1");
    return r ? { ...(JSON.parse(String(r.data)) as LabStudy), id: Number(r.id), at: String(r.at) } : null;
  };
  const aiToday = () => Number(db.get("SELECT count(*) n FROM ai_runs WHERE agent=? AND at>=?", AGENT, new Date(Date.now() - 24 * HOUR).toISOString())!.n);
  /** Estudiar seguido da más ocasiones de acertar por suerte: por eso cada examen sube lo que se exige para pasar. */
  const nextAt = () => {
    const last = db.get("SELECT at FROM lab_studies ORDER BY id DESC LIMIT 1");
    return last && saved().method === METHOD ? Date.parse(String(last.at)) + REST_MS : 0;
  };
  const isOtc = (id: string) => /OTC/i.test(hub.find(id)?.symbol ?? String(db.get("SELECT symbol FROM instruments WHERE id=?", id)?.symbol ?? ""));
  /** Qué hace el robot con las reglas a prueba y, si no opera, por qué. */
  function activity(): LabActivity {
    const say = (state: LabActivity["state"], text: string, until: string | null = null): LabActivity => ({ state, text, until });
    if (!saved().on) return say("apagado", "Enciéndelo para que estudie y opere en DEMO.");
    if (account.env() !== "demo") return say("detenido", "Estás en REAL. Espera a que vuelvas a DEMO.");
    const robot = deps.robot().state("demo");
    if (robot.status === "emergencia") return say("detenido", "Usaste Parar todo. No se abre ninguna operación.");
    if (robot.status !== "activo") return say("detenido", "El robot está en pausa. No se abre ninguna operación.");
    if (robot.mode === "manual" || robot.mode === "asistido") return say("detenido", "El robot está en modo " + robot.mode + ": no opera solo.");
    if (!broker.ready()) return say("detenido", "Sin conexión con IQ Option.");
    const limit = risk.reached("demo");
    if (limit) return say("detenido", "Se alcanzó un límite de riesgo de hoy: " + limit.toLowerCase() + ".");
    const mine = strategies.active("demo").filter((s) => s.origin === "laboratorio");
    if (!mine.length) return say("esperando", working || !lastStudy() || saved().method !== METHOD ? "Está midiendo reglas con el historial. Empieza a operar al terminar." : "Ninguna regla gana en el historial ahora. Sigue buscando y no arriesga mientras tanto.");
    const modes = mine.flatMap((s) => s.instruments.map((id) => ({ id, m: hub.find(id)?.modes.find((k) => k.kind === s.mode) })));
    const open = new Set(modes.filter((x) => x.m?.open).map((x) => x.id)).size;
    const good = team().filter((t) => t.study.passed).length;
    if (open) return say("operando", mine.length + (mine.length === 1 ? " regla vigila " : " reglas vigilan ") + open + (open === 1 ? " mercado. " : " mercados. ") + (good ? good + (good === 1 ? " pasó" : " pasaron") + " el examen." : (team().length ? (team().length === 1 ? "La principal ganó" : "Las " + team().length + " principales ganaron") + " en el historial; falta demostrarlo en DEMO." : "Por ahora solo opera la práctica, mientras termina de medir las demás.")));
    const next = Math.min(...modes.flatMap((x) => x.m?.schedule.map(([from]) => from).filter((from) => from * 1000 > Date.now()) ?? []));
    return say("esperando", "Sus mercados están cerrados.", Number.isFinite(next) ? new Date(next * 1000).toISOString() : null);
  }

  /** La respuesta a "¿ya puedo pasar a REAL?". La práctica no cuenta: no tiene ventaja. */
  function verdict(): LabVerdict {
    const list = team().sort((a, b) => b.live.trades - a.live.trades);
    const good = list.find((t) => t.status === "con-evidencia");
    if (good) return { ready: true, title: "Hay evidencia para REAL", text: good.name + " acertó " + pc(good.live.winRate) + " en " + good.live.trades + " operaciones en DEMO y necesita " + pc(good.live.breakeven) + ". No garantiza ganancias: en REAL también puede perder. Pasarla es decisión tuya." };
    const lead = list[0];
    const text = !lead ? "Ninguna regla principal está a prueba ahora." : lead.live.trades < TRIAL.needed ? "La regla principal que más ha avanzado lleva " + lead.live.trades + " de " + TRIAL.needed + " operaciones en DEMO." : "La regla principal que más ha avanzado lleva " + lead.live.trades + " operaciones en DEMO, y la suerte todavía explica su resultado.";
    return { ready: false, title: "Todavía no pases a REAL", text: text + " La práctica no cuenta. Te aviso cuando una lo demuestre." };
  }

  function retire(t: LabTrial, reason: string) {
    db.run("UPDATE lab_trials SET status='retirada', reason=?, ended_at=? WHERE id=?", reason, now(), t.id);
    const s = strategies.list().find((x) => x.id === t.strategyId);
    if (s?.activeDemo) strategies.labSwitch(t.strategyId, false, reason);
    if (s?.version === 1) strategies.labRemove(t.strategyId); // si la editaste, ya es tuya
    note("retiro", "Retiró " + t.name, reason + " Resultado en DEMO: " + t.live.trades + " operaciones, acierto " + pc(t.live.winRate) + ", neto " + t.live.net.toFixed(2).replace(".", ",") + ".");
    notices.add({ kind: "ia", title: "El robot retiró " + t.name, body: reason, link: "laboratorio" });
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
        const m = live(t.strategyId).unit;
        const j = judge(m);
        if (t.study.practice && !s.instruments.some(isOtc)) continue; // la apaga la persona o los límites de riesgo
        if (s.instruments.some(isOtc)) retire(t, "Operaba mercados OTC, que el robot ya no usa.");
        else if (!t.study.passed && !steady(t.study)) retire(t, "Perdía en el historial. El robot ya no opera reglas así.");
        else if (j.status === "retirada") retire(t, j.reason);
        else if (j.status === "con-evidencia" && t.status !== "con-evidencia") {
          db.run("UPDATE lab_trials SET status='con-evidencia', reason=? WHERE id=?", j.reason, t.id);
          note("evidencia", t.name + " tiene evidencia", j.reason + " Sigue en DEMO. Pasarla a REAL es decisión tuya.");
          notices.add({ kind: "ia", level: "aviso", title: t.name + " tiene evidencia en DEMO", body: j.reason + " No garantiza ganancias. BradTrade no la pasa a REAL: lo decides tú.", link: "laboratorio" });
        } else if (t.status === "con-evidencia" && j.status === "en-prueba" && (m.winLow ?? 0) <= (m.breakeven ?? 1)) {
          // Con menos exigencia que para ganarla: así no aparece y desaparece con cada operación.
          const why = "Con " + m.trades + " operaciones, su acierto bajó a " + pc(m.winRate) + " y la suerte vuelve a explicarlo.";
          db.run("UPDATE lab_trials SET status='en-prueba', reason='' WHERE id=?", t.id);
          note("evidencia", t.name + " perdió su evidencia", why);
          notices.add({ kind: "ia", level: "aviso", title: t.name + " ya no tiene evidencia para REAL", body: why, link: "laboratorio" });
        }
      }
    }
  }

  /** Los pares principales con buen pago. Los OTC no entran: su precio lo pone el propio bróker. */
  function universe() {
    return hub
      .instruments()
      .filter((i) => i.source === "iqoption" && PAIRS.test(i.symbol) && !i.otc)
      .map((i) => ({ i, modes: i.modes.filter((m) => (m.kind === "turbo" || m.kind === "binary") && m.executable && m.payout !== null && m.payout >= MIN_PAYOUT && (m.open || m.schedule.length)) }))
      .filter((x) => x.modes.length)
      .sort((a, b) => a.i.symbol.localeCompare(b.i.symbol))
      .slice(0, INSTRUMENTS);
  }
  async function load(): Promise<Packed[]> {
    const list = universe();
    const out: Packed[] = [];
    for (const [n, { i, modes }] of list.entries()) {
      if (closed) break;
      step("Leyendo el historial de " + i.symbol, n, list.length);
      const candles = await hub.history(i.id, 300, deps.candles ?? CANDLES).catch(() => []);
      if (candles.length < MIN_CANDLES) continue;
      out.push(pack({ id: i.id, symbol: i.symbol, candles, offers: Object.fromEntries(modes.map((m) => [m.kind, { payout: m.payout!, schedule: m.schedule }])) }));
    }
    return out;
  }

  /** La IA sugiere qué estudiar a partir de lo ya medido. Lo que proponga pasa por la misma medición que el resto. */
  async function askAi(): Promise<Idea[]> {
    const perDay = saved().aiPerDay;
    if (!ai.summary().ready || aiToday() >= perDay) return [];
    // Repartidas en el día: con estudios seguidos, el tope se gastaría en la primera hora.
    const before = db.get("SELECT at FROM ai_runs WHERE agent=? ORDER BY id DESC LIMIT 1", AGENT);
    if (before && Date.now() - Date.parse(String(before.at)) < (24 * HOUR) / perDay) return [];
    const last = lastStudy();
    step("La IA piensa qué estudiar");
    try {
      const r = await ai.ask({
        agent: AGENT, task: "Proponer reglas para estudiar", complexity: 2, maxSteps: 1, timeoutMs: 90_000, provider: null, model: null, effort: "auto", signal: abort.signal,
        instructions: "Ayudas al robot de BradTrade a elegir qué reglas de trading estudiar con datos históricos. Llama la herramienta proponer_reglas con hasta 6 reglas distintas de las ya medidas. Básate en lo que muestran los datos: qué familias pierden menos, qué horizontes y qué se retiró. No prometas resultados: la medición decide. La nota va en español, máximo dos frases, sin jerga.",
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
  /** Reglas que ya presentaron el examen con precios que siguen en uso. */
  const examined = () => db.all("SELECT signature FROM lab_exams WHERE otc=0 AND at>=?", new Date(Date.now() - EXAM_DAYS * 24 * HOUR).toISOString()).map((r) => String(r.signature));
  if (!db.getSetting("laboratorio.examenes")) {
    for (const r of db.all("SELECT at, data FROM lab_studies")) for (const b of (JSON.parse(String(r.data)) as LabStudy).best) db.run("INSERT INTO lab_exams(signature,otc,at) VALUES(?,0,?) ON CONFLICT DO NOTHING", signature(b.rule), String(r.at));
    db.setSetting("laboratorio.examenes", true);
  }
  const measure = (packed: Packed[], ideas: Idea[], again: Again[]) =>
    new Promise<{ result: StudyResult; again: LabSegment[] } | null>((resolve, reject) => {
      const w = (worker = new Worker(new URL("./worker.ts", import.meta.url), { workerData: { packed, ideas, again, past: examined() } satisfies WorkerInput, transferList: packed.map((p) => p.data.buffer), resourceLimits: STUDY_MEMORY }));
      w.on("message", (m: WorkerMessage) => ("result" in m ? resolve(m) : step("Probando reglas con datos históricos", m.done, m.total)));
      w.on("error", reject);
      w.on("exit", () => {
        worker = null;
        resolve(null); // sin efecto si ya había resultado
      });
    });

  const pool = () => (saved().method === METHOD ? (db.getSetting<LabCandidate[]>("laboratorio.candidatas") ?? []) : []);
  /** Un solo renglón por día: con estudios seguidos, uno por estudio taparía lo importante. */
  function dayNote(r: StudyResult) {
    const day = today();
    const t = db.getSetting<{ day: string; id: number; studies: number; tested: number; passed: number }>("laboratorio.hoy");
    const sum = t?.day === day ? { ...t, studies: t.studies + 1, tested: t.tested + r.tested, passed: t.passed + r.passed } : { day, id: 0, studies: 1, tested: r.tested, passed: r.passed };
    if (sum.id) db.run("DELETE FROM lab_notes WHERE id=?", sum.id);
    note("estudio", "Hoy midió " + sum.tested + " reglas en " + sum.studies + (sum.studies === 1 ? " estudio" : " estudios"), (sum.passed ? sum.passed + (sum.passed === 1 ? " pasó" : " pasaron") + " el examen." : (r.explore?.length ? r.explore.length + (r.explore.length === 1 ? " gana" : " ganan") + " en los tres tramos del historial, sin demostrar que no sea suerte." : "Ninguna gana en los tres tramos del historial.")) + " Último: " + r.instruments.length + " mercados" + ", historial de " + Math.round((r.to - r.from) / 86_400) + " días.");
    db.setSetting("laboratorio.hoy", { ...sum, id: Number(db.get("SELECT max(id) m FROM lab_notes")!.m) });
  }
  async function work() {
    const started = Date.now();
    const series = await load();
    if (series.length < 3) {
      retryAt = Date.now() + 10 * 60_000;
      message = "Faltan mercados con historial suficiente. Se reintenta en unos minutos.";
      return;
    }
    const ideas = [CORE, ...(await askAi()), ...catalogue(saved().seed)];
    if (closed) return;
    step("Probando reglas con datos históricos", 0, ideas.length);
    const own = new Map(strategies.list().map((s) => [s.id, s]));
    const testing = team().filter((t) => t.status === "en-prueba" && own.has(t.strategyId));
    const fresh = saved().method !== METHOD;
    const got = await measure(series, ideas, testing.map((t) => ({ rule: t.rule, ids: fresh ? series.map((x) => x.id) : own.get(t.strategyId)!.instruments })));
    if (!got || closed) return;
    const r: StudyResult = got.result;
    save({ seed: saved().seed + 1, method: METHOD });
    db.tx(() => {
      const id = Number(db.get("INSERT INTO lab_studies(at,tested,passed,data) VALUES(?,?,?,?) RETURNING id", now(), r.tested, r.passed, JSON.stringify({ ...r, ms: Date.now() - started }))!.id);
      db.run("UPDATE lab_studies SET data='{}' WHERE id<=? AND data<>'{}'", id - KEEP_STUDIES);
      for (const b of r.best) db.run("INSERT INTO lab_exams(signature,otc,at) VALUES(?,0,?) ON CONFLICT DO UPDATE SET at=excluded.at", signature(b.rule), now());
    });
    // La reserva guarda las mejores candidatas de todos los estudios, no solo del último.
    const list = mix([...(r.explore ?? []), ...(fresh ? [] : pool())], new Set(db.all("SELECT signature FROM lab_trials").map((x) => String(x.signature)))).slice(0, 40);
    db.setSetting("laboratorio.candidatas", list);
    dayNote(r);
    message = null;
    // Lo que pasó el examen y ya no se sostiene se va.
    const still = new Set(team().map((t) => t.id));
    for (const [k, t] of testing.entries()) {
      const a = got.again[k];
      if (still.has(t.id) && a.trades >= MIN_AGAIN && a.net <= 0) retire(t, "Con todo el historial pierde: acertó " + pc(a.winRate) + " en " + a.trades + " operaciones y necesita " + pc(a.breakeven) + ".");
      // Al cambiar la forma de elegir, lo que ya operaba compite de nuevo por su puesto.
      else if (fresh && still.has(t.id) && !t.study.passed && list.some((c) => seatOf(c.rule) === seatOf(t.rule) && c.all!.net > a.net)) retire(t, "Otra versión de la misma regla gana más con los pares que ahora vigila.");
    }
    fill(r.best.filter((x) => x.passed), series);
    fill(list, series);
  }

  /** Completa el equipo. Una regla que pasó el examen puede quitarle el puesto a la que peor va. */
  function fill(from: LabCandidate[], series?: Packed[]) {
    if (!saved().on || account.env() !== "demo") return;
    const known = new Set(db.all("SELECT signature FROM lab_trials").map((x) => String(x.signature)));
    for (const c of from) {
      const sig = signature(c.rule);
      if (known.has(sig)) continue;
      const seats = team();
      // Dos versiones casi iguales darían las mismas señales: una por familia y duración.
      const twin = seats.find((t) => seatOf(t.rule) === seatOf(c.rule));
      if (twin && (!c.passed || twin.study.passed)) continue;
      if (twin) retire(twin, "Deja su puesto a otra versión que sí pasó el examen.");
      else if (seats.length >= TEAM) {
        const worst = c.passed ? seats.filter((t) => !t.study.passed).sort((a, b) => a.live.net - b.live.net)[0] : undefined;
        if (!worst) return;
        retire(worst, "Deja su puesto a una regla que sí pasó el examen.");
      }
      const instruments = series ? series.filter((x) => x.offers[c.rule.mode as OptionKind]).map((x) => x.id) : universe().filter((x) => x.modes.some((m) => m.kind === c.rule.mode)).map((x) => x.i.id);
      if (!instruments.length) continue;
      known.add(sig);
      const n = Number(db.get("SELECT count(*) n FROM lab_trials")!.n) + 1;
      const s = strategies.fromLab({ ...c.rule, name: "Regla " + n + " · " + STRATEGIES[c.rule.kind].name, direction: "ambas", instruments }, c.passed ? "Pasó el examen con datos históricos" : "Ganó en los tres tramos del historial");
      db.run("INSERT INTO lab_trials(strategy_id,signature,status,study,reason,started_at) VALUES(?,?,'en-prueba',?,'',?)", s.id, sig, JSON.stringify(c), now());
      strategies.labSwitch(s.id, true, "Empieza a operar en DEMO");
      const h = c.passed ? c.final : (c.all ?? c.final);
      note("prueba", s.name + " empezó a operar en DEMO", ruleText(c.rule) + ". " + (c.passed ? "Pasó el examen: en el tramo final acertó " : "Ganó en los tres tramos del historial, sin descartar la suerte: acertó ") + pc(h.winRate) + " y necesita " + pc(h.breakeven) + ". Se decide con " + TRIAL.needed + " operaciones.");
    }
  }
  /** Pone o quita la regla de práctica según lo que pidió la persona. */
  function practise() {
    const list = active().filter((x) => x.study.practice);
    if (!practising()) return list.forEach((t) => retire(t, "Apagaste Operar seguido."));
    if (!saved().on || account.env() !== "demo" || !broker.ready()) return;
    const instruments = universe().filter((x) => x.modes.some((m) => m.kind === "binary")).map((x) => x.i.id);
    if (!instruments.length) return;
    for (const t of list) if (!PRACTICE.some((c) => signature(c.rule) === signature(t.rule))) retire(t, "La reemplazó otra práctica que opera más seguido.");
    for (const c of PRACTICE) {
      if (list.some((t) => signature(t.rule) === signature(c.rule))) continue;
      const s = strategies.fromLab({ ...c.rule, name: "Práctica · " + STRATEGIES[c.rule.kind].name, direction: "ambas", instruments }, "Opera seguido para ver resultados en DEMO");
      db.run("INSERT INTO lab_trials(strategy_id,signature,status,study,reason,started_at) VALUES(?,?,'en-prueba',?,'',?)", s.id, "practica|" + s.id, JSON.stringify(c), now());
      strategies.labSwitch(s.id, true, "Opera seguido en DEMO");
      note("prueba", s.name + " empezó a operar en DEMO", "Opera varias veces por hora para que veas resultados. En el historial, la práctica acertó 50 % y necesita 53,5 %: lo normal es que pierda un poco.");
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
    verdict,
    isPractice: (strategyId: number) => Boolean(db.get("SELECT 1 x FROM lab_trials WHERE strategy_id=? AND json_extract(study,'$.practice')=1", strategyId)),
    setPractice(on: boolean) {
      db.setSetting("laboratorio.practica", on);
      db.audit("yo", on ? "Encendió Operar seguido" : "Apagó Operar seguido", "Solo en DEMO", "demo");
      practise();
      changed();
    },
    busy: () => running !== null,
    state: (): Omit<LabState, "markets"> => {
      const c = saved();
      const t = db.get("SELECT count(*) n, coalesce(sum(tested),0) s FROM lab_studies")!;
      const tr = db.get("SELECT count(*) n, coalesce(sum(status='retirada'),0) r FROM lab_trials")!;
      return {
        on: c.on, verdict: verdict(), practice: practising(), activity: activity(), working, message, study: lastStudy(), nextStudyAt: c.on ? new Date(Math.max(Date.now(), nextAt(), retryAt)).toISOString() : null, trials: trials(), needed: TRIAL.needed,
        totals: { studies: Number(t.n), tested: Number(t.s), trials: Number(tr.n), retired: Number(tr.r) }, ai: { perDay: c.aiPerDay, today: aiToday(), ready: ai.summary().ready > 0 },
        notes: db.all("SELECT * FROM lab_notes ORDER BY id DESC LIMIT 60").map((r) => ({ id: Number(r.id), at: String(r.at), kind: r.kind as LabNote["kind"], title: String(r.title), body: String(r.body) })),
      };
    },
    summary: () => ({ on: saved().on, working: working?.text ?? null, trials: Number(db.get("SELECT count(*) n FROM lab_trials WHERE status<>'retirada'")!.n) }),
    configure(aiPerDay: number) {
      save({ aiPerDay });
      db.audit("yo", "Cambió el tope de IA del robot", aiPerDay + " consultas al día", "demo");
      changed();
    },
    /** Un solo paso: enciende el laboratorio y el robot en DEMO. Las estrategias activas de la persona se apagan para medir limpio. */
    start(): { turnedOff: string[] } {
      if (account.env() !== "demo") throw new AppError("El robot solo aprende y opera solo en DEMO. Cambia a DEMO primero.", 409);
      if (!broker.ready()) throw new AppError("Conecta IQ Option DEMO primero.", 409);
      if (deps.robot().state("demo").status === "emergencia") throw new AppError("Hay una parada de emergencia. Rearma el robot primero.", 409);
      const mine = strategies.list().filter((s) => s.activeDemo && s.origin === "persona");
      for (const s of mine) strategies.activate(s.id, "demo", false);
      const first = !saved().on;
      save({ on: true });
      for (const t of active()) if (strategies.list().some((s) => s.id === t.strategyId)) strategies.labSwitch(t.strategyId, true, "Robot encendido");
      deps.robot().setMode("demo", "autonomo");
      deps.robot().start("demo");
      if (first) {
        db.audit("yo", "Encendió el robot autónomo", "Estudia y opera solo en DEMO", "demo");
        note("sistema", "Robot encendido", mine.length ? "Se apagaron en DEMO tus estrategias activas: " + mine.map((s) => s.name).join(", ") + ". Puedes volver a activarlas en Ajustes, Estrategias propias." : "");
      }
      return { turnedOff: mine.map((s) => s.name) };
    },
    stop() {
      if (!saved().on) return;
      save({ on: false });
      for (const t of active()) if (strategies.list().some((s) => s.id === t.strategyId)) strategies.labSwitch(t.strategyId, false, "Robot apagado");
      const st = deps.robot().state("demo").status;
      if (st === "activo" || st === "pausado") deps.robot().stop("demo");
      db.audit("yo", "Apagó el robot autónomo", "Sus reglas quedan en espera", "demo");
      note("sistema", "Robot apagado", "Sus reglas quedan en espera y siguen donde iban al encenderlo.");
    },
    /** Empieza un estudio ahora, sin esperar el turno. */
    studyNow() {
      if (running) throw new AppError("Ya hay un estudio en curso.", 409);
      void begin();
    },
    tick() {
      if (!saved().on || account.env() !== "demo" || closed) return;
      review();
      // Un puesto libre se llena enseguida con la reserva; no espera al próximo estudio.
      if (!running && broker.ready() && hub.instruments().length && team().length < TEAM) fill(pool());
      practise();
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
