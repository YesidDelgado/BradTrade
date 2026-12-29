/**
 * Estudio del laboratorio: mide muchas reglas sobre varios instrumentos a la vez. Cuentas puras, sin red ni base.
 *
 * El historial se parte en tres: 50 % para elegir, 25 % para comprobar y 25 % final. La regla se juzga con todos los instrumentos
 * juntos: elegir la mejor de cada par es la forma más fácil de confundir suerte con ventaja.
 */
import { openHours } from "../../shared/options.ts";
import { aggregate } from "../../shared/indicators.ts";
import { RULE } from "../../shared/market.ts";
import { breakevenFor, strengthNeeded } from "../../shared/stats.ts";
import { checkParams, KINDS, STRATEGIES } from "../../shared/strategies.ts";
import type { BacktestTrade, Candle, LabCandidate, LabRule, LabSegment, LabStudy, OptionKind } from "../../shared/types.ts";
import { grid, simulate } from "../quant/backtest.ts";

/** Pago y franjas en que el bróker vende la modalidad. */
export type Offer = { payout: number; schedule: [number, number][] };
export type Series = { id: string; symbol: string; candles: Candle[]; offers: Partial<Record<OptionKind, Offer>> };
/** Con menos de una operación al día, una regla tardaría meses en decir algo. */
const PER_DAY = 1;
const PROMISING = 12;
export type Idea = { rule: LabRule; origin: LabCandidate["origin"] };
/** Regla que ya está a prueba, con los mercados en que opera: se vuelve a medir con todo el historial. */
export type Again = { rule: LabRule; ids: string[] };

/** Tope de memoria del hilo que estudia. Sin él, Node deja crecer los restos hasta 1,5 GB en cada estudio; si no alcanzara, falla el estudio y no el robot. */
export const STUDY_MEMORY = { maxOldGenerationSizeMb: 600 };

/** Las velas viajan al otro hilo como números seguidos: copiar millones de objetos frenaría al robot. */
export type PackedOf<T> = Omit<T, "candles"> & { data: Float64Array<ArrayBuffer> };
export type Packed = PackedOf<Series>;
export function pack<T extends { candles: Candle[] }>({ candles, ...s }: T): PackedOf<T> {
  const data = new Float64Array(candles.length * 6);
  candles.forEach((c, i) => data.set([c.t, c.o, c.h, c.l, c.c, c.v ?? NaN], i * 6));
  return { ...s, data };
}
export function unpack<T>({ data, ...s }: PackedOf<T>): Omit<PackedOf<T>, "data"> & { candles: Candle[] } {
  const candles: Candle[] = [];
  for (let i = 0; i < data.length; i += 6) candles.push({ t: data[i], o: data[i + 1], h: data[i + 2], l: data[i + 3], c: data[i + 4], v: Number.isNaN(data[i + 5]) ? null : data[i + 5] });
  return { ...s, candles };
}

/** Vela, velas que dura y modalidad: solo combinaciones cuya duración exacta vende IQ Option. */
export const HORIZONS: Pick<LabRule, "timeframe" | "holdCandles" | "mode">[] = [
  { timeframe: 300, holdCandles: 1, mode: "turbo" },
  { timeframe: 300, holdCandles: 3, mode: "binary" },
  { timeframe: 300, holdCandles: 6, mode: "binary" },
  { timeframe: 900, holdCandles: 1, mode: "binary" },
];
const PER_KIND = 6;
const FINALISTS = 8;
const MIN_FIT = 60;
const MIN_AFTER = 25;
/** Décima de punto básico en contra: la orden sale unos segundos después del cierre. */
const SLIP = 0.1;

export const signature = (r: LabRule) => [r.kind, ...Object.keys(r.params).sort().map((k) => k + "=" + r.params[k]), r.timeframe, r.holdCandles, r.mode, r.minConfirm].join("|");

