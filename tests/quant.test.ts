import assert from "node:assert/strict";
import { test } from "node:test";
import { backtest, grid, optimize, simulate } from "../server/quant/backtest.ts";
import { adx, aggregate, atr, bollinger, ema, macd, rsi, sma, vwap } from "../shared/indicators.ts";
import { breakevenFor, metrics, wilson } from "../shared/stats.ts";
import { checkParams, defaults, KINDS, prepare } from "../shared/strategies.ts";
import type { Candle, StrategyInput } from "../shared/types.ts";
import { series } from "./fake.ts";

const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, a + " no es " + b);
const flat = (n: number): Candle[] => Array.from({ length: n }, (_, i) => ({ t: i * 60, o: 10, h: 10, l: 10, c: 10, v: null }));
const costs = { model: "opcion" as const, payout: 0.8, amount: 10, capital: 1000, slippageBps: 0, commissionBps: 0, stopAtr: 0, takeAtr: 0 };
const rules = (kind: StrategyInput["kind"], x: Partial<StrategyInput> = {}): StrategyInput => ({ name: kind, kind, params: defaults(kind), timeframe: 300, instruments: [], direction: "ambas", minConfirm: 0, holdCandles: 3, mode: "digital", ...x });

test("medias y RSI dan los valores conocidos", () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2).slice(1), [1.5, 2.5, 3.5]);
  const e = ema([1, 2, 3, 4, 5], 3);
  assert.ok(Number.isNaN(e[1]));
  near(e[2], 2);
  near(e[4], 4);
  // Serie de ejemplo de Wilder: el primer RSI de 14 es 70,46.
  const w = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
  near(rsi(w)[14], 70.46, 0.1);
  assert.equal(rsi(new Array(20).fill(5)).at(-1), 50);
});

test("los indicadores tienen el largo de la entrada y aguantan un precio plano", () => {
  const c = flat(80);
  const x = c.map((k) => k.c);
  for (const s of [atr(c), adx(c).adx, macd(x).hist, bollinger(x).upper, rsi(x)]) {
    assert.equal(s.length, 80);
    assert.ok(Number.isFinite(s.at(-1)!));
  }
  assert.equal(vwap(c), null, "sin volumen no se inventa el VWAP");
});

test("agrupar velas conserva apertura, extremos, cierre y volumen", () => {
  const c = series(9, 60, 600);
  const [g] = aggregate(c, 300);
  const part = c.slice(0, 5);
  assert.deepEqual([g.o, g.c, g.h, g.l], [part[0].o, part[4].c, Math.max(...part.map((k) => k.h)), Math.min(...part.map((k) => k.l))]);
  near(g.v!, part.reduce((a, k) => a + k.v!, 0));
});

for (const kind of KINDS) {
  test("la estrategia " + kind + " no mira velas futuras", () => {
    const c = series(900);
    const s = rules(kind);
    const full = prepare(s, c);
    let hits = 0;
    for (let i = 200; i < c.length; i += 1) {
      const a = full(i);
      if (a) hits++;
      if (!a && i % 37) continue; // las señales se revisan todas; los silencios, por muestra
      assert.deepEqual(prepare(s, c.slice(0, i + 1))(i), a, "vela " + i);
    }
    assert.ok(hits > 0, "sin señales, la prueba no dice nada");
  });
}

test("la prueba histórica entra en la apertura siguiente y paga como una opción", () => {
  const c = series(900);
  const s = rules("medias");
  const at = prepare(s, c);
  const trades = simulate(c, s, costs);
  assert.ok(trades.length > 5);
  for (const t of trades) {
    const i = c.findIndex((k) => k.t === t.t);
    assert.equal(t.entry, c[i].o);
    assert.equal(at(i - 1)!.direction, t.direction, "la señal es de la vela anterior");
    assert.equal(t.exit, c[i + s.holdCandles - 1].c);
    const won = t.direction === "alza" ? t.exit > t.entry : t.exit < t.entry;
    assert.equal(t.pnl, won ? 8 : -10);
  }
  for (let k = 1; k < trades.length; k++) assert.ok(trades[k].t >= trades[k - 1].exitT, "no se solapan");
});

test("el deslizamiento, la comisión y el stop solo empeoran el resultado", () => {
  const c = series(900);
  const s = rules("medias");
  const net = (x: Partial<typeof costs> | { model: "direccional" }) => simulate(c, s, { ...costs, ...x } as typeof costs).reduce((a, t) => a + t.pnl, 0);
  assert.ok(net({ slippageBps: 5 }) <= net({}));
  assert.ok(net({ model: "direccional", commissionBps: 10 } as never) < net({ model: "direccional" }));
  // Vela que toca stop y objetivo a la vez: cuenta la pérdida.
  const wild = c.map((k) => ({ ...k, h: k.h + 50, l: k.l - 50 }));
  const t = simulate(wild, s, { ...costs, model: "direccional", stopAtr: 0.1, takeAtr: 0.1 } as never);
  assert.ok(t.length && t.every((k) => k.pnl < 0));
});

test("sin capital no hay más operaciones", () => {
  const t = simulate(series(900), rules("medias"), { ...costs, capital: 10, payout: 0.1 });
  let left = 10;
  for (const k of t) {
    assert.ok(left >= 10);
    left += k.pnl;
  }
});

test("la muestra final no influye en el ajuste ni en el orden de los parámetros", async () => {
  const c = series(1500);
  const cut = Math.floor(c.length * 0.7);
  const other = c.map((k, i) => (i < cut ? k : { ...k, o: k.o * 2, c: k.o * 2 - (k.c - k.o), h: k.h * 2 + 9, l: k.l * 2 - 9 }));
  const s = rules("rsi");
  const [a, b] = [await optimize(c, s, costs), await optimize(other, s, costs)];
  assert.deepEqual(a.map((r) => [r.params, r.inSample]), b.map((r) => [r.params, r.inSample]));
  const r = await backtest(c, s, costs);
  assert.equal(r.cutAt, c[cut].t);
  assert.ok(r.trades.filter((t) => t.t < r.cutAt).length >= r.inSample.trades);
  assert.ok(r.walk.length > 0 && r.walk.every((w, i) => i === 0 || w.from > r.walk[i - 1].from));
});

test("las métricas cuentan bien, con empates y sin datos", () => {
  const m = metrics([8, -10, 0, -10, 8, 8], 100, breakevenFor(0.8));
  assert.deepEqual([m.trades, m.wins, m.losses, m.ties, m.net, m.returnPct, m.maxDrawdown, m.maxLossStreak], [6, 3, 2, 1, 4, 4, 20, 2]);
  near(m.winRate!, 0.6);
  near(m.breakeven!, 0.5556, 1e-3);
  assert.equal(metrics([], 100).winRate, null);
  const [lo, hi] = wilson(50, 100)!;
  near(lo, 0.404, 0.001);
  near(hi, 0.596, 0.001);
});

test("los parámetros sin sentido se rechazan", () => {
  assert.match(checkParams("medias", { rapida: 50, lenta: 20 }).problem!, /menor/);
  assert.match(checkParams("rsi", { periodo: NaN }).problem!, /Periodo/);
  assert.match(checkParams("rsi", { periodo: 7.5 }).problem!, /entero/);
  for (const k of KINDS) assert.ok(grid(k).length > 1);
});
