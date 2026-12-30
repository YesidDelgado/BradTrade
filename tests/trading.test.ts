import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import type { AutonomyMode, RiskConfig } from "../shared/types.ts";
import { DEMO_BALANCE, REAL_BALANCE, SSID, startFake, until, world } from "./fake.ts";

type World = Awaited<ReturnType<typeof world>>;
const failed = (o: { risk: { rule: string; ok: boolean }[] }) => o.risk.filter((r) => !r.ok).map((r) => r.rule);
const limits = (w: World, env: "demo" | "real", x: Partial<RiskConfig>) => w.call("PUT", "/api/riesgo/" + env, { ...w.brad.risk.config(env), ...x });
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "23:59" };

test("conecta, comprueba el tipo de cuenta y lee instrumentos y velas", async (t) => {
  const w = await world(t);
  const s = w.brad.brokers.demo.status();
  assert.deepEqual([s.state, s.accountVerified, s.balance, s.currency, s.user!.idMask], ["conectado", true, 10_000, "USD", "…1234"]);
  const list = w.brad.hub.instruments();
  const eur = list.find((i) => i.id === "iq:1")!;
  assert.deepEqual(eur.modes.map((m) => [m.kind, m.executable]), [["turbo", true], ["binary", true], ["digital", true], ["forex", false]]);
  assert.equal(eur.modes[0].payout, 0.85);
  assert.equal(list.find((i) => i.id === "iq:5")!.open, false);
  const c = await w.brad.hub.candles("iq:1", 60, 100);
  assert.equal(c.closed.length, 100);
  const d = await w.call<{ label: string; ok: boolean; detail: string }[]>("POST", "/api/iq/demo/diagnostico");
  assert.deepEqual(d.body.filter((x) => !x.ok), []);
});

test("una orden DEMO usa el saldo de práctica, se confirma, se cierra y no se repite", async (t) => {
  const w = await world(t);
  const key = crypto.randomUUID();
  const r = await w.order({ key });
  assert.equal(r.body.status, "abierta", r.text);
  assert.equal(w.fake.state.orders.length, 1);
  assert.deepEqual([w.fake.state.orders[0].user_balance_id, w.fake.state.orders[0].direction, w.fake.state.orders[0].option_type_id], [DEMO_BALANCE, "call", 3]);
  assert.equal((await w.order({ key })).status, 409, "misma clave: no se envía dos veces");
  assert.deepEqual(failed((await w.order()).body), ["Sin duplicados"]);
  assert.equal(w.fake.state.orders.length, 1);
  assert.equal(w.brad.account.verified().length, 0, "abierta no basta para darla por comprobada");
  w.fake.finish(Number(r.body.brokerId), true);
  await until(async () => (await w.get(r.body.id)).status === "cerrada", "cierre");
  const o = await w.get(r.body.id);
  assert.deepEqual([o.result, o.pnl], ["ganada", 0.85]);
  assert.deepEqual(w.brad.account.verified().map((v) => v.kind), ["turbo"]);
  const p = await w.call("GET", "/api/rendimiento?env=demo");
  assert.deepEqual([p.body.metrics.trades, p.body.metrics.net], [1, 0.85]);
});

test("al abrir y al cerrar una operación llega un mensaje a Telegram", async (t) => {
  const w = await world(t);
  await w.call("PUT", "/api/canales/telegram", { enabled: true, kinds: ["operacion", "resultado"], public: { chatId: "42" }, secret: "123:abcdefghijklmnopqrstuvwx" });
  const texts = () => w.fake.state.telegram.map((m) => String(m.text));
  const r = await w.order();
  assert.equal(r.body.status, "abierta", r.text);
  await until(() => texts().length === 1, "mensaje de apertura");
  assert.match(texts()[0], /^BradTrade · Operación ejecutada: compra de /);
  w.fake.finish(Number(r.body.brokerId), true);
  await until(() => texts().length === 2, "mensaje de cierre");
  assert.match(texts()[1], /^BradTrade · Ganancia en .+: \+0[.,]85 USD\nDEMO/);
});

