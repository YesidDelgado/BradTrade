/**
 * Pruebas históricas. La señal nace al cierre de la vela i y la entrada es la apertura de i+1, con deslizamiento en contra.
 * Solo cuentan las velas desde las que existe una opción con la duración exacta y en las horas en que el bróker la vende.
 * Muestra: 70 % para ajustar y 30 % final que no se usa para decidir nada. Walk-forward: optimiza en un tramo y mide en el siguiente.
 */
import { aligned } from "../../shared/options.ts";
import { atr } from "../../shared/indicators.ts";
import { breakevenFor, metrics } from "../../shared/stats.ts";
import { checkParams, prepare, STRATEGIES, type Rules } from "../../shared/strategies.ts";
import type { BacktestInput, BacktestTrade, Candle, Metrics, OptimizeRow, StrategyInput, WalkWindow } from "../../shared/types.ts";

type Costs = Pick<BacktestInput, "model" | "payout" | "amount" | "capital" | "slippageBps" | "commissionBps" | "stopAtr" | "takeAtr"> & { /** Horas en que se puede operar, en segundos UTC. */ open?(sec: number): boolean };
export const IN_SAMPLE = 0.7;

/** Simula entre las velas [from, to). Una operación a la vez, como limita el gestor de riesgo por instrumento. */
export function simulate(c: Candle[], s: Rules & Pick<StrategyInput, "holdCandles" | "mode" | "timeframe">, k: Costs, from = 0, to = c.length): BacktestTrade[] {
  const at = prepare(s, c);
  const range = k.model === "direccional" ? atr(c) : [];
  const out: BacktestTrade[] = [];
  let capital = k.capital;
  for (let i = Math.max(from, 1); i + 1 < to; i++) {
    const close = c[i].t + s.timeframe;
    if (k.model === "opcion" && !aligned(s.mode, close, s.timeframe * s.holdCandles)) continue;
    if (k.open && !k.open(close)) continue;
    const h = at(i);
    if (!h) continue;
    if (capital < k.amount) break; // sin saldo no hay más operaciones
    const sign = h.direction === "alza" ? 1 : -1;
    const entry = c[i + 1].o * (1 + (sign * k.slippageBps) / 10_000);
    const last = i + s.holdCandles; // última vela que dura la operación
    if (last >= to) break;
    if (k.model === "opcion" && c[last].t !== c[i].t + s.timeframe * s.holdCandles) continue; // hay un hueco: esa operación no existió
    let exit = c[last].c;
    let end = last;
    let pnl: number;
    if (k.model === "opcion") {
      const move = (exit - entry) * sign;
      pnl = move > 0 ? k.amount * k.payout : move < 0 ? -k.amount : 0;
    } else {
      const stop = k.stopAtr > 0 ? entry - sign * range[i] * k.stopAtr : null;
      const take = k.takeAtr > 0 ? entry + sign * range[i] * k.takeAtr : null;
      for (let j = i + 1; j <= last; j++) {
        // Si en la misma vela se tocan ambos, cuenta el peor caso.
        if (stop !== null && (sign > 0 ? c[j].l <= stop : c[j].h >= stop)) {
          exit = sign > 0 ? Math.min(stop, c[j].o) : Math.max(stop, c[j].o);
          end = j;
          break;
        }
        if (take !== null && (sign > 0 ? c[j].h >= take : c[j].l <= take)) {
          exit = take;
          end = j;
          break;
        }
      }
      exit *= 1 - (sign * k.slippageBps) / 10_000;
      pnl = k.amount * (((exit - entry) / entry) * sign - (2 * k.commissionBps) / 10_000);
    }
    capital += pnl;
    out.push({ t: c[i + 1].t, exitT: c[end].t, direction: h.direction, entry, exit, pnl: Math.round(pnl * 1e4) / 1e4 });
    i = end - 1;
  }
  return out;
}

const measure = (t: BacktestTrade[], k: Costs): Metrics => metrics(t.map((x) => x.pnl), k.capital, k.model === "opcion" ? breakevenFor(k.payout) : null);

/** Combinaciones de la cuadrícula de la estrategia, sin las que no tienen sentido. */
export function grid(kind: StrategyInput["kind"]): Record<string, number>[] {
  let list: Record<string, number>[] = [{}];
  for (const p of STRATEGIES[kind].params) list = list.flatMap((x) => p.grid.map((v) => ({ ...x, [p.key]: v })));
  return list.filter((x) => !checkParams(kind, x).problem);
}
/** Mejor expectativa con un mínimo de operaciones: pocas operaciones con suerte no ganan. */
const better = (a: Metrics, b: Metrics, min: number) => (a.trades >= min ? a.expectancy! : -Infinity) - (b.trades >= min ? b.expectancy! : -Infinity);
const pause = () => new Promise<void>((r) => setImmediate(r));

