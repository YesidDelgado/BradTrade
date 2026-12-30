import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, mix, TEAM, TRIAL } from "../server/lab/lab.ts";
import { catalogue, CORE, pack, recheck, segment, signature, steady, study, unpack, validIdea, type Series } from "../server/lab/study.ts";
import { aligned } from "../shared/options.ts";
import { wilson } from "../shared/stats.ts";
import { checkParams } from "../shared/strategies.ts";
import type { LabCandidate, LabState } from "../shared/types.ts";
import { demoPrice } from "../scripts/demo-data.ts";
import { series, startFake, world } from "./fake.ts";

const DAY = [[0, 86_400]] as [number, number][];
const market = (n = 4000): Series[] => [0, 7, 19].map((k) => ({ id: "iq:" + k, symbol: "P" + k, candles: series(n, 300, 1_700_000_100 + k * 86_400).map((c) => ({ ...c, t: c.t - k * 86_400 })), offers: { turbo: { payout: 0.87, schedule: DAY }, binary: { payout: 0.87, schedule: DAY } } }));
const m = (trades: number, wins: number, payout = 0.87) => {
  const [winLow, winHigh] = wilson(wins, trades)!;
  return { trades, wins, losses: trades - wins, net: wins * payout - (trades - wins), winLow, winHigh, breakeven: 1 / (1 + payout) };
};

test("laboratorio: el catálogo se repite con la misma semilla y solo trae duraciones que existen", () => {
  const a = catalogue(5);
  assert.deepEqual(a, catalogue(5));
  assert.notDeepEqual(a, catalogue(6));
  assert.ok(a.length > 150);
  for (const { rule: r } of a) assert.equal(aligned(r.mode, 1_699_999_200, r.timeframe * r.holdCandles), true, signature(r));
});

test("laboratorio: el tramo final no influye en qué reglas se eligen", () => {
  const s = market();
  const ideas = catalogue(2).slice(0, 60);
  const r = study(s, ideas);
  const cut = Math.floor(4000 * 0.75) + 1;
  const other = study(s.map((x) => ({ ...x, candles: x.candles.map((c, i) => (i < cut ? c : { ...c, c: c.o * 2 - c.c, h: c.h + 3, l: c.l - 3 })) })), ideas);
  assert.ok(r.best.length > 0);
  assert.deepEqual(r.best.map((b) => [signature(b.rule), b.fit, b.check]), other.best.map((b) => [signature(b.rule), b.fit, b.check]));
  for (const b of r.best.filter((x) => x.passed)) assert.ok(b.fit.net > 0 && b.check.net > 0 && b.check.trades >= 25 && b.final.net > 0 && b.final.trades >= 25);
  for (const b of r.best.filter((x) => !x.passed)) assert.match(b.verdict, /^(Falló|Ganó, pero|Muy pocas)/);
});

test("laboratorio: una regla a prueba se vuelve a medir solo en sus mercados, y las velas viajan sin cambiar", () => {
  const s = market();
  assert.deepEqual(s.map((x) => unpack(pack(x))), s);
  const { rule } = catalogue(2)[0];
  const [all, one, none] = recheck(s, [{ rule, ids: s.map((x) => x.id) }, { rule, ids: [s[0].id] }, { rule, ids: [] }]);
  assert.ok(all.trades > one.trades && one.trades > 0);
  assert.deepEqual([none.trades, none.winRate], [0, null]);
});

test("laboratorio: la suerte se mide por día, no por operación", () => {
  const same = Array.from({ length: 40 }, (_, i) => ({ t: 86_400 * (i % 2), pnl: i % 2 ? -1 : 0.87, payout: 0.87 }));
  assert.ok(Math.abs(segment(same).t) < 1, "dos días opuestos no dicen nada, aunque sean 40 operaciones");
  assert.equal(segment([]).winRate, null);
});