/** Azar repetible: la misma semilla da el mismo estudio. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Muestra repetible: cada semilla recorre combinaciones distintas de todas las familias. */
export function sample<H>(seed: number, horizons: H[]) {
  const next = random(seed);
  return KINDS.flatMap((kind) => {
    const all = grid(kind).map((params) => ({ params, k: next() })).sort((a, b) => a.k - b.k).slice(0, PER_KIND);
    return all.flatMap(({ params }) => horizons.map((h) => ({ kind, params, ...h, minConfirm: Math.floor(next() * 3) })));
  });
}
/** Parámetros fuera de la cuadrícula: así cada estudio mide reglas nuevas y no da vueltas sobre las mismas. */
function wild(kind: LabRule["kind"], next: () => number): Record<string, number> | null {
  for (let i = 0; i < 20; i++) {
    const raw = Object.fromEntries(
      STRATEGIES[kind].params.map((p) => {
        const lo = Math.max(p.min, Math.min(...p.grid) * 0.6);
        const hi = Math.min(p.max, Math.max(...p.grid) * 1.5);
        return [p.key, Math.min(p.max, Math.max(p.min, Number((Math.round((lo + next() * (hi - lo)) / p.step) * p.step).toFixed(4))))];
      }),
    );
    const { params, problem } = checkParams(kind, raw);
    if (!problem) return params;
  }
  return null;
}
/** Mitad de la cuadrícula y mitad con parámetros nuevos. */
export function catalogue(seed: number): Idea[] {
  const next = random(seed * 7919 + 17);
  const known = sample(seed, HORIZONS).map((r, i) => ((Math.floor(i / HORIZONS.length) % PER_KIND) % 2 ? null : r)).filter((r) => r !== null);
  const fresh = KINDS.flatMap((kind) =>
    Array.from({ length: PER_KIND / 2 }, () => wild(kind, next)).flatMap((params) => (params ? HORIZONS.map((h): LabRule => ({ kind, params, ...h, minConfirm: Math.floor(next() * 3) })) : [])),
  );
  return [...known, ...fresh].map((rule) => ({ origin: "catalogo", rule }));
}
/**
 * Punto de partida: salió de medir más de 400 combinaciones de tendencia, líneas, patrones y agotamiento el 29 de diciembre de 2026.
 * Ganó por poco en los tres tramos, y con tantos intentos la suerte podría explicarlo. Entra al estudio como cualquier otra: si deja de ganar en el historial, no opera.
 */
export const CORE: Idea = { origin: "catalogo", rule: { kind: "agotamiento", params: RULE, timeframe: 300, holdCandles: 6, mode: "binary", minConfirm: 0 } };
/**
 * Práctica: dos entradas poco exigentes, retrocesos en una tendencia y precios lejos de su media, para que haya operaciones varias veces por hora.
 * Juntas acertaron 50 % en diez meses y necesitaban 53,5 %: pierden un poco. Existen porque la persona pidió ver operar al robot en DEMO.
 */
const practice = (kind: LabRule["kind"], params: LabRule["params"]): LabCandidate => ({ origin: "catalogo", rule: { kind, params, timeframe: 300, holdCandles: 3, mode: "binary", minConfirm: 0 }, fit: segment([]), check: segment([]), final: segment([]), passed: false, verdict: "Opera seguido para ver resultados. En el historial pierde un poco.", practice: true });
export const PRACTICE = [practice("agotamiento", { ...RULE, desviaciones: 1.5 }), practice("reversion", { periodo: 20, desv: 1.5 })];
/** Ganó en los tres tramos del historial por separado. No es una prueba de ventaja, pero lo que no llega aquí no opera. */
export const steady = (c: Pick<LabCandidate, "fit" | "check" | "final">) => wins(c.fit, MIN_FIT) && wins(c.check, MIN_AFTER) && wins(c.final, MIN_AFTER);
/** Una idea de fuera solo entra si es una regla conocida, con parámetros válidos y una duración que existe. */
export function validIdea(raw: { kind: string; params: Record<string, number>; horizon: number; minConfirm: number }): LabRule | null {
  const kind = KINDS.find((k) => k === raw.kind);
  const h = HORIZONS[raw.horizon];
  if (!kind || !h || !Number.isInteger(raw.minConfirm) || raw.minConfirm < 0 || raw.minConfirm > 3) return null;
  const known = Object.fromEntries(Object.entries(raw.params).filter(([k]) => STRATEGIES[kind].params.some((p) => p.key === k)));
  const { params, problem } = checkParams(kind, known);
  return problem ? null : { kind, params, ...h, minConfirm: raw.minConfirm };
}

