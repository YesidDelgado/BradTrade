/**
 * Sesiones de trading con su hora local (respeta el horario de verano de cada ciudad) y calendario económico. Es una guía
 * general: si un instrumento está abierto o no lo dice siempre el bróker.
 */
import type { EconomicEvent, SessionInfo } from "../../shared/types.ts";

type Def = { id: string; name: string; zone: string; from: string; to: string; holidays?: (y: number) => string[] };

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(day + "T00:00:00Z").getUTCDay();
const plus = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
/** n-ésimo día de la semana del mes; n = -1 es el último. */
function nth(y: number, m: number, dow: number, n: number): string {
  if (n > 0) {
    const first = iso(y, m, 1);
    return plus(first, ((dow - weekday(first) + 7) % 7) + (n - 1) * 7);
  }
  const last = plus(iso(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1), -1);
  return plus(last, -((weekday(last) - dow + 7) % 7));
}
export function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = b >> 2, e = b % 4, g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30;
  const i = c >> 2, k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 19 * l) / 433);
  const month = Math.floor((h + l - 7 * m + 90) / 25);
  return iso(y, month, (h + l - 7 * m + 33 * month + 19) % 32);
}
const usObserved = (d: string) => (weekday(d) === 6 ? plus(d, -1) : weekday(d) === 0 ? plus(d, 1) : d);
export function nyseHolidays(y: number): string[] {
  const newYear = iso(y, 1, 1);
  return [
    ...(weekday(newYear) === 6 ? [] : [usObserved(newYear)]),
    nth(y, 1, 1, 3), nth(y, 2, 1, 3), plus(easter(y), -2), nth(y, 5, 1, -1), usObserved(iso(y, 6, 19)), usObserved(iso(y, 7, 4)), nth(y, 9, 1, 1), nth(y, 11, 4, 4), usObserved(iso(y, 12, 25)),
  ];
}
export function londonHolidays(y: number): string[] {
  const next = (d: string) => (weekday(d) === 6 ? plus(d, 2) : weekday(d) === 0 ? plus(d, 1) : d);
  const xmas = iso(y, 12, 25);
  const wd = weekday(xmas);
  // Navidad y San Esteban pasan a los dos primeros días hábiles.
  const two = wd === 6 ? [plus(xmas, 2), plus(xmas, 3)] : wd === 0 ? [plus(xmas, 1), plus(xmas, 2)] : wd === 5 ? [xmas, plus(xmas, 3)] : [xmas, plus(xmas, 1)];
  return [next(iso(y, 1, 1)), plus(easter(y), -2), plus(easter(y), 1), nth(y, 5, 1, 1), nth(y, 5, 1, -1), nth(y, 8, 1, -1), ...two];
}

const SESSIONS: Def[] = [
  { id: "sidney", name: "Sídney", zone: "Australia/Sydney", from: "08:00", to: "17:00" },
  { id: "tokio", name: "Tokio", zone: "Asia/Tokyo", from: "09:00", to: "18:00" },
  { id: "londres", name: "Londres", zone: "Europe/London", from: "08:00", to: "17:00", holidays: londonHolidays },
  { id: "nueva-york", name: "Nueva York", zone: "America/New_York", from: "08:00", to: "17:00", holidays: nyseHolidays },
  { id: "nyse", name: "Bolsa de Nueva York", zone: "America/New_York", from: "09:30", to: "16:00", holidays: nyseHolidays },
];

/** Crear un formateador cuesta casi un milisegundo y se usa por cada operación: uno por zona. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockOf(zone: string): Intl.DateTimeFormat {
  let f = clocks.get(zone);
  if (!f) clocks.set(zone, (f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })));
  return f;
}
export function localParts(at: number, zone: string) {
  const p = Object.fromEntries(clockOf(zone).formatToParts(at).map((x) => [x.type, x.value]));
  return { day: p.year + "-" + p.month + "-" + p.day, time: p.hour + ":" + p.minute, seconds: Number(p.second) };
}
/** Momento UTC de una hora local. Dos pasadas bastan para los cambios de horario. */
export function zoned(day: string, time: string, zone: string): number {
  const want = Date.parse(day + "T" + time + ":00Z");
  let at = want;
  for (let i = 0; i < 2; i++) {
    const p = localParts(at, zone);
    at += want - Date.parse(p.day + "T" + p.time + ":00Z");
  }
  return at;
}

