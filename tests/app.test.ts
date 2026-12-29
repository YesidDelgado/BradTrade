import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { findBrowser } from "../server/broker/iqoption/login.ts";
import { loadConfig } from "../server/config.ts";
import { runtimeFile, start } from "../server/main.ts";
import { control, runningInstance } from "../scripts/instance.ts";
import { SSID, until, world } from "./fake.ts";

test("solo entra quien tiene la llave y desde este equipo", async (t) => {
  const { brad } = await world(t, { connect: false });
  const cookie = "bradtrade_llave=" + brad.key;
  const status = async (o: object) => (await brad.app.inject(o)).statusCode;
  assert.equal(await status({ url: "/api/estado" }), 401);
  assert.equal(await status({ url: "/api/estado", headers: { cookie: "bradtrade_llave=" + "x".repeat(brad.key.length) } }), 401);
  assert.equal(await status({ url: "/api/estado", headers: { cookie } }), 200);
  assert.equal(await status({ url: "/api/estado", headers: { cookie, host: "malo.com:80" } }), 403, "dominio ajeno");
  assert.equal(await status({ method: "POST", url: "/api/robot/emergencia", headers: { cookie } }), 403, "sin el encabezado propio");
  assert.equal(await status({ method: "POST", url: "/api/robot/emergencia", headers: { cookie, "x-bradtrade": "1", origin: "https://malo.com" } }), 403);
  assert.equal(await status({ method: "POST", url: "/api/control/apagar", headers: { authorization: "Bearer nada" } }), 401);
  const enter = await brad.app.inject({ url: "/entrar?llave=" + brad.key });
  assert.match(String(enter.headers["set-cookie"]), /HttpOnly; SameSite=Strict/);
  assert.equal((await brad.app.inject({ url: "/entrar?llave=mala" })).headers["set-cookie"], undefined);
  const csp = String(enter.headers["content-security-policy"]);
  assert.ok(csp.includes("script-src 'self'") && !csp.includes("unsafe"));
});

test("la sesión y las claves no salen por la interfaz ni quedan en claro en el disco", async (t) => {
  const w = await world(t);
  const key = "clave-de-ia-de-prueba-123";
  const token = "123:abcdefghijklmnopqrstuvwx";
  await w.call("PUT", "/api/ia/anthropic", { key });
  await w.call("PUT", "/api/canales/telegram", { enabled: true, kinds: ["sistema"], public: { chatId: "42" }, secret: token });
  const all = await Promise.all(["estado", "ia", "canales", "auditoria", "avisos", "iq/demo/sesiones", "ajustes"].map((r) => w.call("GET", "/api/" + r)));
  const disk = ["bradtrade.db", "bradtrade.db-wal"].map((f) => path.join(w.dir, f)).filter(existsSync).map((f) => readFileSync(f, "latin1")).join("");
  for (const secret of [SSID.demo, key, token, "70001234"]) assert.ok(!all.some((r) => r.text.includes(secret)), "expuesto en la interfaz: " + secret.slice(0, 8));
  for (const secret of [SSID.demo, key, token]) assert.ok(!disk.includes(secret), "en claro en el disco: " + secret.slice(0, 8));
});

test("otra cuenta no reemplaza en silencio y desconectar borra la sesión", async (t) => {
  const w = await world(t);
  await w.connect("demo", SSID.other);
  assert.ok(w.brad.db.auditList().some((a) => a.action === "Cambió la cuenta de IQ Option"));
  assert.equal((await w.call("POST", "/api/iq/demo/desconectar")).status, 200);
  assert.equal(w.brad.brokers.demo.status().savedAt, null);
  assert.equal(w.brad.db.get("SELECT 1 FROM secrets WHERE name='iq.sesion.demo'"), undefined);
});

test("inicio de sesión por ventana con un navegador real", { skip: findBrowser() ? false : "no hay Chrome ni Edge" }, async (t) => {
  const w = await world(t, { connect: false, options: { loginArgs: ["--headless=new"] } });
  assert.equal((await w.call("POST", "/api/iq/demo/ventana")).status, 200);
  await until(() => w.brad.brokers.demo.ready(), "conexión por ventana", 30_000);
  assert.equal(w.brad.brokers.demo.status().accountVerified, true);
});

