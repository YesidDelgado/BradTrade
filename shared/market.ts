/** Lectura de un par para la pantalla de mercados y para la IA: tendencia en varios tiempos, canal, patrones y cuánto falta para una entrada. */
import { adx, aggregate, channel, closes, ema, levels, rsi } from "./indicators.ts";
import { candlePatterns, marketPatterns } from "./patterns.ts";
import type { Candle, Direction, PatternHit } from "./types.ts";

export type Trend = "alcista" | "bajista" | "lateral";
export type MarketReading = {
  /** Tendencia de fondo: la de 20 horas, si también se ve en 15 minutos o en 1 hora. */
  trend: Trend;
  frames: { minutes: number; trend: Trend }[];
  /** Fuerza de la tendencia en 15 minutos (ADX). */
  adx: number | null;
  rsi: number | null;
  price: number;
  changePct: number | null;
  /** Cuánto se aparta el precio de la línea del canal, en desviaciones. */
  stretch: number;
  /** De 0 a 1: qué tan cerca está de una entrada a favor de la tendencia. Null si no hay tendencia de fondo clara. */
  near: number | null;
  direction: Direction | null;
  patterns: PatternHit[];
  support: number | null;
  resistance: number | null;
  /** Últimos cierres y los dos extremos de la línea del canal, para dibujarlos. */
  line: number[];
  channel: { from: number; to: number; dev: number };
};
export const RULE = { periodo: 100, desviaciones: 3, tendencia: 240 };
/** Los pares reales entre estas ocho divisas. Siempre los mismos: si cambiaran con la hora, cada estudio diría otra cosa. */
export const PAIRS = /^(USD|EUR|GBP|JPY|CHF|CAD|AUD|NZD){2}$/;
/** Horas UTC en que salió casi 9 de cada 10 entradas en los diez meses medidos. */
export const BUSY = { from: 6, to: 16 };

const last = (v: number[]) => (Number.isFinite(v.at(-1)) ? v.at(-1)! : null);
function trendOf(c: Candle[]): Trend {
  const x = closes(c);
  if (x.length < 55) return "lateral";
  const e20 = ema(x, 20);
  const e50 = ema(x, 50);
  const i = x.length - 1;
  if (e20[i] > e50[i] && x[i] > e50[i] && e50[i] > e50[i - 3]) return "alcista";
  if (e20[i] < e50[i] && x[i] < e50[i] && e50[i] < e50[i - 3]) return "bajista";
  return "lateral";
}
/** c: velas cerradas de 5 minutos. Null si no alcanzan. */
export function readMarket(c: Candle[]): MarketReading | null {
  if (c.length < RULE.tendencia * 2) return null;
  const x = closes(c);
  const i = c.length - 1;
  const m15 = aggregate(c, 900);
  const frames = [
    { minutes: 5, trend: trendOf(c) },
    { minutes: 15, trend: trendOf(m15) },
    { minutes: 60, trend: trendOf(aggregate(c, 3600)) },
  ];
  const slow = ema(x, RULE.tendencia)[i];
  // La entrada depende de la EMA lenta, igual que la regla que opera: sin ella a favor no hay tendencia de fondo.
  const side = x[i] > slow ? "alcista" : "bajista";
  const trend: Trend = frames.slice(1).some((f) => f.trend === side) ? side : "lateral";
  const ch = channel(x, RULE.periodo);
  const stretch = ch.dev[i] > 0 ? (x[i] - ch.line[i]) / ch.dev[i] : 0;
  const direction: Direction = x[i] > slow ? "alza" : "baja";
  const walls = levels(c);
  const wall = (kind: "soporte" | "resistencia") => walls.filter((l) => l.kind === kind).sort((a, b) => Math.abs(a.price - x[i]) - Math.abs(b.price - x[i]))[0]?.price ?? null;
  return {
    trend, frames, adx: last(adx(m15).adx), rsi: last(rsi(x)), price: x[i], changePct: c.length > 288 ? (x[i] / x[i - 288] - 1) * 100 : null, stretch,
    near: trend === "lateral" ? null : Math.max(0, Math.min(1, ((direction === "alza" ? -1 : 1) * stretch) / RULE.desviaciones)), direction: trend === "lateral" ? null : direction,
    patterns: [...candlePatterns(c, i), ...marketPatterns(c)], support: wall("soporte"), resistance: wall("resistencia"),
    line: x.slice(-RULE.periodo), channel: { from: ch.line[i] - ch.slope[i] * (RULE.periodo - 1), to: ch.line[i], dev: ch.dev[i] },
  };
}

export type MarketRow = { id: string; symbol: string; name: string; open: boolean; /** Cuándo abre o cierra, según IQ Option. */ changesAt: string | null; payout: number | null; at: string | null; reading: MarketReading | null };
export type AiRecord = { n: number; wins: number; net: number };
export type MarketState = {
  rows: MarketRow[];
  open: number;
  /** Próxima apertura, si todo está cerrado. */
  opensAt: string | null;
  ai: { ready: boolean; text: string | null; at: string | null; /** Señales que la IA aprobó y descartó, con su resultado aunque no se operaran. */ enter: AiRecord; pass: AiRecord; /** Falso si sus descartes habrían ganado: entonces opina, pero no decide. */ trusted: boolean };
};