/** Media de cada grupo de días frente a su propio error. */
export function strength(v: number[]): number {
  const mean = v.length ? v.reduce((a, x) => a + x, 0) / v.length : 0;
  const sd = v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (v.length - 1)) : 0;
  return sd > 0 ? Math.round((mean / (sd / Math.sqrt(v.length))) * 100) / 100 : 0;
}
type Priced = Pick<BacktestTrade, "t" | "pnl"> & { payout: number; /** Fin de la operación. */ end?: number };
export function segment(trades: Priced[]): LabSegment {
  const days = new Map<number, number>();
  let wins = 0;
  let losses = 0;
  let net = 0;
  let need = 0;
  for (const x of trades) {
    if (x.pnl > 0) wins++;
    else if (x.pnl < 0) losses++;
    net += x.pnl;
    need += breakevenFor(x.payout);
    const d = Math.floor(x.t / 86_400);
    days.set(d, (days.get(d) ?? 0) + x.pnl);
  }
  // Las señales de un mismo momento se parecen entre sí: la unidad para medir la suerte es el día, no la operación.
  const decided = wins + losses;
  return { trades: trades.length, wins, winRate: decided ? wins / decided : null, breakeven: trades.length ? need / trades.length : null, net: Math.round(net * 100) / 100, t: strength([...days.values()]) };
}
const wins = (s: LabSegment, min: number) => s.trades >= min && s.net > 0;
const rate = (s: LabSegment) => (s.winRate === null ? "sin dato" : (s.winRate * 100).toFixed(1) + " %") + " en " + s.trades;

/** Prepara las series una vez y devuelve cómo le va a cada regla. */
function meter(series: Series[], timeframes: number[]) {
  // La primera vela agrupada puede venir incompleta.
  const byTf = new Map<number, Candle[][]>([...new Set(timeframes)].map((tf) => [tf, series.map((s) => (tf === 300 ? s.candles : aggregate(s.candles, tf).slice(1)))]));
  const hours = new Map(series.flatMap((s) => Object.values(s.offers).map((o) => [o, openHours(o.schedule)] as const)));
  return (r: LabRule, ids?: string[]): (Priced & { end: number })[] => {
    const trades: (Priced & { end: number })[] = [];
    for (const [k, s] of series.entries()) {
      const offer = s.offers[r.mode];
      if (!offer || (ids && !ids.includes(s.id))) continue;
      const got = simulate(byTf.get(r.timeframe)![k], { ...r, direction: "ambas" }, { model: "opcion", payout: offer.payout, amount: 1, capital: 1e9, slippageBps: SLIP, commissionBps: 0, stopAtr: 0, takeAtr: 0, open: hours.get(offer) });
      for (const t of got) trades.push({ t: t.t, pnl: t.pnl, payout: offer.payout, end: t.exitT + r.timeframe });
    }
    return trades;
  };
}
/** Todo el historial para cada regla que ya está a prueba, en sus propios mercados. */
export function recheck(series: Series[], rules: Again[]): LabSegment[] {
  const run = meter(series, rules.map((x) => x.rule.timeframe));
  return rules.map((x) => segment(run(x.rule, x.ids)));
}