test("digital: lee el pago, confirma y cierra por el portafolio", async (t) => {
  const w = await world(t);
  const r = await w.order({ mode: "digital", minutes: 5, direction: "baja" });
  assert.equal(r.body.status, "abierta", r.text);
  assert.equal(r.body.payout, 0.85);
  assert.match(w.fake.state.orders[0].instrument_id, /^do1A\d{8}D\d{6}T5MPSPT$/);
  w.fake.finish(Number(r.body.brokerId), false);
  await until(async () => (await w.get(r.body.id)).status === "cerrada", "cierre");
  assert.equal((await w.get(r.body.id)).pnl, -1);
  await limits(w, "demo", { cooldownMin: 5 });
  assert.deepEqual(failed((await w.order({ instrumentId: "iq:76" })).body), ["Pausa tras pérdida"], "tras perder hay pausa y el monto no crece");
});

test("si el aviso de cierre no llega, el resultado se busca leyendo", async (t) => {
  const w = await world(t);
  const r = await w.order();
  w.fake.finish(Number(r.body.brokerId), true, false);
  assert.equal((await w.get(r.body.id)).status, "abierta");
  const v = await w.call("POST", "/api/ordenes/" + r.body.id + "/verificar");
  assert.equal(v.body.status, "cerrada");
});

test("orden sin respuesta: queda incierta, bloquea nuevas y nunca se reenvía", async (t) => {
  const w = await world(t);
  w.fake.state.order = "corta-y-ejecuta";
  const r = await w.order();
  assert.equal(r.body.status, "incierta");
  await until(() => w.brad.brokers.demo.ready(), "reconexión");
  await w.brad.hub.refresh(true);
  const next = await w.order({ instrumentId: "iq:76" });
  assert.deepEqual(failed(next.body), ["Sin operaciones inciertas"]);
  const v = await w.call("POST", "/api/ordenes/" + r.body.id + "/verificar");
  assert.equal(v.body.status, "abierta", "la encontró en IQ Option");
  assert.equal(w.fake.state.orders.length, 1, "una sola orden enviada");
});

test("orden que no llegó: sigue incierta el primer minuto y luego se descarta", async (t) => {
  const w = await world(t);
  w.fake.state.order = "corta";
  const r = await w.order();
  await until(() => w.brad.brokers.demo.ready(), "reconexión");
  assert.equal((await w.call("POST", "/api/ordenes/" + r.body.id + "/verificar")).body.status, "incierta");
  w.brad.db.run("UPDATE orders SET sent_at=? WHERE id=?", new Date(Date.now() - 61_000).toISOString(), r.body.id);
  w.fake.state.open = [];
  await w.brad.engine.sweep();
  assert.equal((await w.get(r.body.id)).status, "fallida");
  assert.equal(w.fake.state.orders.length, 1);
});

test("rechazo del bróker, respuesta sin número y silencio se distinguen", async (t) => {
  const w = await world(t);
  w.fake.state.order = "rechaza";
  const a = await w.order();
  assert.equal(a.body.status, "fallida");
  assert.match(a.body.message!, /suspended/);
  w.fake.state.order = "sin-numero";
  const b = await w.order();
  assert.equal(b.body.status, "incierta");
  await w.call("POST", "/api/ordenes/" + b.body.id + "/resolver", { executed: false });
  w.fake.state.order = "calla";
  const at = Date.now();
  const c = await w.order();
  assert.equal(c.body.status, "incierta");
  assert.ok(Date.now() - at >= 7_500, "espera antes de darla por incierta");
});

test("sesión vencida: avisa, no opera y no insiste", async (t) => {
  const w = await world(t);
  w.fake.state.sessions.delete(SSID.demo);
  w.fake.drop();
  await until(() => w.brad.brokers.demo.status().state === "vencida", "sesión vencida");
  assert.ok(w.brad.notices.list().some((n) => n.kind === "sesion" && n.level === "critico"));
  const r = await w.order();
  assert.ok(failed(r.body).includes("Conexión"));
  assert.equal(w.fake.state.orders.length, 0);
});

test("caída de red: reintenta, avisa y vuelve sola", async (t) => {
  const w = await world(t);
  w.fake.state.paused = true;
  w.fake.drop();
  await until(() => w.brad.notices.list().some((n) => n.kind === "conexion"), "aviso de caída");
  assert.equal(w.brad.brokers.demo.status().accountVerified, false);
  w.fake.state.paused = false;
  await until(() => w.brad.brokers.demo.ready(), "reconexión");
  assert.equal(w.brad.brokers.demo.status().reconnects, 1);
});