export async function walkForward(c: Candle[], s: StrategyInput, k: Costs, windows = 4): Promise<WalkWindow[]> {
  const train = Math.floor(c.length / (windows + 1) / 0.6);
  const test = Math.floor((c.length - train) / windows);
  if (test < 50 || train < 200) return [];
  const out: WalkWindow[] = [];
  for (let w = 0; w < windows; w++) {
    const start = w * test;
    const mid = start + train;
    const end = Math.min(mid + test, c.length);
    let best: { params: Record<string, number>; m: Metrics } | null = null;
    for (const params of grid(s.kind)) {
      const m = measure(simulate(c, { ...s, params }, k, start, mid), k);
      if (!best || better(m, best.m, 8) > 0) best = { params, m };
      await pause(); // el robot sigue atendiendo mientras se calcula
    }
    if (!best) continue;
    out.push({ from: c[mid].t, to: c[end - 1].t, params: best.params, inSample: best.m, outSample: measure(simulate(c, { ...s, params: best.params }, k, mid, end), k) });
  }
  return out;
}

export async function backtest(c: Candle[], s: StrategyInput, k: Costs) {
  const cut = Math.floor(c.length * IN_SAMPLE);
  const trades = simulate(c, s, k);
  const walk = await walkForward(c, s, k);
  let v = k.capital;
  const equity = [{ t: c[0].t, v }];
  for (const t of trades) equity.push({ t: t.exitT, v: Math.round((v += t.pnl) * 100) / 100 });
  const all = measure(trades, k);
  const outSample = measure(simulate(c, s, k, cut), k);
  const notes: string[] = [];
  if (all.trades < 30) notes.push("Solo " + all.trades + " operaciones: es muy poco para sacar conclusiones.");
  if (outSample.breakeven !== null && outSample.winRate !== null && outSample.winRate <= outSample.breakeven) notes.push("Fuera de muestra no supera el punto de equilibrio.");
  else if (outSample.breakeven !== null && outSample.winLow !== null && outSample.winLow <= outSample.breakeven) notes.push("Fuera de muestra supera el equilibrio, pero dentro del margen de error: puede ser azar.");
  if (all.trades && outSample.expectancy !== null && all.expectancy! > 0 && outSample.expectancy <= 0) notes.push("Gana en el total y pierde en el tramo final: posible sobreajuste.");
  if (!walk.length) notes.push("No alcanzan las velas para el walk-forward. Pide más historial.");
  const joined = walk.length ? { trades: walk.reduce((n, w) => n + w.outSample.trades, 0), wins: walk.reduce((n, w) => n + w.outSample.wins, 0), net: walk.reduce((n, w) => n + w.outSample.net, 0) } : null;
  return {
    cutAt: c[cut].t,
    all,
    inSample: measure(simulate(c, s, k, 0, cut), k),
    outSample,
    walk,
    walkTotal: joined ? walkMetrics(c, s, k, walk) : null,
    equity,
    trades,
    notes,
  };
}
/** Une los tramos fuera de muestra del walk-forward en una sola medición. */
function walkMetrics(c: Candle[], s: StrategyInput, k: Costs, walk: WalkWindow[]): Metrics {
  const index = new Map(c.map((x, i) => [x.t, i]));
  return measure(
    walk.flatMap((w) => simulate(c, { ...s, params: w.params }, k, index.get(w.from)!, index.get(w.to)! + 1)),
    k,
  );
}

/** Ordena por el tramo de ajuste y muestra aparte el resultado fuera de muestra, que no influye en el orden. */
export async function optimize(c: Candle[], s: StrategyInput, k: Costs, top = 10): Promise<OptimizeRow[]> {
  const cut = Math.floor(c.length * IN_SAMPLE);
  const rows: { params: Record<string, number>; inSample: Metrics }[] = [];
  for (const params of grid(s.kind)) {
    rows.push({ params, inSample: measure(simulate(c, { ...s, params }, k, 0, cut), k) });
    await pause();
  }
  return rows
    .sort((a, b) => better(b.inSample, a.inSample, 10) || b.inSample.trades - a.inSample.trades)
    .slice(0, top)
    .map((r) => ({ ...r, outSample: measure(simulate(c, { ...s, params: r.params }, k, cut), k) }));
}
