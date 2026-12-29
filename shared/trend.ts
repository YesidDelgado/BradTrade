/**
 * Seguir la tendencia con velas diarias: tener la moneda mientras su precio esté por encima de sus promedios y dólares si no.
 * Cálculo puro. La misma función decide hoy y mide el pasado.
 */
import type { Candle } from "./types.ts";

export const COINS = ["BTC", "ETH"] as const;
export type Coin = (typeof COINS)[number];
/** Cuatro promedios a la vez: elegir solo el que mejor salió en el pasado sería engañarse. */
export const WINDOWS = [20, 50, 100, 200];
/** Comisión de Binance (0,1 %) más el margen entre compra y venta. */
export const COST = 0.0015;
/** Cuánto puede alejarse una moneda de su parte antes de reajustarla. */
const DRIFT = 0.1;
export const DAY = 86_400;

export type Prices = Record<Coin, number>;
export type Book = { cash: number; units: Record<Coin, number>; target: Record<Coin, number> };
export type Fill = { coin: Coin; side: "compra" | "venta"; units: number; price: number; value: number; cost: number };

/** Parte de los promedios que el último cierre supera: 0, 0,25, 0,5, 0,75 o 1. Sin 200 días de precios no se sabe. */
export function strengthOf(closes: number[]): number | null {
  if (closes.length < Math.max(...WINDOWS)) return null;
  const last = closes.at(-1)!;
  return WINDOWS.filter((w) => last > closes.slice(-w).reduce((a, x) => a + x, 0) / w).length / WINDOWS.length;
}
export const newBook = (cash: number): Book => ({ cash, units: { BTC: 0, ETH: 0 }, target: { BTC: 0, ETH: 0 } });
export const worth = (b: Book, p: Prices) => b.cash + COINS.reduce((a, c) => a + b.units[c] * p[c], 0);

/** Lleva cada moneda a su parte. Vende primero y compra solo con lo que hay: nunca pide prestado. */
export function rebalance(b: Book, p: Prices, want: Record<Coin, number>): { book: Book; fills: Fill[] } {
  const total = worth(b, p);
  const book: Book = { cash: b.cash, units: { ...b.units }, target: { ...want } };
  const fills: Fill[] = [];
  const moves = COINS.map((coin) => {
    const has = b.units[coin] * p[coin];
    const goal = (want[coin] / COINS.length) * total;
    return { coin, delta: want[coin] !== b.target[coin] || Math.abs(has - goal) > DRIFT * total ? goal - has : 0 };
  }).sort((a, z) => a.delta - z.delta);
  for (const { coin, delta } of moves) {
    if (Math.abs(delta) < total * 0.001) continue;
    const value = delta < 0 ? -delta : Math.min(delta, book.cash / (1 + COST));
    const units = delta < 0 && want[coin] === 0 ? book.units[coin] : value / p[coin];
    const cost = value * COST;
    book.units[coin] = delta < 0 ? Math.max(0, book.units[coin] - units) : book.units[coin] + units;
    book.cash = Math.max(0, book.cash + (delta < 0 ? value : -value) - cost);
    fills.push({ coin, side: delta < 0 ? "venta" : "compra", units, price: p[coin], value, cost });
  }
  return { book, fills };
}

export type TrendPoint = { t: number; v: number; hold: number };
/** Lo que habría pasado con estos precios, día por día, frente a comprar mitad y mitad y no hacer nada. */
export function replay(candles: Record<Coin, Candle[]>): TrendPoint[] {
  const other = new Map(candles.ETH.map((c) => [c.t, c.c]));
  const days = candles.BTC.filter((c) => other.has(c.t)).map((c) => ({ t: c.t, p: { BTC: c.c, ETH: other.get(c.t)! } }));
  const from = Math.max(...WINDOWS) - 1;
  if (days.length <= from + 1) return [];
  const start = 1000;
  let book = newBook(start);
  const first = days[from].p;
  const held = Object.fromEntries(COINS.map((c) => [c, start / COINS.length / (1 + COST) / first[c]])) as Record<Coin, number>;
  const out: TrendPoint[] = [];
  for (let i = from; i < days.length; i++) {
    const { t, p } = days[i];
    const want = Object.fromEntries(COINS.map((c) => [c, strengthOf(days.slice(i - from, i + 1).map((d) => d.p[c]))!])) as Record<Coin, number>;
    // El valor se anota antes de mover: la decisión de hoy solo cuenta desde mañana.
    out.push({ t, v: worth(book, p), hold: COINS.reduce((a, c) => a + held[c] * p[c], 0) });
    book = rebalance(book, p, want).book;
  }
  return out;
}

export type TrendSpan = { annual: number; worst: number };
export type TrendPast = { from: number; to: number; all: Record<"trend" | "hold", TrendSpan>; recent: Record<"trend" | "hold", TrendSpan & { from: number }>; years: { year: number; trend: number; hold: number }[] };
function span(points: TrendPoint[], k: "v" | "hold"): TrendSpan {
  let top = 0;
  let worst = 0;
  for (const x of points) {
    top = Math.max(top, x[k]);
    worst = Math.min(worst, x[k] / top - 1);
  }
  const years = (points.at(-1)!.t - points[0].t) / DAY / 365;
  return { annual: (points.at(-1)![k] / points[0][k]) ** (1 / years) - 1, worst };
}
export function past(points: TrendPoint[]): TrendPast | null {
  if (points.length < 400) return null;
  const last = points.at(-1)!;
  const recent = points.filter((x) => x.t >= last.t - 5 * 365 * DAY);
  const years: TrendPast["years"] = [];
  let before = points[0];
  for (const [i, x] of points.entries()) {
    const year = new Date(x.t * 1000).getUTCFullYear();
    if (i === points.length - 1 || new Date(points[i + 1].t * 1000).getUTCFullYear() !== year) {
      years.push({ year, trend: x.v / before.v - 1, hold: x.hold / before.hold - 1 });
      before = x;
    }
  }
  return { from: points[0].t, to: last.t, all: { trend: span(points, "v"), hold: span(points, "hold") }, recent: { trend: { ...span(recent, "v"), from: recent[0].t }, hold: { ...span(recent, "hold"), from: recent[0].t } }, years };
}

export type TrendTrade = Fill & { id: number; at: string };
export type TrendState = {
  on: boolean;
  startedAt: string | null;
  /** Dinero simulado con que empezó. */
  start: number;
  cash: number;
  value: number | null;
  /** Lo que valdría haber comprado mitad y mitad al empezar. */
  hold: number | null;
  coins: { coin: Coin; price: number | null; units: number; value: number | null; strength: number | null }[];
  priceAt: string | null;
  nextAt: string;
  message: string | null;
  days: { t: number; v: number; hold: number }[];
  trades: TrendTrade[];
  past: TrendPast | null;
};