test("sin saldo del tipo correcto o con respuestas inválidas no conecta", async (t) => {
  const w = await world(t, { connect: false });
  w.fake.state.balances = [{ id: REAL_BALANCE, type: 1, amount: 5, currency: "USD" }];
  const only = await w.call("POST", "/api/iq/demo/pegar", { text: SSID.demo });
  assert.deepEqual([only.status, only.body.error], [502, "La cuenta no tiene saldo DEMO."]);
  w.fake.state.balances = { roto: true };
  assert.notEqual((await w.call("POST", "/api/iq/demo/pegar", { text: SSID.demo })).status, 200);
  assert.equal(w.brad.brokers.demo.ready(), false);
  assert.match((await w.call("POST", "/api/iq/demo/pegar", { text: "sesion-inventada-000000" })).body.error, /no reconoce/);
});

test("velas dañadas no se guardan ni permiten operar", async (t) => {
  const w = await world(t);
  w.fake.state.candlesBroken = true;
  const r = await w.order();
  assert.ok(failed(r.body).includes("Datos al día"));
  assert.equal(Number(w.brad.db.get("SELECT count(*) n FROM candles")!.n), 0);
});

test("DEMO y REAL no se cruzan y REAL exige cada paso", async (t) => {
  const w = await world(t);
  assert.equal((await w.order({ env: "real" })).status, 409);
  assert.equal((await w.call("POST", "/api/cuenta/entorno", { env: "real" })).status, 400, "falta la frase");
  const o = await w.order();
  w.fake.finish(Number(o.body.brokerId), true);
  await until(async () => (await w.get(o.body.id)).status === "cerrada", "cierre");

  await w.connect("real");
  await w.call("POST", "/api/cuenta/entorno", { env: "real", confirm: "OPERAR EN REAL" });
  assert.equal(w.brad.account.env(), "real");
  assert.equal((await w.order({ instrumentId: "iq:76" })).status, 409, "una orden DEMO no sale con REAL activo");
  assert.equal((await w.order({ env: "real" })).status, 409, "REAL sigue bloqueada");
  const early = await w.call("POST", "/api/cuenta/real/habilitar", { confirm: "OPERAR EN REAL" });
  assert.equal(early.status, 409);
  assert.match(early.body.error, /límites/);
  assert.equal((await limits(w, "real", { ...ALWAYS, newsMin: 0 })).status, 200);
  assert.equal((await w.call("POST", "/api/cuenta/real/habilitar", { confirm: "operar" })).status, 400);
  assert.equal((await w.call("POST", "/api/cuenta/real/habilitar", { confirm: "OPERAR EN REAL" })).status, 200);
  assert.equal((await w.order({ env: "real", mode: "digital", minutes: 5 })).status, 409, "digital no se ha comprobado en DEMO");
  await w.brad.hub.refresh(true);
  const r = await w.order({ env: "real" });
  assert.equal(r.body.status, "abierta", r.text);
  assert.equal(w.fake.state.orders.at(-1)!.user_balance_id, REAL_BALANCE);
  assert.equal(w.fake.state.orders.filter((x) => x.user_balance_id === REAL_BALANCE).length, 1);
  // El conector mismo rechaza una orden del otro entorno, aunque alguien se salte lo anterior.
  await assert.rejects(w.brad.brokers.real.placeOrder({ env: "demo", kind: "turbo", instrumentId: "iq:1", direction: "alza", amount: 1, durationSec: 60, guard() {} }), /bloqueada/);
  await w.call("POST", "/api/cuenta/entorno", { env: "demo" });
  assert.equal(w.brad.account.armed(), false, "cambiar de entorno bloquea REAL");
});

test("la parada de emergencia frena todo y sobrevive a un reinicio", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "bradtrade-prueba-"));
  const fake = await startFake();
  const w = await world(t, { dir, fake });
  await w.call("POST", "/api/robot/emergencia");
  const r = await w.order();
  assert.ok(failed(r.body).includes("Parada de emergencia"));
  // Una orden que se quedó a medio enviar.
  w.brad.db.run("UPDATE orders SET status='enviando', sent_at=created_at WHERE id=?", r.body.id);
  await w.close();

  const again = await world(t, { dir, fake, connect: false });
  t.after(async () => {
    await fake.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  assert.equal(again.brad.engine.emergency(), true);
  assert.equal((await again.get(r.body.id)).status, "incierta", "no se da por fallida ni se reenvía");
  assert.equal(again.brad.account.env(), "demo");
  assert.equal(again.brad.account.armed(), false);
  await Promise.all([again.brad.run()]);
  assert.ok(again.brad.brokers.demo.ready(), "la sesión guardada vuelve a servir");
  await again.call("POST", "/api/robot/rearmar");
  assert.equal(again.brad.engine.emergency(), false);
  assert.equal(fake.state.orders.length, 0);
});