const free = new Map<string, string[]>();
/** Fin de semana o festivo en esa ciudad. */
function off(s: Def, day: string): boolean {
  if (weekday(day) === 0 || weekday(day) === 6) return true;
  if (!s.holidays) return false;
  const key = s.id + day.slice(0, 4);
  let list = free.get(key);
  if (!list) free.set(key, (list = s.holidays(Number(day.slice(0, 4)))));
  return list.includes(day);
}
export function sessions(at = Date.now()): SessionInfo[] {
  return SESSIONS.map((s) => {
    const today = localParts(at, s.zone).day;
    let day = today;
    for (let i = 0; i < 12 && (off(s, day) || zoned(day, s.to, s.zone) <= at); i++) day = plus(day, 1);
    const opens = zoned(day, s.from, s.zone);
    const closes = zoned(day, s.to, s.zone);
    const holiday = s.holidays?.(Number(today.slice(0, 4))).includes(today);
    return { id: s.id, name: s.name, zone: s.zone, open: at >= opens && at < closes, opensAt: new Date(opens).toISOString(), closesAt: new Date(closes).toISOString(), note: holiday ? "Hoy es festivo" : null };
  });
}
/** Sesión principal de una hora, para agrupar resultados. */
export function sessionAt(at: number): string {
  const open = SESSIONS.filter((s) => {
    const p = localParts(at, s.zone);
    return s.id !== "nyse" && p.time >= s.from && p.time < s.to && !off(s, p.day);
  }).map((s) => s.id);
  if (open.includes("londres") && open.includes("nueva-york")) return "Londres y Nueva York";
  if (open.includes("nueva-york")) return "Nueva York";
  if (open.includes("londres")) return "Londres";
  if (open.includes("tokio")) return "Tokio";
  if (open.includes("sidney")) return "Sídney";
  return "Fuera de sesión";
}

const IMPACT: Record<string, EconomicEvent["impact"]> = { High: "alto", Medium: "medio", Low: "bajo", Holiday: "festivo" };
export function parseEvents(raw: unknown): EconomicEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .flatMap((e: Record<string, unknown>): EconomicEvent[] => {
      const at = Date.parse(String(e?.date));
      const impact = IMPACT[String(e?.impact)];
      return Number.isFinite(at) && impact && typeof e.title === "string" ? [{ title: e.title.slice(0, 160), currency: String(e.country ?? ""), at: new Date(at).toISOString(), impact, forecast: String(e.forecast ?? ""), previous: String(e.previous ?? "") }] : [];
    })
    .sort((a, b) => a.at.localeCompare(b.at));
}
/** Divisas que mueven un instrumento. */
export function currenciesOf(symbol: string): string[] {
  const s = symbol.toUpperCase().replace(/-.*$/, "").replace(/USDT$/, "USD");
  const known = ["USD", "EUR", "GBP", "JPY", "AUD", "NZD", "CAD", "CHF", "CNY"];
  const list = known.filter((k) => s.startsWith(k) || s.endsWith(k));
  if (/^(US30|US500|US100|SP500|USNDAQ|NASDAQ)/.test(s)) list.push("USD");
  return [...new Set(list)];
}
export function blackout(events: EconomicEvent[], symbol: string, minutes: number, at = Date.now()): EconomicEvent | null {
  if (!minutes) return null;
  const mine = currenciesOf(symbol);
  return events.find((e) => e.impact === "alto" && mine.includes(e.currency) && Math.abs(Date.parse(e.at) - at) <= minutes * 60_000) ?? null;
}