test("agentes: el supervisor reparte, usan datos reales y no ven la sesión", async (t) => {
  const w = await world(t);
  assert.equal((await w.call("POST", "/api/agentes/riesgo/ejecutar")).status, 409, "sin IA lo dice");
  await w.call("PUT", "/api/ia/otro", { url: w.fake.base + "/v1", key: "clave-de-prueba-0001", fast: "agil", strong: "potente", priceIn: 1, priceOut: 2 });
  assert.deepEqual((await w.call("GET", "/api/ia/otro/modelos")).body, ["agil", "potente"]);
  assert.deepEqual((await w.call("POST", "/api/ia/otro/probar")).body.tools, true);
  const r = await w.call("POST", "/api/agentes/preguntar", { question: "¿Cómo está la exposición?" });
  assert.deepEqual([r.body.agent, r.body.how, r.body.run.output, r.body.run.model], ["riesgo", "elegido por el supervisor", "Informe de prueba.", "potente"]);
  assert.ok(r.body.run.cost > 0);
  assert.equal(w.fake.state.ai.find((b) => b.tools?.[0].function.name === "elegir")!.model, "agil", "tarea corta: modelo ágil");
  assert.ok(w.fake.state.ai.some((b) => b.messages.some((m: { role: string; content: string }) => m.role === "tool" && m.content.includes("limites"))));
  const sent = JSON.stringify(w.fake.state.ai);
  assert.match(sent, /robotAhora/, "quien responde sabe qué hace el robot");
  for (const secret of [SSID.demo, "clave-de-prueba-0001", w.brad.key]) assert.ok(!sent.includes(secret));

  w.fake.state.aiStatus = 401;
  const bad = await w.call("POST", "/api/agentes/riesgo/ejecutar");
  assert.equal(bad.status, 502);
  assert.match(bad.body.error, /rechazó la clave/);
  assert.equal(w.brad.ai.runs()[0].ok, false, "el fallo queda en el historial");
  assert.equal((await w.call("PUT", "/api/agentes/mercado", { ...w.brad.agents.list()[0].config, tools: ["proponer"] })).status, 400, "herramienta ajena");
});

test("un agente solo puede dejar propuestas, y ni eso en modo manual", async (t) => {
  const w = await world(t);
  await w.call("PUT", "/api/ia/otro", { url: w.fake.base + "/v1", fast: "agil", strong: "potente" });
  const c = w.brad.agents.list().find((a) => a.id === "ejecucion")!.config;
  await w.call("PUT", "/api/agentes/ejecucion", { ...c, tools: ["proponer"] });
  await w.call("POST", "/api/agentes/ejecucion/ejecutar", { task: "Propón una compra" });
  assert.equal(w.brad.engine.list("demo").length, 0);
  await w.call("PUT", "/api/robot/modo", { mode: "autonomo" });
  await w.call("POST", "/api/agentes/ejecucion/ejecutar", { task: "Propón una compra" });
  assert.deepEqual(w.brad.engine.list("demo").map((o) => [o.origin, o.status]), [["ia", "propuesta"]]);
  assert.equal(w.fake.state.orders.length, 0);
});

test("avisos: llegan a Telegram, no se repiten y se marcan leídos", async (t) => {
  const w = await world(t, { connect: false });
  assert.equal((await w.call("PUT", "/api/canales/telegram", { enabled: true, kinds: ["sistema"], public: { chatId: "42" }, secret: "corto" })).status, 400);
  await w.call("PUT", "/api/canales/telegram", { enabled: true, kinds: ["sistema"], public: { chatId: "42" }, secret: "123:abcdefghijklmnopqrstuvwx" });
  for (let i = 0; i < 2; i++) w.brad.notices.add({ kind: "sistema", title: "Hola", dedupe: "x" });
  w.brad.notices.add({ kind: "mercado", title: "Este no se envía" });
  await until(() => w.fake.state.telegram.length > 0, "mensaje");
  assert.deepEqual(w.fake.state.telegram.map((m) => [m.chat_id, m.text]), [["42", "BradTrade · Hola"]]);
  assert.equal(w.brad.notices.unread(), 2);
  await w.call("POST", "/api/avisos/leidos");
  assert.equal(w.brad.notices.unread(), 0);
});