test("cada límite de riesgo bloquea por su cuenta", async (t) => {
  const w = await world(t);
  const only = async (x: Partial<RiskConfig>, rule: string, order = {}) => {
    const before = w.brad.risk.config("demo");
    assert.equal((await limits(w, "demo", x)).status, 200);
    const r = await w.order(order);
    assert.ok(failed(r.body).includes(rule), rule + ": " + failed(r.body));
    await limits(w, "demo", before);
  };
  await only({ minPayout: 0.9 }, "Pago mínimo");
  await only({ days: [] }, "Horario");
  await only({ instruments: ["iq:76"] }, "Instrumento permitido");
  await only({}, "Exposición", { amount: 11 });
  await only({ maxExposure: 1000, maxDailyLoss: 20 }, "Pérdida diaria", { amount: 21 });
  await only({ maxExposure: 5000, maxDailyLoss: 5000 }, "Capital máximo", { amount: 1001 });
  await only({ maxExposure: 50_000, maxDailyLoss: 50_000, maxCapital: 50_000 }, "Saldo", { amount: 10_001 });
  await only({}, "Monto válido", { amount: 0.5 });
  await only({}, "Mercado abierto", { instrumentId: "iq:5" });
  assert.equal((await limits(w, "demo", { amount: 50 })).status, 400, "un límite incoherente no se guarda");
  assert.equal(w.fake.state.orders.length, 0);
  const x = await w.brad.engine.context("demo", "iq:1", "turbo", 60, false);
  const c = { env: "demo" as const, instrumentId: "iq:1", symbol: "EURUSD", mode: "turbo" as const, direction: "alza" as const, amount: 1, strategyId: null, strategyVersion: null, auto: false };
  const rules = (y: Partial<typeof x>) => failed({ risk: w.brad.risk.evaluate(c, { ...x, ...y }).checks });
  assert.deepEqual(rules({}), []);
  assert.deepEqual(rules({ latencyMs: 5000 }), ["Latencia"]);
  assert.deepEqual(rules({ quoteAt: Date.now() - 60_000 }), ["Datos al día"]);
  assert.deepEqual(rules({ quoteAt: null }), ["Datos al día"]);
  assert.deepEqual(rules({ payout: null }), ["Pago mínimo"]);
  assert.deepEqual(rules({ balance: null }), ["Saldo"]);
  assert.deepEqual(rules({ accountVerified: false }), ["Conexión"]);
  assert.deepEqual(rules({ listAgeMs: 999_999 }), ["Mercado abierto"]);
  assert.deepEqual(rules({ eventsFresh: false }), ["Noticias de alto impacto"]);
  assert.deepEqual(rules({ events: [{ title: "Empleo", currency: "USD", at: new Date().toISOString(), impact: "alto", forecast: "", previous: "" }] }), ["Noticias de alto impacto"]);
});

test("el saldo se lee al abrir y al cerrar, y una lectura perdida no corta la conexión", async (t) => {
  const w = await world(t);
  const balance = () => w.brad.brokers.demo.status().balance;
  const first = w.brad.brokers.demo.status().balanceAt!;
  const o = await w.order();
  await until(() => balance() === 9_999, "saldo tras abrir", 1_500);
  w.fake.finish(Number(o.body.brokerId), true);
  await until(() => balance() === 10_000.85, "saldo tras cerrar", 1_500);
  assert.ok(w.brad.brokers.demo.status().balanceAt! > first);
  assert.equal((await w.call("GET", "/api/estado")).body.brokers.demo.balance, 10_000.85);
  assert.equal(w.brad.brokers.demo.status().reconnects, 0);
});

