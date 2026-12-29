/**
 * Estrategias. Cada una precalcula sus series una vez y luego responde por la vela i, usando solo datos hasta i.
 * La misma función sirve para operar y para las pruebas históricas: no hay dos versiones que puedan diferir.
 */
import { adx, aggregate, atr, bollinger, channel, closes, ema, levels, macd, rsi, sma } from "./indicators.ts";
import { candlePatterns } from "./patterns.ts";
import type { Candle, Check, Direction, ParamDef, StrategyInput, StrategyKind } from "./types.ts";

export type Hit = { direction: Direction; checks: Check[]; confirmations: number };
type Evaluator = (i: number) => Hit | null;
type Def = { name: string; about: string; params: ParamDef[]; prepare(c: Candle[], p: Record<string, number>): Evaluator; warmup(p: Record<string, number>): number };

const num = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "sin dato");
const price = (v: number) => (Number.isFinite(v) ? v.toPrecision(6) : "sin dato");
const P = (key: string, label: string, def: number, min: number, max: number, step: number, grid: number[]): ParamDef => ({ key, label, def, min, max, step, grid });

/** La primera condición es obligatoria; las demás son confirmaciones que se cuentan. */
const hit = (direction: Direction, main: Check, extra: Check[]): Hit => ({ direction, checks: [main, ...extra], confirmations: extra.filter((e) => e.ok).length });
const withCandle = (c: Candle, d: Direction): Check => ({ label: "Vela a favor", ok: d === "alza" ? c.c > c.o : c.c < c.o, detail: "Cierre " + price(c.c) + ", apertura " + price(c.o) });
const side = (label: string, value: number, ref: number, d: Direction): Check => ({ label, ok: d === "alza" ? value > ref : value < ref, detail: price(value) + " frente a " + price(ref) });
const strong = (v: number, min: number): Check => ({ label: "Tendencia con fuerza", ok: v >= min, detail: "ADX " + num(v, 1) + ", mínimo " + min });

