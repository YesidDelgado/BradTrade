/**
 * Datos públicos de mercado (criptomonedas al contado de Binance). Reales y sin cuenta, pero solo de consulta: sirven para
 * analizar y probar estrategias antes de conectar IQ Option. Aquí no se puede enviar ninguna orden.
 */
import type { Candle } from "../../shared/types.ts";
import type { Endpoints } from "../config.ts";
import type { CandleBatch, FeedInstrument, MarketFeed, Quote } from "./types.ts";

const INTERVAL: Record<number, string> = { 60: "1m", 300: "5m", 900: "15m", 1800: "30m", 3600: "1h", 14400: "4h", 86400: "1d" };
const SECONDS = Object.fromEntries(Object.entries(INTERVAL).map(([s, k]) => [k, Number(s)]));
const STABLE = /^(USDC|FDUSD|TUSD|USDP|DAI|EUR|BUSD|USD1|USDE|AEUR|XUSD|BFUSD|EURI|RLUSD)USDT$/;
const MAX = 40;

export function createPublicFeed(endpoints: Endpoints, enabled: () => boolean): MarketFeed {
  const fns: ((q: Quote) => void)[] = [];
  const watched = new Map<string, number>();
  let ws: WebSocket | null = null;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let seq = 0;

  async function get<T>(route: string): Promise<T> {
    const res = await fetch(endpoints.publicRest + route, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!res) throw new Error("No se pudo llegar a los datos públicos.");
    if (!res.ok) throw new Error("Los datos públicos respondieron con un error (" + res.status + ").");
    return (await res.json()) as T;
  }
  const symbolOf = (id: string) => {
    const m = /^pub:([A-Z0-9]{5,20})$/.exec(id);
    if (!m) throw new Error("Ese instrumento no es de datos públicos.");
    return m[1];
  };
  const stream = (id: string, tf: number) => symbolOf(id).toLowerCase() + "@kline_" + INTERVAL[tf];
  const tell = (method: "SUBSCRIBE" | "UNSUBSCRIBE", params: string[]) => {
    if (ws?.readyState === WebSocket.OPEN && params.length) ws.send(JSON.stringify({ method, params, id: ++seq }));
  };
  function open() {
    if (closed || ws || !watched.size) return;
    const mine = (ws = new WebSocket(endpoints.publicSocket + "/ws"));
    mine.addEventListener("open", () => tell("SUBSCRIBE", [...watched.keys()]));
    mine.addEventListener("message", (e: MessageEvent) => {
      const m = JSON.parse(String(e.data)) as { e?: string; E: number; s: string; k: { t: number; i: string; o: string; h: string; l: string; c: string; v: string } };
      if (m.e !== "kline") return;
      const candle: Candle = { t: m.k.t / 1000, o: +m.k.o, h: +m.k.h, l: +m.k.l, c: +m.k.c, v: +m.k.v };
      for (const f of fns) f({ id: "pub:" + m.s, timeframe: SECONDS[m.k.i], candle, at: m.E });
    });
    mine.addEventListener("error", () => undefined);
    mine.addEventListener("close", () => {
      if (ws === mine) ws = null;
      clearTimeout(timer);
      if (!closed && watched.size) timer = setTimeout(open, 5_000);
    });
  }

  return {
    ready: enabled,
    async instruments(): Promise<FeedInstrument[]> {
      const list = await get<{ symbol: string; quoteVolume: string; count: number }[]>("/api/v3/ticker/24hr?type=MINI").catch(() => get<{ symbol: string; quoteVolume: string; count: number }[]>("/api/v3/ticker/24hr"));
      return list
        .filter((x) => /^[A-Z0-9]+USDT$/.test(x.symbol) && !STABLE.test(x.symbol) && Number(x.quoteVolume) > 0)
        .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
        .slice(0, MAX)
        .map((x) => ({
          id: "pub:" + x.symbol, source: "publico", symbol: x.symbol, name: x.symbol.replace(/USDT$/, "/USDT"), category: "cripto", otc: false, open: true, nextOpen: null, nextClose: null,
          modes: [{ kind: "consulta", open: true, payout: null, executable: false, minAmount: null, maxAmount: null, schedule: [] }],
        }));
    },
    async candles(id, timeframe, count, to): Promise<CandleBatch> {
      const rows = await get<[number, string, string, string, string, string][]>("/api/v3/klines?symbol=" + symbolOf(id) + "&interval=" + INTERVAL[timeframe] + "&limit=" + Math.min(1000, count) + (to ? "&endTime=" + (Math.floor(to) * 1000 - 1) : ""));
      return { candles: rows.map((r) => ({ t: r[0] / 1000, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] })), at: Date.now() };
    },
    watch(id, tf) {
      const s = stream(id, tf);
      const n = watched.get(s) ?? 0;
      watched.set(s, n + 1);
      if (!n) tell("SUBSCRIBE", [s]);
      open();
    },
    unwatch(id, tf) {
      const s = stream(id, tf);
      const n = (watched.get(s) ?? 0) - 1;
      if (n > 0) return void watched.set(s, n);
      if (watched.delete(s)) tell("UNSUBSCRIBE", [s]);
      if (!watched.size) ws?.close();
    },
    onQuote: (f) => void fns.push(f),
    async close() {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    },
  };
}