test("una operación automática exige la duración probada y no repite divisa", async (t) => {
  const w = await world(t);
  const x = await w.brad.engine.context("demo", "iq:1", "turbo", 60, true);
  const [s] = w.brad.strategies.list();
  const c = { env: "demo" as const, instrumentId: "iq:1", symbol: "EURUSD", mode: "turbo" as const, direction: "alza" as const, amount: 1, strategyId: s.id, strategyVersion: 1, auto: true };
  const rules = (y: object, z: object = {}) => failed({ risk: w.brad.risk.evaluate({ ...c, ...z }, { ...x, ...y }).checks });
  assert.deepEqual(rules({}), []);
  assert.deepEqual(rules({ onTime: false }), ["Duración exacta"]);
  assert.deepEqual(rules({ instrument: { ...x.instrument!, otc: true } }), ["Sin OTC"], "el robot no opera OTC");
  assert.deepEqual(rules({ instrument: { ...x.instrument!, otc: true } }, { strategyId: null, auto: false }), [], "a mano decide la persona");
  assert.deepEqual(rules({ onTime: false }, { strategyId: null, auto: false }), [], "a mano decide la persona");
  assert.equal((await w.order({ instrumentId: "iq:76" })).body.status, "abierta"); // GBPUSD-OTC
  assert.deepEqual(rules({}), ["Sin apuestas repetidas"], "comparte el dólar");
  assert.deepEqual(rules({}, { symbol: "EURJPY" }), []);
});

/** Robot con una ruptura en la última vela cerrada, tres segundos después del cierre. */
async function robot(t: TestContext, mode: AutonomyMode, before?: (w: World) => Promise<unknown>) {
  const fake = await startFake();
  const minute = Math.ceil(Date.now() / 60_000) * 60_000;
  fake.state.offset = minute + 3_000 - Date.now();
  fake.state.breakout = minute / 1000 - 60;
  const w = await world(t, { fake });
  t.after(() => fake.close());
  const s = await w.call("POST", "/api/estrategias", { name: "Ruptura", kind: "rupturas", params: {}, timeframe: 60, instruments: ["iq:1"], direction: "ambas", minConfirm: 0, holdCandles: 1, mode: "turbo" });
  assert.equal(s.status, 200, s.text);
  await w.call("POST", "/api/estrategias/" + s.body.id + "/activar", { env: "demo", on: true });
  await w.call("PUT", "/api/robot/modo", { mode });
  await before?.({ ...w });
  assert.equal((await w.call("POST", "/api/robot/iniciar")).status, 200);
  const turn = async () => {
    w.brad.robot.tick();
    await w.brad.robot.idle();
  };
  await turn();
  return { ...w, strategy: s.body.id as number, turn, signals: () => w.brad.robot.signals("demo") };
}

test("robot autónomo: una señal, una orden, y nada nuevo en la misma vela", async (t) => {
  const w = await robot(t, "autonomo");
  assert.deepEqual(w.signals().map((s) => [s.direction, s.outcome]), [["alza", "Ejecutada"]]);
  await w.turn();
  await w.turn();
  assert.equal(w.signals().length, 1);
  assert.equal(w.fake.state.orders.length, 1);
  assert.equal(w.fake.state.orders[0].price, 1);
  const o = w.brad.engine.list("demo")[0];
  assert.deepEqual([o.origin, o.strategyName, o.durationSec], ["robot", "Ruptura", 60]);
});

test("robot manual solo muestra; semiautónomo exige listas autorizadas", async (t) => {
  const a = await robot(t, "manual");
  assert.match(a.signals()[0].outcome, /modo manual/);
  const b = await robot(t, "semiautonomo");
  assert.match(b.signals()[0].outcome, /Instrumento permitido.*Estrategia autorizada/);
  assert.equal(a.fake.state.orders.length + b.fake.state.orders.length, 0);
});

test("robot asistido propone y solo la persona aprueba", async (t) => {
  const w = await robot(t, "asistido");
  const o = w.brad.engine.pending("demo")[0];
  assert.equal(o.status, "propuesta");
  assert.equal(w.fake.state.orders.length, 0);
  const r = await w.call("POST", "/api/ordenes/" + o.id + "/aprobar");
  assert.equal(r.body.status, "abierta", r.text);
  assert.equal((await w.call("POST", "/api/ordenes/" + o.id + "/aprobar")).status, 409);
  assert.equal(w.fake.state.orders.length, 1);
});

test("la IA puede vetar, pero si falla el robot sigue", async (t) => {
  const ai = (status: number) => async (w: World) => {
    w.fake.state.veto = true;
    w.fake.state.aiStatus = status;
    await w.call("PUT", "/api/ia/otro", { url: w.fake.base + "/v1", fast: "agil", strong: "potente" });
    await w.call("PUT", "/api/ajustes", { ...w.brad.db.settings(), aiVeto: true });
  };
  const a = await robot(t, "autonomo", ai(200));
  assert.equal(a.signals()[0].outcome, "La IA la descartó: Evento cercano");
  assert.equal(a.fake.state.orders.length, 0);
  const b = await robot(t, "autonomo", ai(401));
  assert.equal(b.signals()[0].outcome, "Ejecutada");
});

