/** Traduce los mensajes de IQ Option a los tipos de BradTrade. Lo que falta queda en null; lo que no cuadra se descarta. */
import type { Candle, Category, Direction, Mode, OptionKind } from "../../../shared/types.ts";
import type { FeedInstrument, OrderClosed } from "../types.ts";
import { isObj, type Json } from "./socket.ts";

const n = (v: unknown): number | null => {
  const x = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof x === "number" && Number.isFinite(x) ? x : null;
};
const seconds = (v: number) => (v > 1e17 ? v / 1e9 : v > 1e14 ? v / 1e6 : v > 1e11 ? v / 1e3 : v);

const MONEY = "USD EUR GBP JPY AUD NZD CAD CHF NOK SEK DKK SGD HKD MXN ZAR TRY BRL PLN CZK HUF THB INR COP CLP PEN CNH ILS".split(" ");
const METAL = /^(XAU|XAG|XPT|XPD|USOUSD|UKOUSD|XNGUSD|NATGAS|WTI|BRENT|GOLD|SILVER|COPPER|XCU)/;
const INDEX = /^(US30|US500|US100|US2000|SP500|SPX|NDX|USNDAQ|NASDAQ|DJI|GER|DAX|UK100|FTSE|FR40|FRA|CAC|JP|JAP|NIKKEI|AUS200|HK|EU50|STOXX|SPA?35|IBEX|SP35|RUS)/;
const CRYPTO = /^(BTC|ETH|LTC|XRP|BCH|EOS|TRX|ADA|DASH|ZEC|XLM|SOL|DOGE|DOT|LINK|MATIC|AVAX|ATOM|UNI|SHIB|PEPE|TON|BNB|NEAR|ARB|FET|SEI|SUI|HBAR|INJ|IMX|ONDO|RENDER|TAO|WLD|TIA|STX|SAND|MANA|GRT|JUP|RONIN|ORDI|PYTH|DYDX|FLOKI|BONK|WIF|TRUMP|MELANIA)/;
export function categorize(symbol: string, hint = ""): Category {
  const s = symbol.toUpperCase().replace(/-(OTC|OP|L).*$/, "").replace(/[/_]/g, "");
  if (METAL.test(s)) return "materias";
  if (s.length === 6 && MONEY.includes(s.slice(0, 3)) && MONEY.includes(s.slice(3))) return "forex";
  if (/crypto/i.test(hint) || CRYPTO.test(s)) return "cripto";
  if (/ind(ex|ices)/i.test(hint) || INDEX.test(s)) return "indices";
  if (/commodit/i.test(hint)) return "materias";
  if (/etf/i.test(hint)) return "etf";
  if (/forex|currenc/i.test(hint)) return "forex";
  if (/stock|equit|cfd/i.test(hint)) return "acciones";
  return "otros";
}

const cleanName = (raw: string) => raw.replace(/^front\./, "");
export const symbolOf = (raw: string) => cleanName(raw).replace(/-op$/i, "").toUpperCase();

function schedule(raw: unknown): [number, number][] {
  if (!Array.isArray(raw)) return [];
  const list = raw.flatMap((x): [number, number][] => {
    const a = n(Array.isArray(x) ? x[0] : isObj(x) ? x.open : null);
    const b = n(Array.isArray(x) ? x[1] : isObj(x) ? x.close : null);
    return a !== null && b !== null && b > a ? [[seconds(a), seconds(b)]] : [];
  });
  return list.sort((p, q) => p[0] - q[0]);
}
const inside = (s: [number, number][], at: number) => s.some(([a, b]) => at >= a && at < b);

export type Found = { activeId: number; symbol: string; hint: string; mode: Mode };

/** initialization-data: opciones turbo y binarias. */
export function parseOptions(msg: unknown): Found[] {
  if (!isObj(msg)) return [];
  const groups = isObj(msg.groups) ? msg.groups : {};
  return (["turbo", "binary"] as const).flatMap((kind) => {
    const part = msg[kind];
    if (!isObj(part) || !isObj(part.actives)) return [];
    return Object.entries(part.actives).flatMap(([id, a]): Found[] => {
      const activeId = Number(id);
      if (!isObj(a) || typeof a.name !== "string" || !Number.isInteger(activeId)) return [];
      const profit = isObj(a.option) && isObj(a.option.profit) ? n(a.option.profit.commission) : null;
      const payout = profit !== null && profit > 0 && profit < 100 ? (100 - profit) / 100 : null;
      return [{ activeId, symbol: symbolOf(a.name), hint: String(groups[String(a.group_id)] ?? ""), mode: { kind, open: a.enabled === true && a.is_suspended !== true, payout, executable: true, minAmount: n(a.minimal_bet), maxAmount: n(a.maximal_bet), schedule: schedule(a.schedule) } }];
    });
  });
}