test("sin IQ Option hay análisis y pruebas con datos públicos, pero no órdenes", async (t) => {
  const w = await world(t, { connect: false });
  await w.brad.hub.refresh(true);
  assert.deepEqual(w.brad.hub.instruments().map((i) => i.id), ["pub:BTCUSDT"]);
  await w.call("POST", "/api/mercado/escanear");
  const [row] = w.brad.scanner.rows();
  assert.equal(row.error, null);
  assert.equal(row.checks.length, 7);
  const [s] = w.brad.strategies.list();
  const input = { strategyId: s.id, instrumentId: "pub:BTCUSDT", candles: 1500, model: "opcion", payout: 0.85, amount: 10, capital: 1000, slippageBps: 1, commissionBps: 0, stopAtr: 0, takeAtr: 0 };
  const b = await w.call("POST", "/api/pruebas", input);
  assert.equal(b.status, 200, b.text);
  assert.equal(b.body.candles, 1500);
  assert.ok(b.body.all.trades > 0);
  assert.equal((await w.call("GET", "/api/pruebas/" + b.body.id)).body.cutAt, b.body.cutAt);
  assert.ok((await w.call("POST", "/api/pruebas/optimizar", input)).body.length > 1);
  assert.equal((await w.order({ instrumentId: "pub:BTCUSDT" })).body.status, "rechazada");
  const n = await w.call("GET", "/api/noticias");
  assert.equal(n.body.items[0].title, "Fed holds rates & dollar rises");
  assert.match(n.body.sources.find((x: { name: string }) => x.name === "Caída").error, /503/);
});

test("los datos dañados del navegador se rechazan con un mensaje claro", async (t) => {
  const w = await world(t, { connect: false });
  for (const [m, url, body] of [["POST", "/api/ordenes", {}], ["PUT", "/api/riesgo/demo", { amount: -1 }], ["PUT", "/api/ajustes", { scanSeconds: 1 }], ["GET", "/api/riesgo/otro", undefined], ["POST", "/api/mercado/favorito", { id: "'; DROP TABLE orders", on: true }]] as const) {
    const r = await w.call(m, url, body);
    assert.equal(r.status, 400, url);
    assert.match(r.body.error, /no válidos/);
  }
  assert.equal((await w.call("GET", "/api/nada")).status, 404);
});

test("arranque: puerto ocupado, copia diaria, apagado con llave y puesta en marcha única", async (t) => {
  const stops: (() => Promise<void>)[] = [];
  t.after(() => Promise.all(stops.map((f) => f()))); // antes de que se borren las carpetas
  const a = await world(t, { connect: false });
  const b = await world(t, { connect: false });
  await Promise.all([a.close(), b.close()]);
  const opts = { masterKey: Buffer.alloc(32, 7), manual: true };
  const one = await start(a.config, opts);
  const port = Number(new URL(one.url).port);
  const two = await start({ ...b.config, port }, opts);
  stops.push(one.stop, two.stop);
  assert.notEqual(two.url, one.url, "usa otro puerto y no cierra el ajeno");
  assert.ok((await fetch(one.url + "/api/salud")).ok);
  const r = await runningInstance(a.dir);
  assert.equal(r!.url, one.url);
  assert.equal(await control({ ...r!, controlToken: "mala" }, "abrir"), false);
  one.brad.backup.daily();
  one.brad.backup.daily();
  assert.equal(one.brad.backup.state().list.length, 1);
  await one.stop();
  assert.equal(existsSync(runtimeFile(a.dir)), false);
  assert.equal(await runningInstance(a.dir), null);
});

test("la configuración se puede cambiar por variables", () => {
  assert.equal(loadConfig({ BRADTRADE_PORT: "5000", BRADTRADE_OPEN_BROWSER: "0" }).port, 5000);
  assert.throws(() => loadConfig({ BRADTRADE_PORT: "x" }), /puerto/);
});
