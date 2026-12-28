/** Lectura de un instrumento: indicadores, patrones y condiciones a favor, sin puntuaciones inventadas. */
import { adx, atr, closes, ema, levels, macd, rsi } from "../../shared/indicators.ts";
import { candlePatterns, marketPatterns, structure } from "../../shared/patterns.ts";
import type { Candle, Check, Direction, Instrument, ScanRow } from "../../shared/types.ts";

const f = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "sin dato");
const orNull = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? v : null);

export function bestPayout(i: Instrument): number | null {
  const list = i.modes.filter((m) => m.open && m.executable && m.payout !== null).map((m) => m.payout!);
  return list.length ? Math.max(...list) : null;
}

/** c: velas cerradas; live: la que está en curso, si la hay (solo da el precio). */
export function analyze(i: Instrument, c: Candle[], timeframe: number, live: Candle | null): ScanRow {
  const base: ScanRow = {
    id: i.id, symbol: i.symbol, name: i.name, category: i.category, source: i.source, otc: i.otc, open: i.open, favorite: i.favorite, timeframe,
    price: live?.c ?? c.at(-1)?.c ?? null, changePct: null, changeHours: null, trend: null, adx: null, rsi: null, atrPct: null, momentum: null,
    patterns: [], direction: null, checks: [], met: 0, payout: bestPayout(i), at: new Date().toISOString(), error: null,
  };
  if (c.length < 60) return { ...base, error: "Historial insuficiente (" + c.length + " velas)" };
  const n = c.length - 1;
  const x = closes(c);
  const now = base.price!;
  const e20 = ema(x, 20)[n];
  const e50 = ema(x, 50)[n];
  const a = adx(c);
  const r = rsi(x);
  const vol = atr(c)[n];
  const h = macd(x).hist;
  const back = Math.min(n, Math.round(86400 / timeframe));
  const strength = a.adx[n];
  const dir: Direction = e20 >= e50 ? "alza" : "baja";
  const up = dir === "alza";
  const s = structure(c).now;
  const lv = levels(c);
  const wall = lv.filter((l) => l.kind === (up ? "resistencia" : "soporte")).sort((p, q) => Math.abs(p.price - now) - Math.abs(q.price - now))[0];
  const patterns = [...candlePatterns(c, n), ...marketPatterns(c)];
  const checks: Check[] = [
    { label: "Medias alineadas", ok: up ? now > e20 : now < e20, detail: "Precio frente a la EMA 20, con la EMA 20 " + (up ? "sobre" : "bajo") + " la EMA 50" },
    { label: "Tendencia con fuerza", ok: strength >= 20, detail: "ADX " + f(strength) + ", mínimo 20" },
    { label: "Impulso a favor", ok: up ? h[n] > 0 : h[n] < 0, detail: "Histograma MACD " + (h[n] > 0 ? "positivo" : "negativo") },
    { label: "Estructura a favor", ok: s === (up ? "alcista" : "bajista"), detail: "Giros recientes: " + s },
    { label: "Sin agotamiento", ok: up ? r[n] < 70 : r[n] > 30, detail: "RSI " + f(r[n]) },
    { label: "Espacio libre", ok: !wall || Math.abs(wall.price - now) >= vol, detail: wall ? "Próximo nivel a " + f(Math.abs(wall.price - now) / vol) + " ATR" : "Sin niveles cercanos" },
    { label: "Patrón a favor", ok: patterns.some((p) => p.dir === dir), detail: patterns.map((p) => p.name).join(", ") || "Sin patrón en la última vela" },
  ];
  return {
    ...base,
    changePct: ((now - c[n - back].c) / c[n - back].c) * 100,
    changeHours: Math.round((back * timeframe) / 360) / 10,
    trend: strength < 18 ? "lateral" : up ? "alcista" : "bajista",
    adx: orNull(strength),
    rsi: orNull(r[n]),
    atrPct: orNull((vol / now) * 100),
    // En unidades de ATR: comparable entre instrumentos de precio distinto.
    momentum: orNull((x[n] - x[n - 10]) / vol),
    patterns,
    direction: dir,
    checks,
    met: checks.filter((k) => k.ok).length,
  };
}
