/** Otros mercados, examen, resumen, interrupciones, órdenes por Telegram, exportar y demostración. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { demoPrice, prepareDemo } from "../scripts/demo-data.ts";
import { parseFees, parseTouch } from "../server/broker/iqoption/parse.ts";
import { openDb } from "../server/db.ts";
import { ordersCsv } from "../server/export.ts";
import { costOf, marketRules, marketStudy, nights, type MarketSeries } from "../server/lab/markets.ts";
import { createPulse } from "../server/pulse.ts";
import { strengthNeeded } from "../shared/stats.ts";
import type { AppState, Candle, LabState, MarketCost, Order } from "../shared/types.ts";
import { until, world } from "./fake.ts";

const FREE: MarketCost = { spread: 0, open: 0, nightLong: 0, nightShort: 0 };
const CHEAP: MarketCost = { spread: 0.0005, open: 0, nightLong: 0.02, nightShort: 0.02 };
function rand(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Camino al azar; drift es lo que sube en cada vela y pull la fuerza con que vuelve a su media. */
function walk(k: number, n = 4000, drift = 0, pull = 0): Candle[] {
  const r = rand(k * 977 + 13);
  let x = 0;
  const at = (v: number) => 100 * Math.exp(v);
  return Array.from({ length: n }, (_, i) => {
    const o = x;
    x += drift + (r() + r() + r() - 1.5) * 0.008 - pull * x;
    return { t: 1_500_000_000 - (1_500_000_000 % 86_400) + i * 14_400, o: at(o), c: at(x), h: at(Math.max(o, x) + r() * 0.002), l: at(Math.min(o, x) - r() * 0.002), v: null };
  });
}
const group = (cost: MarketCost, make: (k: number) => Candle[], n = 5): MarketSeries[] => Array.from({ length: n }, (_, k) => ({ id: "iq:" + k, symbol: "M" + k, group: "forex", cost, candles: make(k + 1) }));

test("examen: más intentos o menos datos exigen más, y sin datos no se aprueba", () => {
  assert.ok(Math.abs(strengthNeeded(1, 1e6) - 1.65) < 0.02);
  assert.ok(Math.abs(strengthNeeded(20, 1e6) - 2.81) < 0.02);
  assert.ok(strengthNeeded(80, 90) > strengthNeeded(8, 90));
  assert.ok(strengthNeeded(8, 20) > strengthNeeded(8, 200));
  assert.equal(strengthNeeded(8, 2), Infinity);
});

test("otros mercados: el cargo por noche cuenta cada corte de las 22:00 UTC y el costo se resta entero", () => {
  const d = Date.UTC(2026, 0, 5) / 1000;
  assert.equal(nights(d, d + 21 * 3600), 0);
  assert.equal(nights(d + 21 * 3600, d + 23 * 3600), 1);
  assert.equal(nights(d, d + 7 * 86_400), 7);
  assert.ok(Math.abs(costOf({ spread: 0.001, open: 0.002, nightLong: 0.365, nightShort: 0 }, true, d, d + 86_400) - 0.004) < 1e-12);
  const rules = marketRules(3).slice(0, 24);
  const free = marketStudy(group(FREE, (k) => walk(k)), rules);
  const paid = marketStudy(group(CHEAP, (k) => walk(k)), rules);
  assert.equal(free.groups[0].gross, free.groups[0].net);
  assert.ok(paid.groups[0].net < paid.groups[0].gross - 0.0005);
});

test("otros mercados: el azar y la simple subida del mercado no pasan; una ventaja real, sí", () => {
  const rules = marketRules(1);
  assert.equal(marketStudy(group(CHEAP, (k) => walk(k)), rules).passed, 0);
  const up = marketStudy(group(CHEAP, (k) => walk(k, 4000, 0.0012)), rules);
  assert.equal(up.passed, 0, "comprar en un mercado que sube no es mérito de la regla");
  const real = marketStudy(group(CHEAP, (k) => walk(k, 6000, 0, 0.12)), rules);
  assert.ok(real.passed > 0, JSON.stringify(real.best.map((b) => [b.rule.kind, b.fit.t, b.strength, b.need, b.verdict])));
  for (const b of real.best.filter((x) => x.passed)) assert.ok(b.strength >= b.need && b.check.perTrade > 0 && b.final.perTrade > 0);
});

