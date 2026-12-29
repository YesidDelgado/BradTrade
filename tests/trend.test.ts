import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { COST, DAY, newBook, past, rebalance, replay, strengthOf, worth, type TrendState } from "../shared/trend.ts";
import type { Candle } from "../shared/types.ts";
import { world } from "./fake.ts";

const p = { BTC: 100, ETH: 10 };
const line = (f: (i: number) => number, count = 900): Candle[] => Array.from({ length: count }, (_, i) => ({ t: 1_500_000 * 1000 + i * DAY, o: f(i), h: f(i), l: f(i), c: f(i), v: 1 }));

test("tendencia: mide la fuerza solo con 200 cierres", () => {
  assert.equal(strengthOf(Array.from({ length: 199 }, (_, i) => i + 1)), null);
  assert.equal(strengthOf(Array.from({ length: 200 }, (_, i) => i + 1)), 1);
  assert.equal(strengthOf(Array.from({ length: 200 }, (_, i) => 300 - i)), 0);
});
test("tendencia: compra sin pedir prestado, cobra el costo y vende todo al caer", () => {
  const a = rebalance(newBook(1000), p, { BTC: 1, ETH: 1 });
  assert.equal(a.fills.length, 2);
  assert.ok(a.book.cash >= 0 && a.book.cash < 1);
  assert.ok(Math.abs(worth(a.book, p) - 1000 * (1 - COST)) < 0.01);
  assert.equal(rebalance(a.book, p, { BTC: 1, ETH: 1 }).fills.length, 0, "sin cambios no paga costos");
  const b = rebalance(a.book, p, { BTC: 0, ETH: 0 });
  assert.deepEqual(b.book.units, { BTC: 0, ETH: 0 });
  assert.ok(Math.abs(b.book.cash - 1000 * (1 - COST) ** 2) < 0.01);
});
test("tendencia: el pasado no usa precios futuros", () => {
  const f = (i: number) => 100 + 40 * Math.sin(i / 40) + i / 20;
  const full = replay({ BTC: line(f), ETH: line((i) => f(i + 9)) });
  const cut = replay({ BTC: line(f, 600), ETH: line((i) => f(i + 9), 600) });
  assert.deepEqual(full.slice(0, cut.length), cut);
  const crash = replay({ BTC: line((i) => (i < 899 ? 100 + i : 1)), ETH: line((i) => (i < 899 ? 100 + i : 1)) });
  assert.ok(crash.at(-1)!.v < crash.at(-2)!.v * 0.02, "una caída de un día se sufre completa");
  assert.equal(past(full)!.years.length, new Set(full.map((x) => new Date(x.t * 1000).getUTCFullYear())).size);
});
test("tendencia: enciende, decide una vez al día, no envía órdenes y sobrevive a un reinicio", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "bradtrade-prueba-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const w = await world(t, { connect: false, dir });
  const on = await w.call<TrendState>("POST", "/api/tendencia/encender", { amount: 1000 });
  assert.equal(on.status, 200, on.text);
  assert.ok(on.body.on && on.body.value! > 990 && on.body.value! <= 1000);
  const trades = on.body.trades.length;
  await w.call("POST", "/api/tendencia/encender", { amount: 5000 });
  const again = (await w.call<TrendState>("GET", "/api/tendencia")).body;
  assert.equal(again.start, 1000, "encender otra vez no cambia el dinero");
  assert.equal(again.trades.length, trades, "una sola decisión por día");
  assert.equal(w.brad.db.get("SELECT count(*) n FROM orders")!.n, 0);
  assert.equal(w.fake.state.orders.length, 0);
  assert.equal((await w.call("POST", "/api/tendencia/encender", { amount: 1 })).status, 400);
  await w.close();
  const next = await world(t, { dir, connect: false });
  await next.call("POST", "/api/tendencia/encender", {});
  const kept = (await next.call<TrendState>("GET", "/api/tendencia")).body;
  assert.ok(kept.on && kept.start === 1000);
  assert.deepEqual(kept.trades, again.trades, "al reabrir sigue igual y no repite la decisión de hoy");
  assert.equal((await next.call<TrendState>("POST", "/api/tendencia/reiniciar")).body.startedAt, null);
  await next.close(); // antes de borrar la carpeta: Windows no borra una base abierta
});
test("tendencia: con precios incompletos o apagados no decide", async (t) => {
  const w = await world(t, { connect: false });
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  globalThis.fetch = async (u, o) => {
    const r = await real(u, o);
    if (!String(u).includes("klines?symbol=ETH")) return r;
    const rows = (await r.json()) as unknown[];
    return new Response(JSON.stringify(rows.toSpliced(-3, 1)));
  };
  const r = await w.call("POST", "/api/tendencia/encender", { amount: 1000 });
  assert.equal(r.status, 503);
  assert.match(r.text, /incompletos/);
  assert.equal((await w.call<TrendState>("GET", "/api/tendencia")).body.startedAt, null);
});