test("laboratorio: una idea de la IA con regla, parámetro u horizonte inválido se descarta", () => {
  assert.equal(validIdea({ kind: "martingala", params: {}, horizon: 0, minConfirm: 0 }), null);
  assert.equal(validIdea({ kind: "rsi", params: { periodo: 900 }, horizon: 0, minConfirm: 0 }), null);
  assert.equal(validIdea({ kind: "rsi", params: {}, horizon: 9, minConfirm: 0 }), null);
  assert.deepEqual(validIdea({ kind: "rsi", params: { periodo: 9, raro: 1 }, horizon: 1, minConfirm: 1 })!.params, { periodo: 9, bajo: 30, alto: 70 });
});

test("laboratorio: retira lo que pierde, espera cuando falta y pide mucho para dar algo por bueno", () => {
  assert.equal(judge(m(10, 5)).status, "en-prueba");
  assert.equal(judge(m(20, 4)).status, "retirada");
  assert.equal(judge(m(60, 24)).status, "retirada", "perdió el tope");
  assert.equal(judge(m(TRIAL.needed, 53)).status, "retirada", "no gana");
  assert.equal(judge(m(TRIAL.needed, 58)).status, "en-prueba", "gana, pero cabe en el azar");
  assert.equal(judge(m(TRIAL.needed, 66)).status, "en-prueba", "con 95 % de certeza no alcanza: se mira muchas veces");
  assert.equal(judge(m(TRIAL.needed, 67)).status, "con-evidencia");
  assert.equal(judge(m(TRIAL.most, 165)).status, "retirada");
});

test("laboratorio: se enciende en un paso, estudia, prueba en DEMO, retira y nunca toca REAL", async (t) => {
  const fake = await startFake();
  t.after(() => fake.close());
  fake.state.waves = true;
  fake.state.more = { 11: "EURGBP", 12: "USDJPY", 13: "AUDCAD" };
  const w = await world(t, { fake, options: { labCandles: 4000 } });
  w.brad.db.setSetting("laboratorio.practica", false);
  await w.call("PUT", "/api/ia/otro", { url: fake.base + "/v1", fast: "agil", strong: "potente" });
  const mine = w.brad.strategies.list()[0];
  await w.call("POST", "/api/estrategias/" + mine.id + "/activar", { env: "demo", on: true });
  assert.equal(w.brad.lab.on(), false, "viene apagado");
  assert.equal(w.brad.lab.state().activity.state, "apagado");

  const on = await w.call("POST", "/api/laboratorio/encender");
  assert.deepEqual([on.status, on.body.turnedOff], [200, [mine.name]], on.text);
  assert.deepEqual([w.brad.robot.state("demo").status, w.brad.robot.state("demo").mode], ["activo", "autonomo"]);
  w.brad.lab.tick();
  assert.equal((await w.call("POST", "/api/laboratorio/estudiar")).status, 409, "un estudio a la vez");
  await w.brad.lab.idle();

  let s = (await w.call<LabState>("GET", "/api/laboratorio")).body;
  assert.equal(s.message, null);
  assert.ok(s.study!.tested > 150);
  assert.ok(!s.study!.instruments.some((x) => /OTC/.test(x)), "los OTC no entran");
  assert.ok(s.notes.some((n) => n.kind === "ia" && /1 regla/.test(n.title)), "de tres ideas de la IA, dos eran inválidas");
  assert.ok(s.study!.passed > 0 && s.trials.length > 0 && s.trials.length <= TEAM, "los precios de prueba son olas: algo debe pasar");
  const own = w.brad.strategies.list().filter((x) => x.origin === "laboratorio");
  assert.equal(own.length, s.trials.length);
  assert.ok(own.every((x) => x.activeDemo && !x.activeReal && x.realVersion === null));
  assert.equal(fake.state.orders.length, 0, "estudiar no envía órdenes");
  assert.equal(s.activity.state, "operando", s.activity.text);
  await w.call("POST", "/api/robot/emergencia");
  assert.match(w.brad.lab.state().activity.text, /Parar todo/, "encendido no quiere decir que opere");
  assert.equal(w.brad.lab.state().activity.state, "detenido");
  await w.call("POST", "/api/robot/rearmar");
  assert.equal(w.brad.lab.state().activity.state, "detenido", "rearmar no pone a operar por su cuenta");
  await w.call("POST", "/api/robot/iniciar");
  assert.equal(w.brad.lab.state().activity.state, "operando");

  // Veinte derrotas confirmadas: se retira sola y se apaga.
  const first = s.trials[0];
  for (let i = 0; i < 20; i++) w.brad.db.run("INSERT INTO orders(key,env,origin,status,instrument_id,symbol,mode,direction,amount,currency,payout,duration,strategy_id,reason,risk,result,pnl,created_at,closed_at) VALUES(?,'demo','robot','cerrada','iq:1','EURUSD','turbo','alza',2,'USD',0.85,300,?,'','[]','perdida',-2,'2026-01-01','2026-01-01')", "x" + i, first.strategyId);
  w.brad.lab.tick();
  s = (await w.call<LabState>("GET", "/api/laboratorio")).body;
  const gone = s.trials.find((x) => x.id === first.id)!;
  assert.deepEqual([gone.status, gone.live.trades, gone.live.net], ["retirada", 20, -40]);
  assert.ok(!w.brad.strategies.list().some((x) => x.id === first.strategyId), "lo retirado sale de Estrategias");
  assert.equal(gone.name, first.name, "y sigue en la historia del laboratorio");

  await w.call("POST", "/api/laboratorio/apagar");
  assert.equal(w.brad.robot.state("demo").status, "detenido");
  assert.equal(w.brad.strategies.active("demo").length, 0);
  assert.throws(() => w.brad.strategies.labSwitch(mine.id, true, ""), /sus propias/);
  await w.connect("real");
  await w.call("POST", "/api/cuenta/entorno", { env: "real", confirm: "OPERAR EN REAL" });
  assert.equal((await w.call("POST", "/api/laboratorio/encender")).status, 409);
  assert.equal(w.brad.strategies.active("real").length, 0);
});