/** underlying-list de opciones digitales. El pago no viene aquí: se lee aparte. */
export function parseDigital(msg: unknown, at: number): Found[] {
  const list = isObj(msg) && Array.isArray(msg.underlying) ? msg.underlying : [];
  return list.flatMap((u): Found[] => {
    const activeId = isObj(u) ? n(u.active_id) : null;
    if (!isObj(u) || activeId === null || typeof (u.name ?? u.underlying) !== "string") return [];
    const s = schedule(u.schedule);
    return [{ activeId, symbol: symbolOf(String(u.underlying ?? u.name)), hint: "", mode: { kind: "digital", open: u.is_suspended !== true && u.is_enabled !== false && inside(s, at), payout: null, executable: true, minAmount: null, maxAmount: null, schedule: s } }];
  });
}

/** Instrumentos con margen: se analizan, pero BradTrade no los ejecuta (sus órdenes no están verificadas). */
export function parseMarginal(kind: "forex" | "crypto" | "cfd", msg: unknown, at: number): Found[] {
  const list = isObj(msg) && Array.isArray(msg.items) ? msg.items : isObj(msg) && Array.isArray(msg.underlying) ? msg.underlying : [];
  return list.flatMap((u): Found[] => {
    const activeId = isObj(u) ? n(u.active_id) : null;
    if (!isObj(u) || activeId === null || typeof u.name !== "string") return [];
    const s = schedule(u.schedule);
    return [{ activeId, symbol: symbolOf(u.name), hint: kind, mode: { kind, open: u.is_suspended !== true && inside(s, at), payout: null, executable: false, minAmount: null, maxAmount: null, schedule: s } }];
  });
}

