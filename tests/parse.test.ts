import assert from "node:assert/strict";
import { test } from "node:test";
import { digitalInstrument, expiryFor, merge, parseBalances, parseCandle, parseDigitalPayout, parseOptionRow, parseOptions, parsePosition } from "../server/broker/iqoption/parse.ts";
import { domainMatches, parsePasted } from "../server/broker/iqoption/session.ts";
import { blackout, localParts, londonHolidays, nyseHolidays, sessions, zoned } from "../server/market/calendar.ts";
import { parseFeed } from "../server/market/news.ts";
import { problem } from "../scripts/scan.ts";

const SITE = "https://iqoption.com";
const ID = "valor-de-sesion-0001";

test("la sesión se toma de la cookie, del encabezado o de cURL, solo de IQ Option", () => {
  assert.equal(parsePasted("  " + ID + " ", SITE), ID);
  assert.equal(parsePasted("a=1; ssid=" + ID + "; b=2", SITE), ID);
  assert.equal(parsePasted("curl 'https://iqoption.com/api' -H 'cookie: x=1; ssid=" + ID + "'", SITE), ID);
  assert.equal(parsePasted('curl ^"https://auth.iqoption.com/api^" -b ^"ssid=' + ID + '^"', SITE), ID);
  assert.throws(() => parsePasted("curl 'https://iqoption.com.malo.net/' -H 'cookie: ssid=" + ID + "'", SITE), /otro sitio/);
  assert.throws(() => parsePasted("a=1; b=2", SITE), /no trae/);
  assert.throws(() => parsePasted(" ", SITE), /No pegaste/);
  assert.ok(domainMatches(".iqoption.com", "iqoption.com"));
  assert.ok(!domainMatches("malo-iqoption.com", "iqoption.com"));
});

test("las respuestas raras no se toman por buenas", () => {
  for (const bad of [null, undefined, 3, "x", [], {}, { turbo: { actives: { 1: null, x: { name: "A" } } } }]) assert.deepEqual(parseOptions(bad), []);
  assert.equal(parseCandle({ from: 1, open: 1, close: 1, min: 2, max: 1 }), null);
  assert.equal(parseCandle({ from: 1, open: "nada", close: 1, min: 1, max: 1 }), null);
  assert.deepEqual(parseBalances({ error: 1 }), []);
  assert.deepEqual(parseBalances([{ id: 1, type: 4 }, null]), []);
  assert.equal(parseDigitalPayout({ prices: [{ strike: "SPT", call: { ask: 100 } }] }), null);
  assert.equal(parseDigitalPayout({ prices: [{ strike: "SPT", call: { ask: 50 } }] }), 1);
  assert.equal(parsePosition({ status: "open", instrument_type: "digital-option", invest: 1, close_profit: 2 }), null);
  assert.equal(parsePosition({ status: "closed", instrument_type: "digital-option" }), null, "sin montos no hay resultado");
  assert.equal(parseOptionRow({ id: 1, amount: 1, win: "win" }, true)!.closed, null, "ganada sin monto: no se adivina");
  assert.equal(parseOptionRow({ id: 1, amount: 2, win: "loose" }, true)!.closed!.pnl, -2);
});

test("un activo con varias modalidades queda en un solo instrumento", () => {
  const mode = (kind: "turbo" | "digital", open: boolean) => ({ kind, open, payout: null, executable: true, minAmount: null, maxAmount: null, schedule: [[0, 100]] as [number, number][] });
  const [i] = merge([{ activeId: 1, symbol: "EURUSD-OTC", hint: "", mode: mode("turbo", false) }, { activeId: 1, symbol: "EURUSD-OTC", hint: "", mode: mode("digital", true) }], 50);
  assert.deepEqual([i.id, i.name, i.category, i.otc, i.open, i.nextClose, i.modes.length], ["iq:1", "EUR/USD (OTC)", "forex", true, true, 100, 2]);
});

test("los vencimientos dejan margen", () => {
  const base = 1_700_000_100 - (1_700_000_100 % 900);
  assert.equal(expiryFor("turbo", base + 10, 60), base + 60);
  assert.equal(expiryFor("turbo", base + 40, 60), base + 120, "faltan menos de 30 s: pasa al siguiente");
  assert.equal(expiryFor("turbo", base + 10, 300), base + 300);
  assert.equal(expiryFor("digital", base + 10, 300), base + 300);
  assert.equal(expiryFor("binary", base + 700, 900) % 900, 0);
  assert.ok(expiryFor("binary", base + 700, 900) - base - 700 > 300);
  assert.equal(digitalInstrument(1, Date.UTC(2026, 0, 2, 3, 5) / 1000, 5, "baja"), "do1A20260102D030500T5MPSPT");
});

test("las sesiones respetan festivos y horario de verano", () => {
  const at = (iso: string) => sessions(Date.parse(iso));
  const open = (iso: string, id: string) => at(iso).find((s) => s.id === id)!.open;
  assert.ok(open("2026-01-15T14:35:00Z", "nyse"), "invierno: abre 14:30 UTC");
  assert.ok(open("2026-07-15T13:35:00Z", "nyse"), "verano: abre 13:30 UTC");
  assert.ok(!open("2026-01-17T15:00:00Z", "nyse"), "sábado");
  assert.ok(!open("2026-12-25T15:00:00Z", "londres"));
  assert.ok(nyseHolidays(2026).includes("2026-04-03") && nyseHolidays(2026).includes("2026-07-03"));
  assert.ok(londonHolidays(2026).includes("2026-12-28"));
  assert.equal(localParts(zoned("2026-03-10", "09:30", "America/Bogota"), "America/Bogota").time, "09:30");
});

test("una noticia fuerte solo afecta a sus divisas", () => {
  const e = [{ title: "Empleo", currency: "USD", at: "2026-01-15T13:30:00.000Z", impact: "alto" as const, forecast: "", previous: "" }];
  const at = Date.parse("2026-01-15T13:20:00Z");
  assert.ok(blackout(e, "EURUSD-OTC", 15, at));
  assert.equal(blackout(e, "EURGBP", 15, at), null);
  assert.equal(blackout(e, "EURUSD", 5, at), null);
});

test("los titulares quedan como texto y con enlace web", () => {
  const xml = "<item><title><![CDATA[<b>Gold</b> &amp; oil]]></title><link>https://a.b/c</link><pubDate>Thu, 15 Jan 2026 10:00:00 GMT</pubDate></item><item><title>x</title><link>javascript:1</link><pubDate>Thu, 15 Jan 2026 10:00:00 GMT</pubDate></item>";
  const list = parseFeed(xml, "F");
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].title, list[0].tags], ["Gold & oil", ["Oro", "Petróleo"]]);
});

test("el revisor de claves encuentra lo que no debe subirse", () => {
  assert.equal(problem("a.ts", "k = 'sk-ant-" + "a1".repeat(20) + "'"), "clave de IA");
  assert.equal(problem("a.txt", "ssid=" + "a1".repeat(16)), "sesión de IQ Option");
  assert.equal(problem("datos/bradtrade.db", ""), "archivo personal");
  assert.equal(problem("a.ts", "const x = 1;"), null);
});
