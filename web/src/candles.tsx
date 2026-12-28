/** Gráfico de precios con datos reales: velas, línea o área, indicadores, niveles y operaciones. */
import { AreaSeries, CandlestickSeries, ColorType, createChart, createSeriesMarkers, CrosshairMode, HistogramSeries, LineSeries, LineStyle, type AutoscaleInfo, type IChartApi, type ISeriesApi, type SeriesMarker, type SeriesType, type Time, type UTCTimestamp } from "lightweight-charts";
import { useCallback, useEffect, useRef, useState } from "react";
import { adx, atr, bollinger, closes, ema, macd, rsi, sma, stochastic, vwap } from "../../shared/indicators.ts";
import type { Candle, Level, Order, PatternHit, Timeframe } from "../../shared/types.ts";
import { api, onQuote } from "./api.ts";
import { dt, hm, px } from "./format.ts";
import { errText } from "./ui.tsx";

export type ChartKind = "velas" | "linea" | "area";
export const OVERLAYS = [
  ["ema", "EMA 9, 21 y 50"],
  ["sma", "SMA 20 y 200"],
  ["bollinger", "Bollinger"],
  ["vwap", "VWAP del día"],
  ["niveles", "Soportes y resistencias"],
  ["fibonacci", "Fibonacci"],
  ["patrones", "Patrones de velas"],
  ["operaciones", "Operaciones"],
] as const;
export const PANES = [
  ["volumen", "Volumen"],
  ["rsi", "RSI"],
  ["macd", "MACD"],
  ["adx", "ADX"],
  ["estocastico", "Estocástico"],
  ["atr", "ATR"],
] as const;
export type Layer = (typeof OVERLAYS)[number][0] | (typeof PANES)[number][0];
export type ChartData = { candles: Candle[]; at: number; levels: Level[]; fibonacci: { from: number; to: number; levels: { ratio: number; price: number }[] } | null; structure: string | null; patterns: PatternHit[]; atr: number | null };

const C = { bg: "#071631", grid: "#12264a", text: "#aebdd4", brand: "#00e0c4", up: "#3ddf5b", down: "#ff5c6c", amber: "#ffb938", sky: "#62aeff", violet: "#b79bff", gray: "#7f93b2" };
const T = (t: number) => t as UTCTimestamp;