test("laboratorio: el tope diario de IA se respeta y sin IA estudia igual", async (t) => {
  const fake = await startFake();
  t.after(() => fake.close());
  fake.state.more = { 11: "EURGBP", 12: "USDJPY" };
  const w = await world(t, { fake, options: { labCandles: 3000 } });
  await w.call("PUT", "/api/ia/otro", { url: fake.base + "/v1", fast: "agil", strong: "potente" });
  await w.call("PUT", "/api/laboratorio", { aiPerDay: 0 });
  await w.call("POST", "/api/laboratorio/estudiar");
  await w.brad.lab.idle();
  const s = (await w.call<LabState>("GET", "/api/laboratorio")).body;
  assert.equal(fake.state.ai.length, 0);
  assert.equal(s.totals.studies, 1, s.message ?? "");
  assert.deepEqual([s.on, s.trials.length], [false, 0], "apagado mide, pero no activa nada");
});

/** Precios al azar: ninguna regla tiene ventaja, como en el mercado de verdad. */
async function randomWorld(t: import("node:test").TestContext) {
  const fake = await startFake();
  t.after(() => fake.close());
  fake.state.price = demoPrice;
  fake.state.more = { 21: "GBPUSD", 22: "USDJPY", 23: "EURGBP", 24: "AUDUSD", 61: "EURUSD-OTC", 62: "USDJPY-OTC", 63: "AUDCAD-OTC" };
  const w = await world(t, { fake, options: { labCandles: 6000 } });
  w.brad.db.setSetting("laboratorio.practica", false);
  const lab = async () => (await w.call<LabState>("GET", "/api/laboratorio")).body;
  const again = async () => {
    w.brad.db.run("UPDATE lab_studies SET at='2026-01-01T00:00:00.000Z'"); // ya pasó el descanso
    w.brad.lab.tick();
    await w.brad.lab.idle();
  };
  return { w, fake, lab, again };
}
const lose = (w: Awaited<ReturnType<typeof world>>, strategyId: number, n: number, tag: string) => {
  for (let i = 0; i < n; i++) w.brad.db.run("INSERT INTO orders(key,env,origin,status,instrument_id,symbol,mode,direction,amount,currency,payout,duration,strategy_id,reason,risk,result,pnl,created_at,closed_at) VALUES(?,'demo','robot','cerrada','iq:1','EURUSD','turbo','alza',1,'USD',0.85,300,?,'','[]','perdida',-1,'2026-01-01','2026-01-01')", tag + i, strategyId);
};

