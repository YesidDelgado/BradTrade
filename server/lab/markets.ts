/**
 * Estudio de forex, cripto, acciones, índices y materias primas. Cuentas puras, sin red ni base.
 *
 * Aquí no hay pago fijo: se gana lo que se mueva el precio, menos lo que cobra IQ Option por entrar, salir y mantener abierto. Cada
 * regla se juzga con todos los mercados de su grupo juntos y con el mismo examen que las opciones.
 */
import { aggregate } from "../../shared/indicators.ts";
import { strengthNeeded } from "../../shared/stats.ts";
import type { Candle, MarketCandidate, MarketCost, MarketGroup, MarketRule, MarketSegment, MarketStudy } from "../../shared/types.ts";
import { simulate } from "../quant/backtest.ts";
import { sample, strength } from "./study.ts";

export type MarketSeries = { id: string; symbol: string; group: MarketGroup; cost: MarketCost; candles: Candle[] };
/** Velas de 4 horas y de un día; la operación dura de un día a un mes. */
export const BASE = 14_400;
export const MARKET_HORIZONS: Pick<MarketRule, "timeframe" | "holdCandles">[] = [
  { timeframe: 14_400, holdCandles: 6 },
  { timeframe: 14_400, holdCandles: 30 },
  { timeframe: 86_400, holdCandles: 5 },
  { timeframe: 86_400, holdCandles: 20 },
];
/** Salida de protección, en veces el rango medio de una vela. */
const STOP = 3;
const DAY = 86_400;
/** Lo que pasa en un mismo mes se parece entre mercados: la suerte se mide por bloques de 30 días. */
const BLOCK = 30 * DAY;
/** IQ Option cobra por mantener abierto a las 22:00 UTC. */
const NIGHT = 22 * 3600;
const FINALISTS = 8;
const MIN_FIT = 60;
const MIN_AFTER = 25;
const MIN_MARKETS = 3;
const UNIT = 10_000;

export const marketRules = (seed: number): MarketRule[] => sample(seed, MARKET_HORIZONS);
export const marketSignature = (group: MarketGroup, r: MarketRule) => [group, r.kind, ...Object.keys(r.params).sort().map((k) => k + "=" + r.params[k]), r.timeframe, r.holdCandles, r.minConfirm].join("|");
export const nights = (from: number, to: number) => Math.max(0, Math.floor((to - NIGHT) / DAY) - Math.floor((from - NIGHT) / DAY));
export const costOf = (c: MarketCost, long: boolean, from: number, to: number) => c.spread + c.open + (nights(from, to) * (long ? c.nightLong : c.nightShort)) / 365;

type Trade = { t: number; end: number; gross: number; net: number; /** Sin lo que habría dado la tendencia general de ese mercado. */ own: number };
const blocks = (list: Trade[], value: (t: Trade) => number) => {
  const m = new Map<number, number>();
  for (const x of list) m.set(Math.floor(x.t / BLOCK), (m.get(Math.floor(x.t / BLOCK)) ?? 0) + value(x));
  return [...m.values()];
};
const mean = (list: Trade[], value: (t: Trade) => number) => (list.length ? Math.round((list.reduce((a, x) => a + value(x), 0) / list.length) * 1e6) / 1e6 : 0);
const segment = (list: Trade[]): MarketSegment => ({ trades: list.length, winRate: list.length ? list.filter((x) => x.net > 0).length / list.length : null, perTrade: mean(list, (x) => x.net), t: strength(blocks(list, (x) => x.net)) });
const middle = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;
const wins = (s: MarketSegment, min: number) => s.trades >= min && s.perTrade > 0;
const pc = (v: number) => (v > 0 ? "+" : "") + (v * 100).toFixed(2).replace(".", ",") + " % por operación en ";

