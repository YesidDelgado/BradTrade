/** Indicadores técnicos. Funciones puras: cada resultado tiene el largo de la entrada y NaN donde aún no hay datos. */
import type { Candle, Level } from "./types.ts";

const blank = (n: number): number[] => new Array<number>(n).fill(NaN);
export const closes = (c: Candle[]) => c.map((x) => x.c);

export function sma(x: number[], n: number): number[] {
  const out = blank(x.length);
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < x.length; i++) {
    if (Number.isNaN(x[i])) {
      sum = 0;
      valid = 0;
      continue;
    }
    sum += x[i];
    valid++;
    if (valid > n) {
      sum -= x[i - n];
      valid = n;
    }
    if (valid === n) out[i] = sum / n;
  }
  return out;
}

/** Media exponencial, sembrada con la media simple de los primeros n valores. */
export function ema(x: number[], n: number): number[] {
  const out = blank(x.length);
  const k = 2 / (n + 1);
  let start = 0;
  while (start < x.length && Number.isNaN(x[start])) start++;
  if (x.length - start < n) return out;
  let v = 0;
  for (let i = start; i < start + n; i++) v += x[i];
  v /= n;
  out[start + n - 1] = v;
  for (let i = start + n; i < x.length; i++) out[i] = v = x[i] * k + v * (1 - k);
  return out;
}

/** Suavizado de Wilder (el que usan RSI, ATR y ADX). */
function wilder(x: number[], n: number, start: number): number[] {
  const out = blank(x.length);
  if (x.length < start + n) return out;
  let v = 0;
  for (let i = start; i < start + n; i++) v += x[i];
  v /= n;
  out[start + n - 1] = v;
  for (let i = start + n; i < x.length; i++) out[i] = v = (v * (n - 1) + x[i]) / n;
  return out;
}

export function rsi(x: number[], n = 14): number[] {
  const up = blank(x.length);
  const down = blank(x.length);
  for (let i = 1; i < x.length; i++) {
    const d = x[i] - x[i - 1];
    up[i] = Math.max(d, 0);
    down[i] = Math.max(-d, 0);
  }
  const u = wilder(up, n, 1);
  const d = wilder(down, n, 1);
  return u.map((v, i) => (Number.isNaN(v) ? NaN : d[i] === 0 ? (v === 0 ? 50 : 100) : 100 - 100 / (1 + v / d[i])));
}

export function macd(x: number[], fast = 12, slow = 26, signal = 9) {
  const f = ema(x, fast);
  const s = ema(x, slow);
  const line = f.map((v, i) => v - s[i]);
  const sig = ema(line, signal);
  return { line, signal: sig, hist: line.map((v, i) => v - sig[i]) };
}

export function bollinger(x: number[], n = 20, mult = 2) {
  const mid = sma(x, n);
  const upper = blank(x.length);
  const lower = blank(x.length);
  for (let i = n - 1; i < x.length; i++) {
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (x[j] - mid[i]) ** 2;
    const dev = Math.sqrt(s / n) * mult;
    upper[i] = mid[i] + dev;
    lower[i] = mid[i] - dev;
  }
  return { mid, upper, lower };
}

/** Canal de tendencia: la recta que mejor sigue los últimos n cierres y cuánto se apartan de ella. */
export function channel(x: number[], n = 100) {
  const line = blank(x.length);
  const dev = blank(x.length);
  const slope = blank(x.length);
  // Sumas que avanzan una vela a la vez. Se restan al primer precio para no perder decimales.
  const base = x[0] ?? 0;
  const mid = (n - 1) / 2;
  const sxx = (n * (n * n - 1)) / 12;
  let sum = 0;
  let sq = 0;
  let mix = 0; // cada precio por su lugar dentro de la ventana
  for (let i = 0; i < x.length; i++) {
    const y = x[i] - base;
    if (i >= n) {
      const old = x[i - n] - base;
      mix += old - sum;
      sum -= old;
      sq -= old * old;
      mix += y * (n - 1);
    } else mix += y * i;
    sum += y;
    sq += y * y;
    if (i < n - 1) continue;
    const mean = sum / n;
    const sxy = mix - mid * sum;
    slope[i] = sxy / sxx;
    line[i] = base + mean + slope[i] * mid;
    dev[i] = Math.sqrt(Math.max(0, sq - n * mean * mean - (sxy * sxy) / sxx) / n);
  }
  return { line, dev, slope };
}

const trueRange = (c: Candle[]) => c.map((x, i) => (i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - c[i - 1].c), Math.abs(x.l - c[i - 1].c))));
export const atr = (c: Candle[], n = 14) => wilder(trueRange(c), n, 0);