test("otros mercados: el tramo final no influye en la elección, y un grupo con menos de tres no se mide", () => {
  const s = group(CHEAP, (k) => walk(k, 4000, 0, 0.05));
  const rules = marketRules(2).slice(0, 60);
  const pick = (r: ReturnType<typeof marketStudy>) => r.best.map((b) => [b.rule, b.fit, b.check]);
  const cut = 3001;
  const bent = s.map((x) => ({ ...x, candles: x.candles.map((c, i) => (i < cut ? c : { ...c, o: c.o * 1.5, c: c.c * 1.5, h: c.h * 1.5, l: c.l * 1.5 })) }));
  assert.deepEqual(pick(marketStudy(s, rules)), pick(marketStudy(bent, rules)));
  assert.deepEqual(marketStudy(s.slice(0, 2), rules).groups, []);
});

test("otros mercados: un costo que no se sabe leer deja fuera a ese mercado", () => {
  const item = (o: object = {}) => ({ active_id: 1, markups: [{ policy: "RELATIVE_PIPS", value: "0.00003" }], commission: { open_fixed: "0", open_percent: "0.1" }, ...o });
  const night = { items: [{ active_id: 1, yearly_fee_long: "-0.0086", yearly_fee_short: "0.01" }] };
  assert.deepEqual(parseFees({ items: [item()] }, night).get(1), { markup: 0.00003, open: 0.001, nightLong: 0.0086, nightShort: 0 });
  for (const bad of [item({ markups: [{ policy: "OTRA", value: "1" }] }), item({ commission: { open_fixed: "2", open_percent: "0" } }), item({ commission: null }), item({ active_id: 7 })]) assert.equal(parseFees({ items: [bad] }, night).size, 0);
  assert.equal(parseFees(null, undefined).size, 0);
  assert.deepEqual(parseTouch({ ask: 1.2, bid: 1.1, phase: "C" }), { ask: 1.2, bid: 1.1, live: false });
  assert.equal(parseTouch({ ask: 1, bid: 1.1 }), null);
});

test("otros mercados: estudia con sus costos, lo cuenta en el diario y no envía órdenes", async (t) => {
  const w = await world(t, { options: { surveyCandles: 1600 } });
  const s = w.fake.state;
  s.price = demoPrice;
  s.margin = [[1, "EURUSD"], [21, "GBPUSD"], [22, "USDJPY"], [23, "EURGBP"]].map(([id, name]) => ({ id: Number(id), name: String(name), kind: "forex" as const, markup: 0.00002, yearly: 0.02, spread: 0.0001 }));
  await w.brad.hub.refresh(true);
  assert.equal((await w.call("POST", "/api/laboratorio/mercados")).status, 200);
  assert.equal((await w.call("POST", "/api/laboratorio/mercados")).status, 409);
  await w.brad.survey.idle();
  const { markets, notes } = (await w.call<LabState>("GET", "/api/laboratorio")).body;
  assert.equal(markets.message, null);
  assert.deepEqual(markets.study!.groups[0].markets, ["EURGBP", "EURUSD", "GBPUSD", "USDJPY"]);
  assert.ok(markets.study!.groups[0].spread > 0.0001 && markets.study!.groups[0].net < markets.study!.groups[0].gross);
  assert.ok(markets.study!.exams >= markets.study!.best.length);
  assert.match(notes[0].title, /otros mercados/);
  assert.equal(markets.nextAt, null, "con el laboratorio apagado no se repite solo");
  assert.equal(s.orders.length, 0);
});

const telegram = { enabled: true, kinds: ["conexion", "resumen"], public: { chatId: "42" }, secret: "123456:clave-de-prueba-de-telegram" };