export type MarketResult = Omit<MarketStudy, "id" | "at" | "ms">;
export function marketStudy(all: MarketSeries[], rules: MarketRule[], past: string[] = [], onStep: (done: number, total: number) => void = () => undefined): MarketResult {
  const groups = [...new Set(all.map((s) => s.group))].map((group) => ({ group, series: all.filter((s) => s.group === group) })).filter((g) => g.series.length >= MIN_MARKETS);
  const list: { c: MarketCandidate; own: number; months: number; ownMean: number }[] = [];
  const out: MarketStudy["groups"] = [];
  let done = 0;
  for (const { group, series } of groups) {
    // Un solo corte para todo el grupo: si cada mercado tuviera el suyo, uno contaría el futuro de otro.
    const from = middle(series.map((s) => s.candles[0].t));
    const to = Math.max(...series.map((s) => s.candles.at(-1)!.t));
    const cut1 = from + (to - from) * 0.5;
    const cut2 = from + (to - from) * 0.75;
    const ready = series.map((s) => {
      const late = s.candles.filter((c) => c.t >= cut1);
      const drift = late.length > 1 ? Math.log(late.at(-1)!.c / late[0].o) / (late.at(-1)!.t - late[0].t) : 0;
      return { s, drift, byTf: new Map([[BASE, s.candles], [DAY, aggregate(s.candles, DAY).slice(1)]]) };
    });
    let trades = 0;
    let gross = 0;
    let net = 0;
    for (const rule of rules) {
      const got: Trade[] = [];
      for (const { s, drift, byTf } of ready) {
        const raw = simulate(byTf.get(rule.timeframe)!, { ...rule, mode: "binary", direction: "ambas" }, { model: "direccional", payout: 0, amount: UNIT, capital: 1e12, slippageBps: 0, commissionBps: 0, stopAtr: STOP, takeAtr: 0 });
        for (const x of raw) {
          const end = x.exitT + rule.timeframe;
          const long = x.direction === "alza";
          const g = x.pnl / UNIT;
          const n = g - costOf(s.cost, long, x.t, end);
          got.push({ t: x.t, end, gross: g, net: n, own: n - (long ? 1 : -1) * drift * (end - x.t) });
        }
      }
      trades += got.length;
      for (const x of got) (gross += x.gross), (net += x.net);
      const later = got.filter((x) => x.t >= cut1);
      const own = blocks(later, (x) => x.own);
      // Una operación que cruza de un tramo a otro no cuenta en ninguno de los dos.
      list.push({ own: strength(own), months: own.length, ownMean: mean(later, (x) => x.own), c: { group, rule, fit: segment(got.filter((x) => x.end <= cut1)), check: segment(got.filter((x) => x.t >= cut1 && x.end <= cut2)), final: segment(got.filter((x) => x.t >= cut2)), strength: 0, need: 0, passed: false, verdict: "" } });
      onStep(++done, groups.length * rules.length);
    }
    out.push({ group, markets: series.map((s) => s.symbol), from, spread: middle(series.map((s) => s.cost.spread)), yearly: middle(series.map((s) => Math.max(s.cost.nightLong, s.cost.nightShort))), trades, gross: trades ? gross / trades : 0, net: trades ? net / trades : 0 });
  }
  const best = list.filter((x) => wins(x.c.fit, MIN_FIT)).sort((a, b) => b.c.fit.t - a.c.fit.t).slice(0, FINALISTS);
  const exams = new Set([...past, ...best.map((x) => marketSignature(x.c.group, x.c.rule))]).size;
  for (const { c, own, months, ownMean } of best) {
    c.strength = own;
    c.need = strengthNeeded(exams, months);
    if (c.check.trades < MIN_AFTER || c.final.trades < MIN_AFTER) c.verdict = "Muy pocas operaciones fuera del ajuste para saber si gana: " + c.check.trades + " y " + c.final.trades + ".";
    else if (!wins(c.check, MIN_AFTER)) c.verdict = "Falló al comprobarla: " + pc(c.check.perTrade) + c.check.trades + ".";
    else if (!wins(c.final, MIN_AFTER)) c.verdict = "Falló en el tramo final: " + pc(c.final.perTrade) + c.final.trades + ".";
    else if (ownMean <= 0) c.verdict = "Ganó solo por la tendencia general del mercado, no por la regla.";
    else if (own < c.need) c.verdict = "Ganó, pero no lo suficiente: tras " + exams + " reglas examinadas, eso también lo logra la suerte.";
    else {
      c.passed = true;
      c.verdict = "Ganó en los tres tramos, después de costos y con más fuerza de la que explica la suerte.";
    }
  }
  return { from: Math.min(...out.map((g) => g.from)), to: Math.max(...all.map((s) => s.candles.at(-1)!.t)), tested: list.length, passed: best.filter((x) => x.c.passed).length, exams, groups: out, best: best.map((x) => x.c) };
}