export const STRATEGIES: Record<StrategyKind, Def> = {
  medias: {
    name: "Cruce de medias",
    about: "Entra cuando la EMA rápida cruza la lenta.",
    params: [P("rapida", "EMA rápida", 9, 2, 100, 1, [5, 9, 12]), P("lenta", "EMA lenta", 21, 5, 300, 1, [21, 34, 50]), P("adx", "ADX mínimo", 20, 0, 60, 1, [15, 20, 25])],
    warmup: (p) => Math.max(p.lenta, 30) + 5,
    prepare(c, p) {
      const x = closes(c);
      const f = ema(x, p.rapida);
      const s = ema(x, p.lenta);
      const a = adx(c).adx;
      return (i) => {
        const now = f[i] - s[i];
        const prev = f[i - 1] - s[i - 1];
        if (!(now * prev < 0) && !(prev === 0 && now !== 0)) return null;
        const d: Direction = now > 0 ? "alza" : "baja";
        return hit(d, { label: "Cruce de medias", ok: true, detail: "EMA " + p.rapida + " cruzó la EMA " + p.lenta }, [strong(a[i], p.adx), side("Precio del lado del cruce", x[i], s[i], d), withCandle(c[i], d)]);
      };
    },
  },
  rsi: {
    name: "RSI",
    about: "Entra cuando el RSI sale de sobreventa o sobrecompra.",
    params: [P("periodo", "Periodo", 14, 2, 50, 1, [7, 14, 21]), P("bajo", "Sobreventa", 30, 5, 45, 1, [20, 25, 30]), P("alto", "Sobrecompra", 70, 55, 95, 1, [70, 75, 80])],
    warmup: (p) => p.periodo + 35,
    prepare(c, p) {
      const x = closes(c);
      const r = rsi(x, p.periodo);
      const a = adx(c).adx;
      const mid = sma(x, 20);
      return (i) => {
        const d: Direction | null = r[i - 1] < p.bajo && r[i] >= p.bajo ? "alza" : r[i - 1] > p.alto && r[i] <= p.alto ? "baja" : null;
        if (!d) return null;
        return hit(d, { label: "RSI sale del extremo", ok: true, detail: "RSI de " + num(r[i - 1], 1) + " a " + num(r[i], 1) }, [
          { label: "Sin tendencia fuerte en contra", ok: a[i] < 30, detail: "ADX " + num(a[i], 1) + ", máximo 30" },
          { label: "Espacio hasta la media", ok: d === "alza" ? x[i] < mid[i] : x[i] > mid[i], detail: "Media de 20 en " + price(mid[i]) },
          withCandle(c[i], d),
        ]);
      };
    },
  },
  macd: {
    name: "MACD",
    about: "Entra cuando el histograma cambia de signo.",
    params: [P("rapida", "Rápida", 12, 3, 50, 1, [8, 12]), P("lenta", "Lenta", 26, 6, 100, 1, [21, 26]), P("senal", "Señal", 9, 2, 50, 1, [5, 9]), P("filtro", "EMA de tendencia", 100, 20, 300, 5, [50, 100, 200])],
    warmup: (p) => Math.max(p.lenta + p.senal, p.filtro) + 5,
    prepare(c, p) {
      const x = closes(c);
      const m = macd(x, p.rapida, p.lenta, p.senal);
      const t = ema(x, p.filtro);
      return (i) => {
        if (!(m.hist[i] * m.hist[i - 1] < 0)) return null;
        const d: Direction = m.hist[i] > 0 ? "alza" : "baja";
        return hit(d, { label: "Cambio de signo del MACD", ok: true, detail: "Histograma de " + price(m.hist[i - 1]) + " a " + price(m.hist[i]) }, [
          side("A favor de la tendencia", x[i], t[i], d),
          { label: "Cruce con recorrido", ok: d === "alza" ? m.line[i] < 0 : m.line[i] > 0, detail: "Línea MACD en " + price(m.line[i]) },
          withCandle(c[i], d),
        ]);
      };
    },
  },
  bollinger: {
    name: "Bandas de Bollinger",
    about: "Entra cuando el precio cierra fuera de la banda y regresa.",
    params: [P("periodo", "Periodo", 20, 5, 100, 1, [14, 20, 30]), P("desv", "Desviaciones", 2, 1, 4, 0.1, [1.8, 2, 2.5]), P("rsi", "RSI extremo", 35, 10, 50, 1, [30, 35, 40])],
    warmup: (p) => Math.max(p.periodo, 30) + 5,
    prepare(c, p) {
      const x = closes(c);
      const b = bollinger(x, p.periodo, p.desv);
      const r = rsi(x);
      const a = adx(c).adx;
      return (i) => {
        const d: Direction | null = x[i - 1] < b.lower[i - 1] && x[i] >= b.lower[i] ? "alza" : x[i - 1] > b.upper[i - 1] && x[i] <= b.upper[i] ? "baja" : null;
        if (!d) return null;
        return hit(d, { label: "Regreso a las bandas", ok: true, detail: "Banda en " + price(d === "alza" ? b.lower[i] : b.upper[i]) }, [
          { label: "RSI en extremo", ok: d === "alza" ? r[i - 1] <= p.rsi : r[i - 1] >= 100 - p.rsi, detail: "RSI previo " + num(r[i - 1], 1) },
          { label: "Mercado en rango", ok: a[i] < 25, detail: "ADX " + num(a[i], 1) + ", máximo 25" },
          withCandle(c[i], d),
        ]);
      };
    },
  },
  reversion: {
    name: "Regreso a la media",
    about: "Entra en contra cuando el precio cierra muy lejos de su media.",
    params: [P("periodo", "Periodo", 20, 8, 100, 1, [12, 20, 30, 48]), P("desv", "Desviaciones", 2.5, 1.5, 4, 0.1, [2, 2.5, 3])],
    warmup: (p) => Math.max(p.periodo, 30) + 5,
    prepare(c, p) {
      const x = closes(c);
      const b = bollinger(x, p.periodo, p.desv);
      const a = adx(c).adx;
      const range = atr(c);
      return (i) => {
        const d: Direction | null = x[i] < b.lower[i] ? "alza" : x[i] > b.upper[i] ? "baja" : null;
        if (!d) return null;
        const wick = d === "alza" ? Math.min(c[i].o, c[i].c) - c[i].l : c[i].h - Math.max(c[i].o, c[i].c);
        return hit(d, { label: "Cierre lejos de la media", ok: true, detail: "Cierre " + price(x[i]) + ", límite " + price(d === "alza" ? b.lower[i] : b.upper[i]) }, [
          { label: "Sin tendencia fuerte", ok: a[i] < 30, detail: "ADX " + num(a[i], 1) + ", máximo 30" },
          { label: "Movimiento brusco", ok: c[i].h - c[i].l >= range[i - 1] * 1.5, detail: "Rango " + price(c[i].h - c[i].l) + ", ATR " + price(range[i - 1]) },
          { label: "Rechazo en el extremo", ok: wick >= (c[i].h - c[i].l) * 0.25, detail: "Mecha " + price(wick) },
        ]);
      };
    },
  },
  accion_precio: {
    name: "Acción del precio",
    about: "Entra con martillo, pin bar o envolvente cerca de un soporte o resistencia.",
    params: [P("cerca", "Distancia al nivel (ATR)", 0.6, 0.1, 3, 0.1, [0.4, 0.6, 1]), P("ventana", "Velas para niveles", 120, 60, 200, 10, [80, 120])],
    warmup: (p) => p.ventana + 5,
    prepare(c, p) {
      const a = atr(c);
      const t = ema(closes(c), 50);
      return (i) => {
        const found = candlePatterns(c, i).filter((h) => h.dir);
        if (!found.length || new Set(found.map((h) => h.dir)).size > 1) return null;
        const d = found[0].dir!;
        // Niveles con datos previos a la vela: la señal no puede crear su propio soporte.
        const near = levels(c.slice(Math.max(0, i - p.ventana), i)).find((l) => Math.abs((d === "alza" ? c[i].l : c[i].h) - l.price) <= a[i] * p.cerca);
        if (!near) return null;
        return hit(d, { label: found.map((h) => h.name).join(" y ") + " en un nivel", ok: true, detail: "Nivel " + price(near.price) + " con " + near.touches + " toques" }, [
          { label: "Nivel probado", ok: near.touches >= 3, detail: near.touches + " toques, mínimo 3" },
          side("A favor de la EMA 50", c[i].c, t[i], d),
          { label: "Vela con recorrido", ok: c[i].h - c[i].l >= a[i] * 0.8, detail: "Rango " + price(c[i].h - c[i].l) + ", ATR " + price(a[i]) },
        ]);
      };
    },
  },
  rupturas: {
    name: "Rupturas",
    about: "Entra cuando el cierre supera el máximo o mínimo reciente.",
    params: [P("ventana", "Velas del rango", 20, 5, 100, 1, [15, 20, 40]), P("fuerza", "Rango mínimo (ATR)", 1, 0.2, 4, 0.1, [0.8, 1, 1.5])],
    warmup: (p) => Math.max(p.ventana, 30) + 5,
    prepare(c, p) {
      const a = atr(c);
      const x = adx(c).adx;
      return (i) => {
        let hi = -Infinity;
        let lo = Infinity;
        let vol = 0;
        for (let j = i - p.ventana; j < i; j++) {
          hi = Math.max(hi, c[j].h);
          lo = Math.min(lo, c[j].l);
          vol += c[j].v ?? 0;
        }
        const d: Direction | null = c[i].c > hi && c[i - 1].c <= hi ? "alza" : c[i].c < lo && c[i - 1].c >= lo ? "baja" : null;
        if (!d) return null;
        const extra: Check[] = [{ label: "Vela con fuerza", ok: c[i].h - c[i].l >= a[i - 1] * p.fuerza, detail: "Rango " + price(c[i].h - c[i].l) + ", ATR " + price(a[i - 1]) }, { label: "Tendencia creciente", ok: x[i] > x[i - 1], detail: "ADX de " + num(x[i - 1], 1) + " a " + num(x[i], 1) }];
        if (vol > 0 && c[i].v !== null) extra.push({ label: "Volumen sobre el promedio", ok: c[i].v! > vol / p.ventana, detail: num(c[i].v!, 0) + " frente a " + num(vol / p.ventana, 0) });
        else extra.push(withCandle(c[i], d));
        return hit(d, { label: "Ruptura del rango", ok: true, detail: "Cierre " + price(c[i].c) + ", límite " + price(d === "alza" ? hi : lo) }, extra);
      };
    },
  },
  tendencia: {
    name: "Seguimiento de tendencia",
    about: "Entra en el rebote sobre la EMA rápida cuando hay tendencia.",
    params: [P("rapida", "EMA rápida", 20, 5, 100, 1, [10, 20]), P("lenta", "EMA lenta", 50, 10, 300, 1, [50, 100]), P("adx", "ADX mínimo", 22, 0, 60, 1, [18, 22, 28])],
    warmup: (p) => Math.max(p.lenta, 30) + 5,
    prepare(c, p) {
      const x = closes(c);
      const f = ema(x, p.rapida);
      const s = ema(x, p.lenta);
      const a = adx(c);
      const r = rsi(x);
      return (i) => {
        if (!(a.adx[i] >= p.adx)) return null;
        const d: Direction = f[i] > s[i] ? "alza" : "baja";
        const touch = d === "alza" ? c[i].l <= f[i] && c[i].c > f[i] && c[i].c > c[i].o : c[i].h >= f[i] && c[i].c < f[i] && c[i].c < c[i].o;
        if (!touch) return null;
        return hit(d, { label: "Rebote en la EMA " + p.rapida, ok: true, detail: "ADX " + num(a.adx[i], 1) + ", EMA en " + price(f[i]) }, [
          { label: "Medias en orden y separándose", ok: Math.abs(f[i] - s[i]) > Math.abs(f[i - 3] - s[i - 3]), detail: "Separación " + price(Math.abs(f[i] - s[i])) },
          { label: "Dirección confirmada", ok: d === "alza" ? a.pdi[i] > a.mdi[i] : a.mdi[i] > a.pdi[i], detail: "DI+ " + num(a.pdi[i], 1) + ", DI− " + num(a.mdi[i], 1) },
          { label: "RSI sin agotamiento", ok: d === "alza" ? r[i] < 70 : r[i] > 30, detail: "RSI " + num(r[i], 1) },
        ]);
      };
    },
  },
  multitemporal: {
    name: "Multitemporal",
    about: "Entra cuando la temporalidad mayor marca tendencia y la menor da la entrada.",
    params: [P("factor", "Veces la temporalidad", 4, 2, 24, 1, [3, 4, 6]), P("mayor", "EMA mayor", 20, 5, 100, 1, [10, 20]), P("rsi", "RSI de entrada", 45, 20, 60, 1, [40, 45, 50])],
    warmup: (p) => (p.mayor + 5) * p.factor,
    prepare(c, p) {
      const x = closes(c);
      const size = c.length > 1 ? c.slice(1).reduce((m, k, i) => Math.min(m, k.t - c[i].t), Infinity) : 60;
      const big = aggregate(c, size * p.factor);
      const slow = ema(closes(big), p.mayor);
      const r = rsi(x);
      const f = ema(x, 9);
      const a = adx(c).adx;
      let k = -1;
      const at = c.map((k0) => {
        // Última vela mayor ya cerrada al terminar esta: nunca mira la que está en curso.
        while (k + 1 < big.length && big[k + 1].t + size * p.factor <= k0.t + size) k++;
        return k;
      });
      return (i) => {
        const b = at[i];
        if (b < 2 || !Number.isFinite(slow[b - 1])) return null;
        const d: Direction | null = big[b].c > slow[b] && slow[b] > slow[b - 1] ? "alza" : big[b].c < slow[b] && slow[b] < slow[b - 1] ? "baja" : null;
        if (!d) return null;
        const entry = d === "alza" ? r[i - 1] < p.rsi && r[i] >= p.rsi : r[i - 1] > 100 - p.rsi && r[i] <= 100 - p.rsi;
        if (!entry) return null;
        return hit(d, { label: "Entrada a favor de la temporalidad mayor", ok: true, detail: "RSI de " + num(r[i - 1], 1) + " a " + num(r[i], 1) + "; EMA mayor en " + price(slow[b]) }, [side("Precio sobre la EMA 9", x[i], f[i], d), withCandle(c[i], d), strong(a[i], 18)]);
      };
    },
  },
  agotamiento: {
    name: "Retroceso agotado",
    about: "Con una tendencia grande, espera a que el precio se salga del canal en contra y entra a favor de la tendencia.",
    params: [P("periodo", "Velas del canal", 100, 20, 200, 1, [60, 80, 100, 120]), P("desviaciones", "Salida del canal", 3, 1, 5, 0.1, [2.8, 3, 3.3]), P("tendencia", "EMA de tendencia", 240, 50, 300, 1, [200, 240, 280])],
    warmup: (p) => Math.max(p.periodo, p.tendencia * 2),
    prepare(c, p) {
      const x = closes(c);
      const ch = channel(x, p.periodo);
      const slow = ema(x, p.tendencia);
      const r = rsi(x);
      return (i) => {
        const z = ch.dev[i] > 0 ? (x[i] - ch.line[i]) / ch.dev[i] : 0;
        if (!(Math.abs(z) > p.desviaciones)) return null;
        const d: Direction = z < 0 ? "alza" : "baja";
        if (d === "alza" ? x[i] <= slow[i] : x[i] >= slow[i]) return null;
        const up = d === "alza";
        const wick = up ? Math.min(c[i].o, c[i].c) - c[i].l : c[i].h - Math.max(c[i].o, c[i].c);
        return hit(d, { label: "Salió del canal contra la tendencia", ok: true, detail: num(Math.abs(z), 1) + " desviaciones, mínimo " + p.desviaciones + "; tendencia de fondo " + (up ? "al alza" : "a la baja") }, [
          { label: "RSI en extremo", ok: up ? r[i] < 30 : r[i] > 70, detail: "RSI " + num(r[i], 1) },
          { label: "Canal a favor", ok: up ? ch.slope[i] > 0 : ch.slope[i] < 0, detail: "Canal de " + p.periodo + " velas " + (ch.slope[i] > 0 ? "sube" : "baja") },
          { label: "Mecha de rechazo", ok: wick >= (c[i].h - c[i].l) * 0.3, detail: "La vela ya devolvió parte del movimiento" },
        ]);
      };
    },
  },
};