export type StudyResult = Omit<LabStudy, "id" | "at" | "ms">;
/** past: reglas ya examinadas con casi los mismos precios. Cada examen es otra ocasión de acertar por suerte, así que sube lo exigido. */
export function study(series: Series[], ideas: Idea[], onStep: (done: number, total: number) => void = () => undefined, past: string[] = []): StudyResult {
  const from = Math.min(...series.map((s) => s.candles[0].t));
  const to = Math.max(...series.map((s) => s.candles.at(-1)!.t));
  const cut1 = from + (to - from) * 0.5;
  const cut2 = from + (to - from) * 0.75;
  const run = meter(series, ideas.map((x) => x.rule.timeframe));
  const seen = new Set<string>();
  const list: LabCandidate[] = [];
  /** Comprobación y tramo final juntos: su fuerza y los días que abarca. */
  const later = new Map<LabRule, { t: number; days: number }>();
  const families = new Map<string, { trades: number; net: number }>();
  const whole = new Map<LabCandidate, LabSegment>();
  for (const [n, idea] of ideas.entries()) {
    const id = signature(idea.rule);
    if (seen.has(id)) continue;
    seen.add(id);
    const r = idea.rule;
    const trades = run(r);
    const all = segment(trades);
    const f = families.get(r.kind) ?? { trades: 0, net: 0 };
    families.set(r.kind, { trades: f.trades + all.trades, net: f.net + all.net });
    const after = trades.filter((t) => t.t >= cut1);
    later.set(r, { t: segment(after).t, days: new Set(after.map((t) => Math.floor(t.t / 86_400))).size });
    const c: LabCandidate = { rule: r, origin: idea.origin, fit: segment(trades.filter((t) => t.end <= cut1)), check: segment(trades.filter((t) => t.t >= cut1 && t.end <= cut2)), final: segment(trades.filter((t) => t.t >= cut2)), passed: false, verdict: "" };
    list.push(c);
    whole.set(c, all);
    onStep(n + 1, ideas.length);
  }
  // Una operación que cruza de un tramo a otro no cuenta en ninguno de los dos: su resultado ya es del siguiente.
  // Se elige solo con el primer tramo; los otros dos nada más pueden descartar.
  const best = list.filter((c) => wins(c.fit, MIN_FIT)).sort((a, b) => b.fit.t - a.fit.t).slice(0, FINALISTS);
  const exams = new Set([...past, ...best.map((c) => signature(c.rule))]).size;
  for (const c of best) {
    const l = later.get(c.rule)!;
    c.strength = l.t;
    c.need = strengthNeeded(exams, l.days);
    if (c.check.trades < MIN_AFTER || c.final.trades < MIN_AFTER) c.verdict = "Muy pocas operaciones fuera del ajuste para saber si gana: " + c.check.trades + " y " + c.final.trades + ".";
    else if (!wins(c.check, MIN_AFTER)) c.verdict = "Falló al comprobarla: " + rate(c.check);
    else if (!wins(c.final, MIN_AFTER)) c.verdict = "Falló en el tramo final: " + rate(c.final);
    else if (l.t < c.need) c.verdict = "Ganó, pero no lo suficiente: tras " + exams + " reglas examinadas, eso también lo logra la suerte.";
    else {
      c.passed = true;
      c.verdict = "Ganó en los tres tramos y con más fuerza de la que explica la suerte. Falta verla en DEMO.";
    }
  }
  // Las que prometen: ganaron en los tres tramos, aunque la suerte también podría explicarlo. Una por familia y duración.
  const seat = (c: LabCandidate) => c.rule.kind + "|" + c.rule.timeframe + "|" + c.rule.holdCandles;
  // Lo ganado en total, no por operación: una regla que casi no opera no puede ganarle el puesto a otra que rinde más.
  const total = (c: LabCandidate) => whole.get(c)!.net;
  const enough = (PER_DAY * (to - from)) / 86_400;
  const taken = new Set<string>();
  const explore = list
    .filter((c) => !c.passed && steady(c) && whole.get(c)!.trades >= enough)
    .sort((a, b) => total(b) - total(a))
    .filter((c) => !taken.has(seat(c)) && taken.add(seat(c)))
    .slice(0, PROMISING)
    .map((c) => ({ ...c, all: whole.get(c)! }));
  return {
    explore, instruments: series.map((s) => s.symbol), from, to, tested: list.length, passed: best.filter((c) => c.passed).length, exams, best,
    families: [...families].map(([k, v]) => ({ label: STRATEGIES[k as LabRule["kind"]].name, trades: v.trades, perTrade: v.trades ? Math.round((v.net / v.trades) * 1000) / 1000 : 0 })).sort((a, b) => b.perTrade - a.perTrade),
  };
}