export function merge(found: Found[], at: number): FeedInstrument[] {
  const map = new Map<number, FeedInstrument>();
  for (const f of found) {
    let i = map.get(f.activeId);
    if (!i) {
      i = { id: "iq:" + f.activeId, source: "iqoption", symbol: f.symbol, name: f.symbol.replace(/^([A-Z]{3})([A-Z]{3})(-OTC)?$/, "$1/$2$3").replace("-OTC", " (OTC)"), category: categorize(f.symbol, f.hint), otc: /-OTC/.test(f.symbol), open: false, nextOpen: null, nextClose: null, modes: [] };
      map.set(f.activeId, i);
    }
    if (!i.modes.some((m) => m.kind === f.mode.kind)) i.modes.push(f.mode);
  }
  for (const i of map.values()) {
    i.open = i.modes.some((m) => m.open);
    const all = i.modes.flatMap((m) => m.schedule);
    const ends = all.filter(([a, b]) => at >= a && at < b).map(([, b]) => b);
    const starts = all.map(([a]) => a).filter((a) => a > at);
    i.nextClose = i.open && ends.length ? Math.max(...ends) : null;
    i.nextOpen = !i.open && starts.length ? Math.min(...starts) : null;
  }
  return [...map.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export function parseCandle(raw: unknown): { candle: Candle; at: number | null } | null {
  if (!isObj(raw)) return null;
  const t = n(raw.from);
  const o = n(raw.open);
  const c = n(raw.close);
  const h = n(raw.max);
  const l = n(raw.min);
  if (t === null || o === null || c === null || h === null || l === null || l <= 0 || h < l) return null;
  const at = n(raw.at);
  return { candle: { t: seconds(t), o, h: Math.max(h, o, c), l: Math.min(l, o, c), c, v: n(raw.volume) }, at: at === null ? null : seconds(at) * 1000 };
}

export type Balance = { id: string; type: number; amount: number; currency: string };
export function parseBalances(msg: unknown): Balance[] {
  return (Array.isArray(msg) ? msg : []).flatMap((b): Balance[] => {
    const amount = isObj(b) ? n(b.amount) : null;
    const type = isObj(b) ? n(b.type) : null;
    return isObj(b) && b.id !== undefined && amount !== null && type !== null ? [{ id: String(b.id), type, amount, currency: String(b.currency ?? "") }] : [];
  });
}

const outcome = (pnl: number) => (pnl > 0 ? "ganada" : pnl < 0 ? "perdida" : "empate") as OrderClosed["result"];
const kindOf = (v: unknown): OptionKind | null => (v === "digital-option" || v === "digital-options" ? "digital" : v === "binary-option" || v === "binary" ? "binary" : v === "turbo-option" || v === "turbo" ? "turbo" : null);

/** Identificadores con los que puede aparecer una posición del portafolio. */
export function positionIds(p: Json): string[] {
  const ev = isObj(p.raw_event) ? p.raw_event : {};
  const inner = Object.values(ev).filter(isObj).flatMap((x) => (Array.isArray(x.order_ids) ? x.order_ids : []));
  return [p.external_id, p.id, ...(Array.isArray(p.order_ids) ? p.order_ids : []), ...(Array.isArray(ev.order_ids) ? ev.order_ids : []), ...inner].filter((x) => typeof x === "number" || typeof x === "string").map(String);
}
/** Posición cerrada del portafolio (evento o historial). Null si sigue abierta o faltan datos para saber el resultado. */
export function parsePosition(raw: unknown): (Omit<OrderClosed, "brokerId"> & { ids: string[] }) | null {
  if (!isObj(raw) || raw.status !== "closed") return null;
  const kind = kindOf(raw.instrument_type) ?? (raw.source === "digital-options" ? "digital" : null);
  const invest = n(raw.invest);
  const back = n(raw.close_profit);
  const pnl = invest !== null && back !== null ? back - invest : (n(raw.pnl_realized) ?? n(raw.pnl_net));
  if (!kind || pnl === null) return null;
  const value = Math.round(pnl * 100) / 100;
  return { ids: positionIds(raw), kind, result: outcome(value), pnl: value, openPrice: n(raw.open_quote), closePrice: n(raw.close_quote) };
}

export type OptionRow = { id: string; activeId: number | null; direction: Direction | null; amount: number | null; created: number | null; closed: OrderClosed | null };
/** Respuesta de get-options y aviso socket-option-closed. */
export function parseOptionRow(raw: unknown, isClosed: boolean): OptionRow | null {
  if (!isObj(raw)) return null;
  const id = Array.isArray(raw.id) ? raw.id[0] : (raw.id ?? raw.option_id);
  if (typeof id !== "number" && typeof id !== "string") return null;
  const amount = n(raw.amount) ?? n(raw.sum);
  const created = n(raw.created) ?? n(raw.open_time) ?? n(raw.created_millisecond);
  let closed: OrderClosed | null = null;
  const win = raw.win ?? raw.result;
  const back = n(raw.win_amount) ?? n(raw.profit_amount);
  if (isClosed && amount !== null && (win === "win" || win === "loose" || win === "loss" || win === "equal")) {
    const pnl = win === "equal" ? 0 : win === "win" ? (back === null ? null : Math.round((back - amount) * 100) / 100) : -amount;
    if (pnl !== null) closed = { kind: raw.option_type_id === 1 || raw.type_name === "binary" ? "binary" : "turbo", brokerId: String(id), result: outcome(pnl), pnl, openPrice: n(raw.exp_value) === null ? null : n(raw.value), closePrice: n(raw.exp_value) };
  }
  return { id: String(id), activeId: n(raw.active_id) ?? n(raw.act), direction: raw.dir === "call" || raw.direction === "call" ? "alza" : raw.dir === "put" || raw.direction === "put" ? "baja" : null, amount, created: created === null ? null : seconds(created) * 1000, closed };
}

/** Pago de una digital al precio actual: arriesgar "ask" para recibir 100. */
export function parseDigitalPayout(msg: unknown): number | null {
  const list = isObj(msg) && Array.isArray(msg.prices) ? msg.prices : [];
  const spot = list.find((p) => isObj(p) && p.strike === "SPT");
  const ask = isObj(spot) && isObj(spot.call) ? n(spot.call.ask) : null;
  return ask !== null && ask > 0 && ask < 100 ? Math.floor(((100 - ask) / ask) * 100) / 100 : null;
}

/**
 * Vencimiento en segundos UTC. Turbo: minuto en punto con más de 30 s de margen. Binaria: cuartos de hora con más de 5 min.
 * Digital: múltiplos de su duración con más de 30 s.
 */
export function expiryFor(kind: OptionKind, nowSec: number, durationSec: number): number {
  const minutes = Math.round(durationSec / 60);
  const first = (step: number, margin: number) => (Math.floor((nowSec + margin) / step) + 1) * step;
  if (kind === "turbo") return first(60, 30) + (minutes - 1) * 60;
  if (kind === "binary") {
    const base = first(900, 300);
    return base + Math.max(0, Math.round((nowSec + durationSec - base) / 900)) * 900;
  }
  return first(minutes * 60, 30);
}
export function digitalInstrument(activeId: number, expiry: number, minutes: number, d: Direction): string {
  const s = new Date(expiry * 1000).toISOString();
  return "do" + activeId + "A" + s.slice(0, 10).replaceAll("-", "") + "D" + s.slice(11, 16).replace(":", "") + "00T" + minutes + "M" + (d === "alza" ? "C" : "P") + "SPT";
}
/** Duraciones que admite cada modalidad, en minutos. */
export const DURATIONS: Record<OptionKind, number[]> = { turbo: [1, 2, 3, 4, 5], binary: [15, 30, 45, 60, 120, 180, 240], digital: [1, 5, 15] };
