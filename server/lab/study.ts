/**
 * Estudio del laboratorio: mide muchas reglas sobre varios instrumentos a la vez. Cuentas puras, sin red ni base.
 *
 * El historial se parte en tres: 50 % para elegir, 25 % para comprobar y 25 % final. La regla se juzga con todos los instrumentos
 * juntos: elegir la mejor de cada par es la forma más fácil de confundir suerte con ventaja.
 */
import { openHours } from "../../shared/options.ts";
import { aggregate } from "../../shared/indicators.ts";
import { breakevenFor } from "../../shared/stats.ts";
import { checkParams, KINDS, STRATEGIES } from "../../shared/strategies.ts";
import type { BacktestTrade, Candle, LabCandidate, LabRule, LabSegment, LabStudy, OptionKind } from "../../shared/types.ts";
import { grid, simulate } from "../quant/backtest.ts";

/** Pago y franjas en que el bróker vende la modalidad. */
export type Offer = { payout: number; schedule: [number, number][] };
export type Series = { id: string; symbol: string; candles: Candle[]; offers: Partial<Record<OptionKind, Offer>> };
export type Idea = { rule: LabRule; origin: LabCandidate["origin"] };

/** Vela, velas que dura y modalidad: solo combinaciones cuya duración exacta vende IQ Option. */
export const HORIZONS: Pick<LabRule, "timeframe" | "holdCandles" | "mode">[] = [
  { timeframe: 300, holdCandles: 1, mode: "turbo" },
  { timeframe: 300, holdCandles: 3, mode: "binary" },
  { timeframe: 900, holdCandles: 1, mode: "binary" },
  { timeframe: 900, holdCandles: 4, mode: "binary" },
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
/** Muestra del catálogo: cada estudio recorre combinaciones distintas de todas las familias. */
export function catalogue(seed: number): Idea[] {
  const next = random(seed);
  return KINDS.flatMap((kind) => {
    const all = grid(kind).map((params) => ({ params, k: next() })).sort((a, b) => a.k - b.k).slice(0, PER_KIND);
    return all.flatMap(({ params }) => HORIZONS.map((h): Idea => ({ origin: "catalogo", rule: { kind, params, ...h, minConfirm: Math.floor(next() * 3) } })));
  });
}
/** Una idea de fuera solo entra si es una regla conocida, con parámetros válidos y una duración que existe. */
export function validIdea(raw: { kind: string; params: Record<string, number>; horizon: number; minConfirm: number }): LabRule | null {
  const kind = KINDS.find((k) => k === raw.kind);
  const h = HORIZONS[raw.horizon];
  if (!kind || !h || !Number.isInteger(raw.minConfirm) || raw.minConfirm < 0 || raw.minConfirm > 3) return null;
  const known = Object.fromEntries(Object.entries(raw.params).filter(([k]) => STRATEGIES[kind].params.some((p) => p.key === k)));
  const { params, problem } = checkParams(kind, known);
  return problem ? null : { kind, params, ...h, minConfirm: raw.minConfirm };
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
  const v = [...days.values()];
  const mean = v.length ? net / v.length : 0;
  const sd = v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (v.length - 1)) : 0;
  const decided = wins + losses;
  return { trades: trades.length, wins, winRate: decided ? wins / decided : null, breakeven: trades.length ? need / trades.length : null, net: Math.round(net * 100) / 100, t: sd > 0 ? Math.round((mean / (sd / Math.sqrt(v.length))) * 100) / 100 : 0 };
}
const wins = (s: LabSegment, min: number) => s.trades >= min && s.net > 0;
const rate = (s: LabSegment) => (s.winRate === null ? "sin dato" : (s.winRate * 100).toFixed(1) + " %") + " en " + s.trades;

export type StudyResult = Omit<LabStudy, "id" | "at" | "ms">;
export function study(series: Series[], ideas: Idea[], onStep: (done: number, total: number) => void = () => undefined): StudyResult {
  const from = Math.min(...series.map((s) => s.candles[0].t));
  const to = Math.max(...series.map((s) => s.candles.at(-1)!.t));
  const cut1 = from + (to - from) * 0.5;
  const cut2 = from + (to - from) * 0.75;
  // La primera vela agrupada puede venir incompleta.
  const byTf = new Map<number, Candle[][]>([...new Set(ideas.map((x) => x.rule.timeframe))].map((tf) => [tf, series.map((s) => (tf === 300 ? s.candles : aggregate(s.candles, tf).slice(1)))]));
  const hours = new Map(series.flatMap((s) => Object.values(s.offers).map((o) => [o, openHours(o.schedule)] as const)));
  const seen = new Set<string>();
  const list: LabCandidate[] = [];
  const families = new Map<string, { trades: number; net: number }>();
  for (const [n, idea] of ideas.entries()) {
    const id = signature(idea.rule);
    if (seen.has(id)) continue;
    seen.add(id);
    const r = idea.rule;
    const trades: Priced[] = [];
    for (const [k, s] of series.entries()) {
      const offer = s.offers[r.mode];
      if (!offer) continue;
      const got = simulate(byTf.get(r.timeframe)![k], { ...r, direction: "ambas" }, { model: "opcion", payout: offer.payout, amount: 1, capital: 1e9, slippageBps: SLIP, commissionBps: 0, stopAtr: 0, takeAtr: 0, open: hours.get(offer) });
      for (const t of got) trades.push({ t: t.t, pnl: t.pnl, payout: offer.payout, end: t.exitT + r.timeframe });
    }
    const all = segment(trades);
    const f = families.get(r.kind) ?? { trades: 0, net: 0 };
    families.set(r.kind, { trades: f.trades + all.trades, net: f.net + all.net });
    list.push({ rule: r, origin: idea.origin, fit: segment(trades.filter((t) => t.end! <= cut1)), check: segment(trades.filter((t) => t.t >= cut1 && t.end! <= cut2)), final: segment(trades.filter((t) => t.t >= cut2)), passed: false, verdict: "" });
    onStep(n + 1, ideas.length);
  }
  // Una operación que cruza de un tramo a otro no cuenta en ninguno de los dos: su resultado ya es del siguiente.
  // Se elige solo con el primer tramo; los otros dos nada más pueden descartar.
  const best = list.filter((c) => wins(c.fit, MIN_FIT)).sort((a, b) => b.fit.t - a.fit.t).slice(0, FINALISTS);
  for (const c of best) {
    if (!wins(c.check, MIN_AFTER)) c.verdict = "Falló al comprobarla: " + rate(c.check);
    else if (!wins(c.final, MIN_AFTER)) c.verdict = "Falló en el tramo final: " + rate(c.final);
    else {
      c.passed = true;
      c.verdict = "Ganó en los tres tramos. Aún puede ser suerte: falta verla en DEMO.";
    }
  }
  return {
    instruments: series.map((s) => s.symbol), from, to, tested: list.length, passed: best.filter((c) => c.passed).length, best,
    families: [...families].map(([k, v]) => ({ label: STRATEGIES[k as LabRule["kind"]].name, trades: v.trades, perTrade: v.trades ? Math.round((v.net / v.trades) * 1000) / 1000 : 0 })).sort((a, b) => b.perTrade - a.perTrade),
  };
}