export const KINDS = Object.keys(STRATEGIES) as StrategyKind[];
export const defaults = (kind: StrategyKind) => Object.fromEntries(STRATEGIES[kind].params.map((p) => [p.key, p.def]));

/** Completa y acota los parámetros; devuelve el problema si no tienen sentido. */
export function checkParams(kind: StrategyKind, raw: Record<string, number>): { params: Record<string, number>; problem: string | null } {
  const params: Record<string, number> = {};
  for (const d of STRATEGIES[kind].params) {
    const v = raw[d.key] ?? d.def;
    if (!Number.isFinite(v) || v < d.min || v > d.max) return { params, problem: d.label + " debe estar entre " + d.min + " y " + d.max + "." };
    if (Number.isInteger(d.step) && !Number.isInteger(v)) return { params, problem: d.label + " debe ser un número entero." };
    params[d.key] = v;
  }
  if (params.rapida !== undefined && params.lenta !== undefined && params.rapida >= params.lenta) return { params, problem: "La media rápida debe ser menor que la lenta." };
  return { params, problem: null };
}

export type Rules = Pick<StrategyInput, "kind" | "params" | "direction" | "minConfirm">;
/** Prepara la estrategia sobre velas cerradas. La función devuelta no mira más allá de i. */
export function prepare(s: Rules, c: Candle[]): Evaluator {
  const def = STRATEGIES[s.kind];
  const from = def.warmup(s.params);
  const run = def.prepare(c, s.params);
  return (i) => {
    if (i < from || i >= c.length) return null;
    const h = run(i);
    if (!h || h.confirmations < s.minConfirm || (s.direction !== "ambas" && h.direction !== s.direction)) return null;
    return h;
  };
}
export const candlesNeeded = (s: Rules) => Math.min(1000, Math.ceil(STRATEGIES[s.kind].warmup(s.params) * 1.5) + 80);
