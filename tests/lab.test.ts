import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, TRIAL } from "../server/lab/lab.ts";
import { catalogue, pack, recheck, segment, signature, study, unpack, validIdea, type Series } from "../server/lab/study.ts";
import { aligned } from "../shared/options.ts";
import { wilson } from "../shared/stats.ts";
import type { LabState } from "../shared/types.ts";
import { series, startFake, world } from "./fake.ts";

const DAY = [[0, 86_400]] as [number, number][];
const market = (n = 4000): Series[] => [0, 7, 19].map((k) => ({ id: "iq:" + k, symbol: "P" + k, candles: series(n, 300, 1_700_000_100 + k * 86_400).map((c) => ({ ...c, t: c.t - k * 86_400 })), offers: { turbo: { payout: 0.87, schedule: DAY }, binary: { payout: 0.87, schedule: DAY } } }));
const m = (trades: number, wins: number, payout = 0.87) => {
  const [winLow, winHigh] = wilson(wins, trades)!;
  return { trades, net: wins * payout - (trades - wins), winLow, winHigh, breakeven: 1 / (1 + payout) };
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
  assert.equal(judge(m(TRIAL.needed, 66)).status, "con-evidencia");
  assert.equal(judge(m(TRIAL.most, 165)).status, "retirada");
});

test("laboratorio: se enciende en un paso, estudia, prueba en DEMO, retira y nunca toca REAL", async (t) => {
  const fake = await startFake();
  t.after(() => fake.close());
  fake.state.waves = true;
  fake.state.more = { 11: "EURGBP", 12: "USDJPY", 13: "AUDCAD" };
  const w = await world(t, { fake, options: { labCandles: 4000 } });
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
  assert.ok(s.study!.passed > 0 && s.trials.length > 0 && s.trials.length <= 3, "los precios de prueba son olas: algo debe pasar");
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