/** Una candidata con los resultados que se pidan en cada tramo. */
const seg = (net: number, trades = 100) => ({ ...segment([]), trades, net, winRate: net > 0 ? 0.6 : 0.4, breakeven: 0.54 });
const cand = (kind: string, nets: [number, number, number], x: object = {}) =>
  ({ origin: "catalogo", rule: { ...validIdea({ kind, params: {}, horizon: 1, minConfirm: 0 })!, ...x }, fit: seg(nets[0]), check: seg(nets[1]), final: seg(nets[2]), all: seg(nets[0] + nets[1] + nets[2], 300), passed: false, verdict: "" }) as unknown as LabCandidate;

test("robot: solo opera lo que ganó en los tres tramos del historial, nunca OTC, y estudia cada media hora", async (t) => {
  const { w, fake, lab, again } = await randomWorld(t);
  await w.call("POST", "/api/laboratorio/encender");
  w.brad.lab.tick();
  await w.brad.lab.idle();
  let s = await lab();
  assert.equal(s.study!.passed, 0, "con precios al azar no debe aprobar nada");
  assert.ok(s.trials.length <= TEAM);
  for (const x of s.trials) assert.ok(steady(x.study), x.name + " no ganó en los tres tramos");
  if (!s.trials.length) assert.match(s.activity.text, /no arriesga/);
  const otc = w.brad.hub.instruments().filter((i) => i.otc).map((i) => i.id);
  assert.ok(otc.length >= 3);
  const clean = () => assert.ok(!w.brad.strategies.active("demo").some((x) => x.instruments.some((i) => otc.includes(i))) && !s.study!.instruments.some((x) => /OTC/.test(x)));
  clean();
  const next = Date.parse(s.nextStudyAt!) - Date.now();
  assert.ok(next > 0 && next <= 30 * 60_000, "vuelve a estudiar en minutos, no en un día");
  await again();
  s = await lab();
  assert.equal(s.totals.studies, 2);
  assert.equal(s.notes.filter((n) => n.kind === "estudio").length, 1, "un renglón por día");
  clean();
  assert.equal(fake.state.orders.length, 0, "el aprendizaje no envía órdenes: eso lo hace el robot, con Riesgo");
});

test("robot: llena enseguida el puesto libre y saca lo que pierde, lo OTC y lo que ya no gana", async (t) => {
  const { w, lab } = await randomWorld(t);
  await w.call("POST", "/api/laboratorio/encender");
  w.brad.lab.tick();
  await w.brad.lab.idle();
  w.brad.db.setSetting("laboratorio.candidatas", [cand("rsi", [5, 5, 5]), cand("macd", [5, 5, 5]), cand("bollinger", [5, 5, 5]), cand("reversion", [5, 5, 5]), cand("rupturas", [5, 5, 5])]);
  w.brad.lab.tick();
  let s = await lab();
  const team = () => s.trials.filter((x) => x.status === "en-prueba");
  assert.equal(team().length, TEAM);
  assert.equal(s.activity.state, "operando");
  // Una que pierde claro sale, y otra entra en el mismo latido sin esperar un estudio.
  const bad = team()[0];
  lose(w, bad.strategyId, 20, "p");
  w.brad.db.setSetting("laboratorio.candidatas", [cand("medias", [5, 5, 5]), cand("tendencia", [5, 5, 5])]);
  w.brad.lab.tick();
  s = await lab();
  assert.equal(s.trials.find((x) => x.id === bad.id)!.status, "retirada");
  assert.equal(s.totals.studies, 1);
  assert.equal(team().length, TEAM);
  // Herencia de la versión anterior: una que perdía en el historial y otra de OTC.
  const [old, otc] = team();
  w.brad.db.run("UPDATE lab_trials SET study=? WHERE id=?", JSON.stringify(cand("rsi", [5, -1, 5])), old.id);
  w.brad.db.run("UPDATE strategies SET data=json_set(data,'$.instruments',json('[\"iq:61\"]')) WHERE id=?", otc.strategyId);
  w.brad.lab.tick();
  s = await lab();
  assert.match(s.trials.find((x) => x.id === old.id)!.reason, /Perdía en el historial/);
  assert.match(s.trials.find((x) => x.id === otc.id)!.reason, /OTC/);
});

