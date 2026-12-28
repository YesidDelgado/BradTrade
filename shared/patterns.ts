/** Lectura de velas y estructura. Cada hallazgo dice en qué vela ocurrió y por qué. */
import { adx, atr, ema, closes, pivots } from "./indicators.ts";
import type { Candle, Direction, PatternHit } from "./types.ts";

const body = (c: Candle) => Math.abs(c.c - c.o);
const range = (c: Candle) => c.h - c.l;
const upperWick = (c: Candle) => c.h - Math.max(c.o, c.c);
const lowerWick = (c: Candle) => Math.min(c.o, c.c) - c.l;

/** Patrones de la vela i (cerrada), con la tendencia corta previa como contexto. */
export function candlePatterns(c: Candle[], i: number): PatternHit[] {
  const x = c[i];
  const p = c[i - 1];
  if (!x || !p || i < 6 || range(x) <= 0) return [];
  const out: PatternHit[] = [];
  const add = (name: string, dir: Direction | null, note: string) => out.push({ name, dir, t: x.t, note });
  const before = p.c - c[i - 6].c;
  if (body(x) <= range(x) * 0.1) add("Doji", null, "Apertura y cierre casi iguales: indecisión.");
  else if (lowerWick(x) >= body(x) * 2 && upperWick(x) <= body(x) * 0.6 && before < 0) add("Martillo", "alza", "Mecha inferior larga tras una caída.");
  if (lowerWick(x) >= range(x) * 0.66 && body(x) <= range(x) * 0.3) add("Pin bar", "alza", "Rechazo de precios bajos.");
  else if (upperWick(x) >= range(x) * 0.66 && body(x) <= range(x) * 0.3) add("Pin bar", "baja", "Rechazo de precios altos.");
  if (p.c < p.o && x.c > x.o && x.c >= p.o && x.o <= p.c && body(x) > body(p)) add("Envolvente", "alza", "El cuerpo cubre la vela bajista anterior.");
  if (p.c > p.o && x.c < x.o && x.c <= p.o && x.o >= p.c && body(x) > body(p)) add("Envolvente", "baja", "El cuerpo cubre la vela alcista anterior.");
  return out;
}

export type Structure = "alcista" | "bajista" | "lateral";
/** Máximos y mínimos crecientes o decrecientes en los últimos cuatro giros. */
export function structure(c: Candle[]): { now: Structure; before: Structure } {
  const read = (p: ReturnType<typeof pivots>): Structure => {
    const hi = p.filter((x) => x.kind === "alto").slice(-2);
    const lo = p.filter((x) => x.kind === "bajo").slice(-2);
    if (hi.length < 2 || lo.length < 2) return "lateral";
    if (hi[1].price > hi[0].price && lo[1].price > lo[0].price) return "alcista";
    if (hi[1].price < hi[0].price && lo[1].price < lo[0].price) return "bajista";
    return "lateral";
  };
  const all = pivots(c);
  return { now: read(all), before: read(all.slice(0, -2)) };
}

/** Patrones de varias velas sobre la última cerrada. */
export function marketPatterns(c: Candle[]): PatternHit[] {
  const i = c.length - 1;
  if (i < 60) return [];
  const x = c[i];
  const out: PatternHit[] = [];
  const add = (name: string, dir: Direction | null, note: string) => out.push({ name, dir, t: x.t, note });
  const a = atr(c);
  const e20 = ema(closes(c), 20);
  const e50 = ema(closes(c), 50);
  const win = c.slice(i - 20, i);
  const hi = Math.max(...win.map((w) => w.h));
  const lo = Math.min(...win.map((w) => w.l));
  if (x.c > hi) add("Ruptura", "alza", "Cierre sobre el máximo de 20 velas.");
  else if (x.c < lo) add("Ruptura", "baja", "Cierre bajo el mínimo de 20 velas.");
  else if (x.h > hi) add("Rechazo", "baja", "Superó el máximo de 20 velas y cerró por debajo.");
  else if (x.l < lo) add("Rechazo", "alza", "Perdió el mínimo de 20 velas y cerró por encima.");
  if (hi - lo < a[i] * 4 && adx(c).adx[i] < 20) add("Consolidación", null, "Rango estrecho y tendencia débil.");
  const up = e20[i] > e50[i];
  if (up && x.l <= e20[i] && x.c > e20[i] && x.c > x.o) add("Pullback", "alza", "Retroceso a la EMA 20 en tendencia alcista y rebote.");
  if (!up && x.h >= e20[i] && x.c < e20[i] && x.c < x.o) add("Pullback", "baja", "Retroceso a la EMA 20 en tendencia bajista y rechazo.");
  const move = e20[i] - e50[i];
  if (Math.abs(move) > a[i] && (up ? x.c < e20[i] && x.c > e50[i] : x.c > e20[i] && x.c < e50[i])) add("Retroceso", up ? "alza" : "baja", "Corrección entre las EMA 20 y 50, sin perder la tendencia.");
  const s = structure(c);
  if (s.now !== s.before && s.now !== "lateral" && s.before !== "lateral") add("Cambio de estructura", s.now === "alcista" ? "alza" : "baja", "Los giros pasaron de " + s.before + " a " + s.now + ".");
  return out;
}