test("resumen: cuenta el día, dice por qué está quieto y sale una sola vez", async (t) => {
  const w = await world(t);
  await w.call("PUT", "/api/canales/telegram", telegram);
  const o = await w.order();
  w.fake.finish(5001, true);
  await until(async () => (await w.get(o.body.id)).status === "cerrada", "cierre");
  const text = w.brad.summary.build();
  assert.match(text, /DEMO: 1 operación, 1 ganada y 0 perdidas\. Resultado: \+0,8\d USD/);
  assert.match(text, /Ahora: /);
  assert.doesNotMatch(text, /REAL/);
  const at = (h: number, d = 0) => Date.UTC(2027, 0, 10 + d, h + 5); // hora de Bogotá
  const sent = () => w.fake.state.telegram.filter((m) => /Resumen del/.test(JSON.stringify(m))).length;
  w.brad.summary.tick(at(21));
  assert.equal(sent(), 0, "recién instalado no resume un día que no vio");
  w.brad.summary.tick(at(19, 1));
  w.brad.summary.tick(at(20, 1));
  w.brad.summary.tick(at(21, 1));
  await until(() => sent() === 1, "un resumen");
  w.brad.summary.tick(at(9, 3)); // abrió tarde: envía el último que faltaba, no todos
  await until(() => sent() === 2, "el atrasado");
  assert.equal((await w.call("PUT", "/api/resumen", { on: true, at: "25:00" })).status, 400);
  assert.equal((await w.call("PUT", "/api/resumen", { on: false, at: "07:30" })).body.on, false);
  w.brad.summary.tick(at(21, 5));
  assert.equal((await w.call("POST", "/api/resumen/enviar")).status, 200);
  await until(() => w.fake.state.telegram.some((m) => /últimas 24 horas/.test(JSON.stringify(m))), "el pedido a mano");
  assert.equal(sent(), 2);
});

test("interrupción: avisa desde cuándo y hasta cuándo, solo si el robot trabajaba", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "bradtrade-pulso-"));
  const db = openDb(dir);
  t.after(() => (db.close(), rmSync(dir, { recursive: true, force: true })));
  const said: { title: string; body?: string }[] = [];
  let busy = true;
  const open = () => createPulse({ db, busy: () => busy, notices: { add: (n: { title: string; body?: string }) => void said.push(n) } as never });
  const at = (h: number, m = 0) => Date.UTC(2027, 0, 10, h + 5, m);
  const a = open();
  for (const m of [0, 1, 5]) a.tick(at(1, m));
  assert.equal(said.length, 0);
  a.tick(at(7)); // el equipo se suspendió
  assert.equal(said[0].title, "Estuvo detenido 5 h 55 min, desde las 1:05 hasta las 7:00");
  assert.match(said[0].body!, /se suspendió/);
  const b = open(); // se cerró de golpe y volvió
  b.tick(at(9));
  assert.match(said[1].body!, /de golpe/);
  assert.equal(b.gaps(at(0), at(8)).length, 2);
  busy = false;
  b.tick(at(9, 1));
  open().tick(at(20));
  assert.equal(said.length, 2, "con el robot detenido no había nada que perderse");
});