test("robot: una regla que pasa el examen le quita el puesto a la que peor va", async (t) => {
  const { w, fake, lab, again } = await randomWorld(t);
  await w.call("POST", "/api/laboratorio/encender");
  w.brad.lab.tick();
  await w.brad.lab.idle();
  w.brad.db.setSetting("laboratorio.candidatas", ["rsi", "macd", "bollinger", "reversion"].map((k) => cand(k, [5, 5, 5], { timeframe: 900, holdCandles: 3 })));
  w.brad.lab.tick();
  const before = (await lab()).trials.filter((x) => x.status === "en-prueba");
  assert.equal(before.length, TEAM);
  lose(w, before[2].strategyId, 5, "q");
  fake.state.price = null;
  fake.state.waves = true;
  w.brad.db.run("DELETE FROM candles");
  w.brad.db.setSetting("laboratorio", { ...w.brad.db.getSetting<object>("laboratorio"), seed: 5 });
  await again();
  const s = await lab();
  const now = s.trials.filter((x) => x.status === "en-prueba");
  assert.ok(now.some((x) => x.study.passed), JSON.stringify(s.study!.best.map((b) => b.verdict)));
  assert.ok(now.length <= TEAM);
});

test("robot: al cambiar la forma de elegir, la versión que más gana releva a la anterior y entran los pares nuevos", async (t) => {
  const { w, fake, lab, again } = await randomWorld(t);
  fake.state.price = null;
  fake.state.waves = true;
  fake.state.more = { ...fake.state.more, 31: "NZDUSD" };
  await w.brad.hub.refresh(true);
  await w.call("POST", "/api/laboratorio/encender");
  w.brad.db.setSetting("laboratorio", { ...w.brad.db.getSetting<object>("laboratorio"), method: 6 });
  w.brad.db.setSetting("laboratorio.candidatas", [cand("agotamiento", [5, 5, 5], { params: { periodo: 90, desviaciones: 4.9, tendencia: 300 }, timeframe: 300, holdCandles: 6 })]);
  w.brad.db.run("INSERT INTO lab_studies(at,tested,passed,data) VALUES(?,0,0,'{}')", new Date().toISOString());
  w.brad.lab.tick();
  const old = (await lab()).trials[0];
  assert.equal(old.status, "en-prueba");
  w.brad.db.setSetting("laboratorio", { ...w.brad.db.getSetting<object>("laboratorio"), method: 5 });
  await again();
  const s = await lab();
  assert.ok(s.study!.instruments.includes("NZDUSD"));
  const seat = s.trials.filter((x) => x.rule.kind === "agotamiento" && x.rule.holdCandles === 6 && x.rule.timeframe === 300);
  assert.ok(seat.filter((x) => x.status === "en-prueba").length <= 1, "un puesto por familia y duración");
});

test("robot: la práctica opera desde el primer momento, solo en DEMO y sin OTC, no se retira por perder y se apaga con un botón", async (t) => {
  const { w, lab } = await randomWorld(t);
  w.brad.db.setSetting("laboratorio.practica", true);
  await w.call("POST", "/api/laboratorio/encender");
  w.brad.lab.tick();
  const p = (await lab()).trials.find((x) => x.study.practice)!;
  assert.ok(p, "no espera al estudio");
  assert.equal((await lab()).trials.filter((x) => x.study.practice).length, 2);
  assert.equal(w.brad.strategies.active("demo").length, 2);
  const s = w.brad.strategies.active("demo").find((x) => x.id === p.strategyId)!;
  assert.ok(s.instruments.length > 0 && s.instruments.every((id) => !w.brad.hub.find(id)!.otc) && !s.activeReal);
  assert.equal(w.brad.lab.isPractice(p.strategyId), true);
  await w.brad.lab.idle();
  lose(w, p.strategyId, 30, "z");
  w.brad.lab.tick();
  let now = await lab();
  assert.deepEqual([now.practice, now.trials.find((x) => x.id === p.id)!.status], [true, "en-prueba"]);
  now = (await w.call<LabState>("PUT", "/api/laboratorio/practica", { on: false })).body;
  assert.deepEqual([now.practice, now.trials.find((x) => x.id === p.id)!.status], [false, "retirada"]);
  assert.ok(!w.brad.strategies.active("demo").some((x) => x.id === p.strategyId));
  await w.call("PUT", "/api/laboratorio/practica", { on: true });
  assert.equal((await lab()).trials.filter((x) => x.study.practice && x.status === "en-prueba").length, 2);
});