test("en la práctica la IA deja su opinión, pero no frena la operación", async (t) => {
  const w = await robot(t, "autonomo", async (x: World) => {
    x.fake.state.veto = true;
    x.fake.state.aiStatus = 200;
    await x.call("PUT", "/api/ia/otro", { url: x.fake.base + "/v1", fast: "agil", strong: "potente" });
    x.brad.db.run("UPDATE strategies SET origin='laboratorio' WHERE json_extract(data,'$.name')='Ruptura'");
    x.brad.db.run("INSERT INTO lab_trials(strategy_id,signature,status,study,reason,started_at) SELECT id,'practica','en-prueba','{\"practice\":true}','','2026-01-01' FROM strategies WHERE json_extract(data,'$.name')='Ruptura'");
  });
  const s = w.signals()[0];
  assert.deepEqual([s.outcome, s.ai, s.aiWhy], ["Ejecutada", "pasar", "Evento cercano"]);
  assert.equal(w.fake.state.orders.length, 1);
});

const practice = async (x: World) => {
  x.fake.state.veto = true;
  x.fake.state.aiStatus = 200;
  await x.call("PUT", "/api/ia/otro", { url: x.fake.base + "/v1", fast: "agil", strong: "potente" });
  x.brad.db.run("UPDATE strategies SET origin='laboratorio' WHERE json_extract(data,'$.name')='Ruptura'");
  x.brad.db.run("INSERT INTO lab_trials(strategy_id,signature,status,study,reason,started_at) SELECT id,'practica','en-prueba','{\"practice\":true}','','2026-01-01' FROM strategies WHERE json_extract(data,'$.name')='Ruptura'");
};

test("con muchas señales a la vez la práctica llena el límite de la persona, sin pasarlo ni repetir divisa", async (t) => {
  const w = await robot(t, "autonomo", async (x) => {
    await practice(x);
    // Siete comparten el euro: solo cabe una. Las otras dos completan los tres lugares, aunque queden fuera de la consulta a la IA.
    x.fake.state.more = { 21: "EURSEK", 22: "EURNOK", 23: "EURTRY", 24: "EURPLN", 25: "EURHUF", 26: "EURCZK", 27: "GBPJPY", 28: "AUDCAD" };
    await x.brad.hub.refresh(true);
    x.brad.db.run("UPDATE strategies SET data=json_set(data,'$.instruments',json('[\"iq:1\",\"iq:21\",\"iq:22\",\"iq:23\",\"iq:24\",\"iq:25\",\"iq:26\",\"iq:27\",\"iq:28\"]')) WHERE json_extract(data,'$.name')='Ruptura'");
  });
  const s = w.signals();
  assert.equal(s.length, 9);
  const done = s.filter((x) => x.outcome === "Ejecutada").map((x) => x.symbol);
  assert.equal(done.length, 3, s.map((x) => x.symbol + ": " + x.outcome).join("; "));
  assert.ok(done.includes("GBPJPY") && done.includes("AUDCAD"));
  assert.equal(w.fake.state.orders.length, 3);
  assert.equal(w.brad.risk.usage("demo").open, w.brad.risk.config("demo").maxOpen);
  assert.ok(s.every((x) => /^Ejecutada$|Sin apuestas repetidas|ya usa todo tu límite/.test(x.outcome)));
});

test("si la IA tarda, la práctica no pierde la entrada y la opinión se anota después", async (t) => {
  const w = await robot(t, "autonomo", async (x) => {
    await practice(x);
    x.fake.state.aiWait = 6_300;
  });
  const [s] = w.signals();
  assert.deepEqual([s.outcome, s.ai], ["Ejecutada", "pasar"]);
  const o = w.brad.engine.list("demo")[0];
  assert.ok(Date.parse(o.createdAt) - Date.parse(s.createdAt) < 6_000, "salió antes de que la IA respondiera");
});