export function adx(c: Candle[], n = 14) {
  const plus = blank(c.length);
  const minus = blank(c.length);
  for (let i = 1; i < c.length; i++) {
    const up = c[i].h - c[i - 1].h;
    const down = c[i - 1].l - c[i].l;
    plus[i] = up > down && up > 0 ? up : 0;
    minus[i] = down > up && down > 0 ? down : 0;
  }
  const tr = wilder(trueRange(c), n, 1);
  const p = wilder(plus, n, 1);
  const m = wilder(minus, n, 1);
  const pdi = p.map((v, i) => (tr[i] > 0 ? (100 * v) / tr[i] : Number.isNaN(v) ? NaN : 0));
  const mdi = m.map((v, i) => (tr[i] > 0 ? (100 * v) / tr[i] : Number.isNaN(v) ? NaN : 0));
  const dx = pdi.map((v, i) => (Number.isNaN(v) ? NaN : v + mdi[i] === 0 ? 0 : (100 * Math.abs(v - mdi[i])) / (v + mdi[i])));
  return { adx: wilder(dx, n, n), pdi, mdi };
}

export function stochastic(c: Candle[], n = 14, smooth = 3, d = 3) {
  const raw = blank(c.length);
  for (let i = n - 1; i < c.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - n + 1; j <= i; j++) {
      hi = Math.max(hi, c[j].h);
      lo = Math.min(lo, c[j].l);
    }
    raw[i] = hi === lo ? 50 : (100 * (c[i].c - lo)) / (hi - lo);
  }
  const k = sma(raw, smooth);
  return { k, d: sma(k, d) };
}

/** VWAP que reinicia cada día UTC. Null si la fuente no entrega volumen: sin volumen no se puede calcular. */
export function vwap(c: Candle[]): number[] | null {
  if (!c.length || c.some((x) => x.v === null) || c.every((x) => x.v === 0)) return null;
  let day = -1;
  let pv = 0;
  let vol = 0;
  return c.map((x) => {
    const d = Math.floor(x.t / 86400);
    if (d !== day) {
      day = d;
      pv = vol = 0;
    }
    pv += ((x.h + x.l + x.c) / 3) * x.v!;
    vol += x.v!;
    return vol ? pv / vol : NaN;
  });
}

export type Pivot = { i: number; price: number; kind: "alto" | "bajo" };
/** Giros confirmados: máximos y mínimos mayores que los de k velas a cada lado. */
export function pivots(c: Candle[], k = 3): Pivot[] {
  const out: Pivot[] = [];
  for (let i = k; i < c.length - k; i++) {
    let hi = true;
    let lo = true;
    for (let j = i - k; j <= i + k && (hi || lo); j++) {
      if (j === i) continue;
      if (c[j].h > c[i].h || (j < i && c[j].h === c[i].h)) hi = false;
      if (c[j].l < c[i].l || (j < i && c[j].l === c[i].l)) lo = false;
    }
    if (hi) out.push({ i, price: c[i].h, kind: "alto" });
    if (lo) out.push({ i, price: c[i].l, kind: "bajo" });
  }
  return out;
}

/** Agrupa giros cercanos (medio ATR) en niveles. Se clasifican según dónde está el precio ahora. */
export function levels(c: Candle[], max = 6): Level[] {
  if (c.length < 30) return [];
  const a = atr(c).at(-1)!;
  if (!(a > 0)) return [];
  const groups: { sum: number; n: number }[] = [];
  for (const p of pivots(c).sort((x, y) => x.price - y.price)) {
    const g = groups.at(-1);
    if (g && p.price - g.sum / g.n <= a / 2) {
      g.sum += p.price;
      g.n++;
    } else groups.push({ sum: p.price, n: 1 });
  }
  const last = c.at(-1)!.c;
  return groups
    .filter((g) => g.n >= 2)
    .map((g): Level => ({ price: g.sum / g.n, touches: g.n, kind: g.sum / g.n <= last ? "soporte" : "resistencia" }))
    .sort((x, y) => Math.abs(x.price - last) - Math.abs(y.price - last))
    .slice(0, max);
}

/** Retrocesos de Fibonacci del último impulso (entre los dos extremos de la ventana). */
export function fibonacci(c: Candle[], window = 100): { from: number; to: number; levels: { ratio: number; price: number }[] } | null {
  const w = c.slice(-window);
  if (w.length < 10) return null;
  let hi = 0;
  let lo = 0;
  w.forEach((x, i) => {
    if (x.h > w[hi].h) hi = i;
    if (x.l < w[lo].l) lo = i;
  });
  if (hi === lo) return null;
  const up = lo < hi;
  const from = up ? w[lo].l : w[hi].h;
  const to = up ? w[hi].h : w[lo].l;
  return { from, to, levels: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map((ratio) => ({ ratio, price: to - (to - from) * ratio })) };
}

/** Une velas en una temporalidad mayor. La última puede estar incompleta. */
export function aggregate(c: Candle[], size: number): Candle[] {
  const out: Candle[] = [];
  for (const x of c) {
    const t = Math.floor(x.t / size) * size;
    const g = out.at(-1);
    if (g && g.t === t) {
      g.h = Math.max(g.h, x.h);
      g.l = Math.min(g.l, x.l);
      g.c = x.c;
      g.v = g.v === null || x.v === null ? null : g.v + x.v;
    } else out.push({ ...x, t });
  }
  return out;
}