test("robot: dice si hay evidencia para REAL, avisa una vez, la quita si se pierde y nunca cambia de cuenta", async (t) => {
  const { w, lab } = await randomWorld(t);
  w.brad.db.setSetting("laboratorio.practica", true);
  await w.call("POST", "/api/laboratorio/encender");
  w.brad.lab.tick();
  await w.brad.lab.idle();
  const practice = (await lab()).trials.find((x) => x.study.practice)!;
  const add = (id: number, n: number, won: boolean, tag: string) => {
    for (let i = 0; i < n; i++) w.brad.db.run("INSERT INTO orders(key,env,origin,status,instrument_id,symbol,mode,direction,amount,currency,payout,duration,strategy_id,reason,risk,result,pnl,created_at,closed_at) VALUES(?,'demo','robot','cerrada','iq:1','EURUSD','binary','alza',2,'USD',0.87,900,?,'','[]',?,?,'2026-01-01','2026-01-01')", tag + i, id, won ? "ganada" : "perdida", won ? 1.74 : -2);
  };
  add(practice.strategyId, 120, true, "p");
  w.brad.lab.tick();
  assert.equal((await lab()).verdict.ready, false, "la práctica no cuenta aunque gane");
  // La misma regla, como principal.
  w.brad.db.run("UPDATE lab_trials SET study=json_set(json_remove(study,'$.practice'),'$.passed',json('true')) WHERE id=?", practice.id);
  w.brad.db.run("DELETE FROM orders WHERE strategy_id=?", practice.strategyId);
  assert.match((await lab()).verdict.text, /lleva 0 de 100/);
  add(practice.strategyId, 70, true, "g");
  add(practice.strategyId, 30, false, "l");
  w.brad.lab.tick();
  w.brad.lab.tick();
  let v = (await lab()).verdict;
  assert.deepEqual([v.ready, v.title], [true, "Hay evidencia para REAL"]);
  assert.match(v.text, /70,0 % en 100 .*No garantiza/);
  const sent = (what: RegExp) => w.brad.notices.list().filter((x) => what.test(x.title)).length;
  assert.equal(sent(/tiene evidencia en DEMO/), 1);
  assert.match(w.brad.summary.build(), /Hay evidencia para REAL/);
  assert.equal(w.brad.account.env(), "demo");
  assert.equal(w.brad.strategies.active("real").length, 0);
  add(practice.strategyId, 20, false, "m");
  w.brad.lab.tick();
  v = (await lab()).verdict;
  assert.equal(v.ready, false);
  assert.equal(sent(/ya no tiene evidencia/), 1);
});

test("robot: la reserva es variada y no repite lo que ya operó", () => {
  const c = (kind: string, n: number, net: number) => ({ rule: { kind, params: { periodo: n }, timeframe: 300, holdCandles: 1, mode: "turbo", minConfirm: 0 }, all: { trades: 100, net } }) as unknown as LabCandidate;
  const many = Array.from({ length: 50 }, (_, i) => c("reversion", i, -i / 10));
  const got = mix([c("rsi", 1, -30), ...many, many[3]], new Set([signature(many[0].rule)]));
  assert.deepEqual(got.map((x) => x.rule.kind + x.rule.params.periodo), ["reversion1", "reversion2", "reversion3", "reversion4", "rsi1"]);
});

test("robot: la regla de partida es válida y existe en el bróker", () => {
  assert.deepEqual(checkParams(CORE.rule.kind, CORE.rule.params), { params: CORE.rule.params, problem: null });
  assert.equal(aligned(CORE.rule.mode, 1_699_999_200, CORE.rule.timeframe * CORE.rule.holdCandles), true);
});