test("Telegram: consulta y para, solo desde el chat propio, y nunca opera ni rearma", async (t) => {
  const w = await world(t);
  const s = w.fake.state;
  await w.call("PUT", "/api/canales/telegram", telegram);
  let id = 0;
  const say = async (text: string, o: { chat?: number; type?: string; ago?: number } = {}) => {
    s.telegram.length = 0;
    s.updates.push({ update_id: ++id, message: { date: Math.floor(Date.now() / 1000) - (o.ago ?? 0), text, chat: { id: o.chat ?? 42, type: o.type ?? "private" } } });
    await w.brad.telegram.poll(0);
    return s.telegram.map((m) => String(m.text)).join("|");
  };
  assert.match(await say("/estado"), /Cuenta DEMO: 10\.000,00 USD[\s\S]*Robot: detenido/);
  assert.match(await say("/resumen@MiBot"), /DEMO: no operó/);
  assert.equal(await say("/parar", { chat: 99 }), "");
  assert.equal(await say("/parar", { chat: 42, type: "group" }), "");
  assert.match(await say("/parar", { ago: 3600 }), /llegó tarde/);
  assert.equal(w.brad.engine.emergency(), false);
  for (const text of ["/rearmar", "/iniciar", "/comprar EURUSD 100"]) assert.match(await say(text), /No conozco/);
  assert.match(await say("/PARAR"), /Todo parado/);
  assert.equal(w.brad.engine.emergency(), true);
  assert.match(await say("parar"), /Ya estaba parado/);
  assert.equal(await say("hola, ¿cómo vas?"), "");
  s.telegram.length = 0;
  await w.brad.telegram.poll(0);
  assert.equal(s.telegram.length, 0, "un mensaje ya leído no se atiende otra vez");
  assert.equal((await w.call("GET", "/api/auditoria")).text.includes("Paró todo desde Telegram"), true);
  s.updatesStatus = 409;
  assert.ok((await w.brad.telegram.poll(0)) >= 60_000);
  const [c] = (await w.call("GET", "/api/canales")).body;
  assert.match(c.commandsError, /Otro programa/);
  assert.equal(JSON.stringify(c).includes("clave-de-prueba"), false);
  s.updatesStatus = 200;
  await w.call("PUT", "/api/canales/telegram", { ...telegram, commands: false });
  assert.equal(await say("/estado"), "");
  assert.equal(s.orders.length, 0);
});

test("exportar: Excel lo abre bien, trae todo y ningún texto se vuelve fórmula", async (t) => {
  const w = await world(t);
  await w.order();
  const r = await w.brad.app.inject({ method: "GET", url: "/api/ordenes/exportar?env=demo", headers: { cookie: "bradtrade_llave=" + w.brad.key } });
  assert.equal(r.statusCode, 200);
  assert.match(String(r.headers["content-disposition"]), /attachment; filename="bradtrade-operaciones-demo-\d{4}-\d\d-\d\d\.csv"/);
  assert.equal(r.body.charCodeAt(0), 0xfeff);
  assert.match(r.body.split("\r\n")[1], /^\d+;\d{4}-.*;DEMO;EURUSD;/);
  assert.equal((await w.brad.app.inject({ method: "GET", url: "/api/ordenes/exportar?env=demo" })).statusCode, 401);
  const o = { ...(await w.get(1)), payout: 0.855, pnl: -1.5, strategyName: '=HYPERLINK("x")', reason: "a; b" } as Order;
  const line = ordersCsv([o]).split("\r\n")[1];
  assert.ok(line.includes(";85,5;") && line.includes(";-1,5;") && line.includes("\"'=HYPERLINK(\"\"x\"\")\"") && line.includes('"a; b"'), line);
});

test("demostración: abre conectada, con datos inventados y señalados, y cierra las operaciones sola", async (t) => {
  const w = await world(t, { connect: false, options: { showcase: true } });
  const demo = await prepareDemo(w.brad, w.fake, { lab: false });
  t.after(demo.stop);
  const cookie = "bradtrade_demostracion=" + w.brad.key;
  const st = (await w.brad.app.inject({ method: "GET", url: "/api/estado", headers: { cookie } })).json() as AppState;
  assert.equal(st.showcase, true);
  assert.equal(st.brokers.demo.state, "conectado");
  assert.equal(st.brokers.real.state, "sin-conectar");
  assert.ok(w.brad.engine.list("demo").length > 20);
  assert.equal((await w.brad.app.inject({ method: "GET", url: "/api/estado", headers: { cookie: "bradtrade_llave=" + w.brad.key } })).statusCode, 401);
  const r = await w.brad.app.inject({ method: "POST", url: "/api/ordenes", headers: { cookie, "x-bradtrade": "1" }, payload: { env: "demo", key: crypto.randomUUID(), instrumentId: "iq:1", mode: "turbo", direction: "alza", minutes: 1, amount: 1 } });
  const o = r.json() as Order;
  assert.equal(o.status, "abierta", r.body);
  demo.settle(Date.now() + 10 * 60_000);
  await until(() => w.brad.engine.get(o.id).status === "cerrada", "cierre solo");
});