test("en DEMO la IA opina sobre las reglas del robot sin frenarlas, y se mide cómo le va", async (t) => {
  const own = async (w: World) => {
    w.fake.state.veto = true;
    w.fake.state.aiStatus = 200;
    await w.call("PUT", "/api/ia/otro", { url: w.fake.base + "/v1", fast: "agil", strong: "potente" });
    w.brad.db.run("UPDATE strategies SET origin='laboratorio' WHERE json_extract(data,'$.name')='Ruptura'");
  };
  const a = await robot(t, "autonomo", own);
  assert.equal(a.brad.db.settings().aiVeto, false);
  const s = a.signals()[0];
  assert.deepEqual([s.outcome, s.ai, s.aiWhy, s.shadow], ["Ejecutada", "pasar", "Evento cercano", null]);
  assert.equal(a.fake.state.orders.length, 1);
  // Pasada la duración, se anota cómo habría terminado.
  a.fake.state.offset += 180_000;
  const until = s.candleT + 60 * 2 + 5;
  for (let i = 0; i < 80 && a.brad.hub.clock("iq:1") <= until; i++) await new Promise((r) => setTimeout(r, 100)); // llega la hora nueva del bróker
  await a.brad.robot.settle();
  assert.notEqual(a.signals()[0].shadow, null);
  const m = (await a.call("GET", "/api/mercados")).body;
  assert.equal(m.ai.pass.n, 1);
  assert.ok(m.rows.length > 0 && !m.rows.some((r: { symbol: string }) => /OTC/.test(r.symbol)), "la pantalla de mercados no trae OTC");
});

test("en REAL opera la versión autorizada aunque la estrategia cambie", async (t) => {
  const w = await world(t, { connect: false });
  const [s] = w.brad.strategies.list();
  assert.equal((await w.call("POST", "/api/estrategias/" + s.id + "/activar", { env: "real", on: true })).status, 409);
  await w.call("POST", "/api/estrategias/" + s.id + "/autorizar", { version: 1 });
  await w.call("POST", "/api/estrategias/" + s.id + "/activar", { env: "real", on: true });
  const { id: _i, version: _v, activeDemo: _d, activeReal: _r, realVersion: _w, createdAt: _c, updatedAt: _u, ...data } = s;
  assert.equal((await w.call("PUT", "/api/estrategias/" + s.id, { ...data, params: { ...data.params, rapida: 12 } })).body.version, 2);
  const [active] = w.brad.strategies.active("real");
  assert.deepEqual([active.version, active.params.rapida], [1, 9]);
  assert.equal((await w.call("PUT", "/api/estrategias/" + s.id, { ...data, holdCandles: 7 })).status, 400, "35 min no existe en digital");
  assert.equal((await w.call("DELETE", "/api/estrategias/" + s.id)).status, 409, "activa: no se elimina");
});

test("un resultado imposible no se anota: la operación sigue abierta hasta leer el bueno", async (t) => {
  const w = await world(t);
  const o = await w.order();
  const i = w.fake.state.open.findIndex((x) => x.id === Number(o.body.brokerId));
  w.fake.state.open[i].amount = 500; // el cierre llegará con otro monto
  w.fake.finish(Number(o.body.brokerId), false);
  await until(() => w.brad.db.get("SELECT 1 FROM audit WHERE action LIKE 'Descartó un resultado imposible%'"), "aviso");
  assert.deepEqual([w.brad.engine.get(o.body.id).status, w.brad.engine.get(o.body.id).pnl], ["abierta", null]);
});

test("los resultados de miles de operaciones no frenan el servidor", async (t) => {
  const w = await world(t);
  w.brad.db.run("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3000) INSERT INTO orders(key,env,origin,status,instrument_id,symbol,mode,direction,amount,currency,payout,duration,reason,risk,result,pnl,created_at,opened_at,closed_at) SELECT 'm'||i,'demo','robot','cerrada','iq:1','EURUSD','turbo','alza',1,'USD',0.85,300,'','[]',iif(i%2,'ganada','perdida'),iif(i%2,0.85,-1),strftime('%Y-%m-%dT%H:%M:%fZ',1780000000+i*600,'unixepoch'),strftime('%Y-%m-%dT%H:%M:%fZ',1780000000+i*600,'unixepoch'),strftime('%Y-%m-%dT%H:%M:%fZ',1780000300+i*600,'unixepoch') FROM n");
  const start = Date.now();
  const r = await w.call("GET", "/api/rendimiento?env=demo");
  assert.equal(r.body.metrics.trades, 3000);
  assert.ok(Date.now() - start < 1_500, "tardó " + (Date.now() - start) + " ms");
});