export function Candles({ id, tf, kind = "velas", layers, orders = [], height = 420, onData }: { id: string; tf: Timeframe; kind?: ChartKind; layers: Layer[]; orders?: Order[]; height?: number; onData?(d: ChartData, last: Candle | null): void }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const main = useRef<ISeriesApi<SeriesType> | null>(null);
  const fitted = useRef("");
  const [data, setData] = useState<{ key: string; d: ChartData } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<Candle | null>(null);
  const key = id + "|" + tf;
  const wanted = useRef(key);
  wanted.current = key;

  const load = useCallback(() => {
    api<ChartData>("GET", "/api/mercado/velas?id=" + encodeURIComponent(id) + "&tf=" + tf + "&n=600").then(
      (d) => {
        if (wanted.current !== id + "|" + tf) return;
        setData({ key: id + "|" + tf, d });
        setLast(d.candles.at(-1) ?? null);
        setError(null);
      },
      (e: unknown) => wanted.current === id + "|" + tf && setError(errText(e)),
    );
  }, [id, tf]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (data?.key === key) onData?.(data.d, last);
  }, [data, last]);

  useEffect(() => {
    const c = createChart(box.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: C.bg }, textColor: C.text, fontFamily: "'JetBrains Mono Variable', monospace", fontSize: 11, attributionLogo: false, panes: { separatorColor: C.grid } },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: C.grid },
      timeScale: { borderColor: C.grid, timeVisible: true, secondsVisible: false, rightOffset: 6, tickMarkFormatter: (t: Time, type: number) => (type >= 3 ? hm(t as number) : dt(t as number).split(",")[0]) },
      localization: { timeFormatter: (t: Time) => dt(t as number) },
    });
    chart.current = c;
    return () => {
      chart.current = null;
      main.current = null;
      c.remove();
    };
  }, []);

  const layerKey = layers.join(",");
  const orderKey = orders.map((o) => o.id + o.status).join(",");
  useEffect(() => {
    const c = chart.current;
    if (!c || data?.key !== key) return;
    const { candles: x, levels, fibonacci, patterns } = data.d;
    const range = fitted.current === key ? c.timeScale().getVisibleLogicalRange() : null;
    for (const p of c.panes()) for (const s of p.getSeries()) c.removeSeries(s);
    main.current = null;
    if (!x.length) return;
    const has = (l: Layer) => layers.includes(l);
    const digits = Math.min(8, Math.max(2, ...x.slice(-60).map((k) => (String(k.c).split(".")[1] ?? "").length)));
    const priceFormat = { type: "price" as const, precision: digits, minMove: 10 ** -digits };
    const s =
      kind === "velas"
        ? c.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down, priceFormat })
        : kind === "linea"
          ? c.addSeries(LineSeries, { color: C.brand, lineWidth: 2, priceFormat })
          : c.addSeries(AreaSeries, { lineColor: C.brand, topColor: "rgba(0,224,196,.28)", bottomColor: "rgba(0,224,196,.02)", lineWidth: 2, priceFormat });
    const bar = (k: Candle) => (kind === "velas" ? { time: T(k.t), open: k.o, high: k.h, low: k.l, close: k.c } : { time: T(k.t), value: k.c });
    s.setData(x.map(bar));
    main.current = s as ISeriesApi<SeriesType>;
    const v = closes(x);
    const line = (y: number[], color: string, pane = 0, o: { dashed?: boolean; width?: 1 | 2; range?: [number, number]; title?: string } = {}) => {
      const l = c.addSeries(LineSeries, { color, lineWidth: o.width ?? 1, lineStyle: o.dashed ? LineStyle.Dashed : LineStyle.Solid, priceLineVisible: false, lastValueVisible: pane > 0, crosshairMarkerVisible: false, title: o.title ?? "", ...(o.range ? { autoscaleInfoProvider: (): AutoscaleInfo => ({ priceRange: { minValue: o.range![0], maxValue: o.range![1] } }) } : {}) }, pane);
      l.setData(y.flatMap((p, i) => (Number.isFinite(p) ? [{ time: T(x[i].t), value: p }] : [])));
      return l;
    };
    if (has("ema")) [9, 21, 50].forEach((p, i) => line(ema(v, p), [C.sky, C.amber, C.violet][i]));
    if (has("sma")) [20, 200].forEach((p, i) => line(sma(v, p), [C.gray, "#e8ecf2"][i]));
    if (has("bollinger")) {
      const b = bollinger(v);
      line(b.upper, C.gray);
      line(b.mid, C.gray, 0, { dashed: true });
      line(b.lower, C.gray);
    }
    if (has("vwap")) {
      const w = vwap(x);
      if (w) line(w, C.violet, 0, { width: 2 });
    }
    if (has("niveles")) for (const l of levels) s.createPriceLine({ price: l.price, color: l.kind === "soporte" ? C.up : C.down, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: (l.kind === "soporte" ? "S" : "R") + " x" + l.touches });
    if (has("fibonacci") && fibonacci) for (const l of fibonacci.levels) s.createPriceLine({ price: l.price, color: C.violet, lineWidth: 1, lineStyle: LineStyle.SparseDotted, axisLabelVisible: false, title: (l.ratio * 100).toFixed(1) + " %" });

    const marks: SeriesMarker<Time>[] = [];
    if (has("patrones")) for (const p of patterns) marks.push({ time: T(p.t), position: p.dir === "alza" ? "belowBar" : "aboveBar", color: C.gray, shape: "circle", size: 0.6, text: p.name });
    if (has("operaciones"))
      for (const o of orders) {
        if (o.instrumentId !== id || !o.openedAt) continue;
        const at = (iso: string) => Math.floor(Date.parse(iso) / 1000 / tf) * tf;
        if (at(o.openedAt) < x[0].t) continue;
        marks.push({ time: T(at(o.openedAt)), position: o.direction === "alza" ? "belowBar" : "aboveBar", color: o.direction === "alza" ? C.up : C.down, shape: o.direction === "alza" ? "arrowUp" : "arrowDown", text: o.direction === "alza" ? "Compra" : "Venta" });
        if (o.closedAt && o.pnl !== null) marks.push({ time: T(at(o.closedAt)), position: "inBar", color: o.pnl > 0 ? C.up : o.pnl < 0 ? C.down : C.gray, shape: "square", size: 0.7, text: (o.pnl > 0 ? "+" : "") + o.pnl.toFixed(2) });
      }
    if (marks.length) createSeriesMarkers(s as ISeriesApi<SeriesType>, marks.sort((a, b) => (a.time as number) - (b.time as number)));

    let pane = 1;
    if (has("volumen") && x.some((k) => k.v !== null)) {
      const h = c.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceLineVisible: false, title: "Vol" }, pane++);
      h.setData(x.map((k) => ({ time: T(k.t), value: k.v ?? 0, color: k.c >= k.o ? "rgba(61,223,91,.5)" : "rgba(255,92,108,.5)" })));
    }
    if (has("rsi")) {
      const l = line(rsi(v), C.sky, pane++, { range: [0, 100], title: "RSI" });
      for (const p of [30, 70]) l.createPriceLine({ price: p, color: C.gray, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: "" });
    }
    if (has("macd")) {
      const m = macd(v);
      const h = c.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat }, pane);
      h.setData(m.hist.flatMap((p, i) => (Number.isFinite(p) ? [{ time: T(x[i].t), value: p, color: p >= 0 ? "rgba(61,223,91,.5)" : "rgba(255,92,108,.5)" }] : [])));
      line(m.line, C.sky, pane, { title: "MACD" });
      line(m.signal, C.amber, pane++, { title: "Señal" });
    }
    if (has("adx")) {
      const a = adx(x);
      line(a.adx, C.amber, pane, { title: "ADX", width: 2 });
      line(a.pdi, C.up, pane, { title: "+DI" });
      line(a.mdi, C.down, pane++, { title: "-DI" });
    }
    if (has("estocastico")) {
      const e = stochastic(x);
      line(e.k, C.sky, pane, { title: "%K", range: [0, 100] });
      line(e.d, C.amber, pane++, { title: "%D", range: [0, 100] });
    }
    if (has("atr")) line(atr(x), C.violet, pane++, { title: "ATR" });
    c.panes().forEach((p, i) => p.setStretchFactor(i ? 1 : 4));
    if (range) c.timeScale().setVisibleLogicalRange(range);
    else c.timeScale().setVisibleLogicalRange({ from: Math.max(0, x.length - 140), to: x.length + 6 });
    fitted.current = key;
  }, [data, kind, layerKey, orderKey]);

  useEffect(
    () =>
      onQuote((q) => {
        if (q.id !== id || q.timeframe !== tf) return;
        setLast((old) => {
          if (old && q.candle.t < old.t) return old;
          if (old && q.candle.t > old.t) setTimeout(load, 1500); // cerró una vela: se releen los indicadores
          return q.candle;
        });
        try {
          const k = q.candle;
          main.current?.update(kind === "velas" ? { time: T(k.t), open: k.o, high: k.h, low: k.l, close: k.c } : { time: T(k.t), value: k.c });
        } catch {
          // llegó una vela anterior a la última dibujada: la próxima lectura la corrige
        }
      }),
    [id, tf, kind, load],
  );

  return (
    <div className="chart">
      <div className="chart-box" ref={box} style={{ height }} />
      {error && <p className="chart-note">{error}</p>}
      {!error && data?.key !== key && <p className="chart-note">Cargando velas…</p>}
      {!error && data?.key === key && !data.d.candles.length && <p className="chart-note">La fuente no entregó velas.</p>}
      {last && data?.key === key && (
        <p className="ohlc num">
          A {px(last.o)} · Máx {px(last.h)} · Mín {px(last.l)} · C {px(last.c)}
        </p>
      )}
    </div>
  );
}
