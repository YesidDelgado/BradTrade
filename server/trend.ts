/**
 * Robot de tendencia: una decisión al día sobre BTC y ETH con precios reales de Binance y dinero simulado.
 * No tiene conexión con ningún bróker: aquí no existe una orden que pueda salir.
 */
import type { Candle } from "../shared/types.ts";
import { COINS, COST, DAY, newBook, past, rebalance, replay, strengthOf, worth, type Book, type Coin, type Prices, type TrendPast, type TrendState, type TrendTrade } from "../shared/trend.ts";
import type { MarketFeed } from "./broker/types.ts";
import type { Bus } from "./bus.ts";
import { now, type Db } from "./db.ts";
import { AppError, errorText } from "./errors.ts";
import type { createNotices } from "./notices.ts";

const KEY = "tendencia";
const EVERY_MS = 60_000;
/** Binance abre USDT en agosto de 2017. */
const FIRST = Date.UTC(2017, 7, 1) / 1000;
type Saved = Book & { on: boolean; start: number; startedAt: string; /** Último cierre con que decidió. */ day: number; held: Record<Coin, number> };
type Read = { prices: Prices; closes: Record<Coin, number[]>; day: number; at: number };

export function createTrend({ db, bus, notices, feed, enabled }: { db: Db; bus: Bus; notices: ReturnType<typeof createNotices>; feed: MarketFeed; enabled(): boolean }) {
  let read: Read | null = null;
  let message: string | null = null;
  let tried = 0;
  let running: Promise<void> | null = null;
  let history: TrendPast | null = null;
  let historyDay = 0;
  let historyRun: Promise<void> | null = null;
  let historyTried = 0;
  let closed = false;
  const saved = () => db.getSetting<Saved | null>(KEY);
  const idOf = (c: Coin) => "pub:" + c + "USDT";
  const each = <T>(f: (c: Coin) => T) => Object.fromEntries(COINS.map((c) => [c, f(c)])) as Record<Coin, T>;

  async function look(): Promise<Read> {
    const got = await Promise.all(COINS.map((c) => feed.candles(idOf(c), DAY, 260)));
    const time = Math.floor(Date.now() / 1000);
    const day = Math.floor(time / DAY) * DAY - DAY; // último día ya cerrado
    const lists = Object.fromEntries(COINS.map((c, i) => [c, got[i].candles])) as Record<Coin, Candle[]>;
    for (const c of COINS) {
      const l = lists[c];
      // Falta un día, está repetido o no ha llegado el de ayer: con datos incompletos no se decide.
      if (l.at(-1)?.t !== day + DAY || l.at(-2)?.t !== day || l.some((x, i) => !(x.c > 0) || (i > 0 && x.t - l[i - 1].t !== DAY))) throw new AppError("Los precios de " + c + " llegaron incompletos. Se vuelve a intentar en un minuto.", 503);
    }
    return { prices: each((c) => lists[c].at(-1)!.c), closes: each((c) => lists[c].slice(0, -1).map((x) => x.c)), day, at: Date.now() };
  }
  const strengths = (r: Read) => each((c) => strengthOf(r.closes[c]));
  function decide(r: Read) {
    const s = saved();
    if (!s?.on || r.day <= s.day) return;
    const want = strengths(r);
    if (COINS.some((c) => want[c] === null)) return void (message = "Faltan días de precios para decidir.");
    const { book, fills } = rebalance(s, r.prices, want as Record<Coin, number>);
    db.tx(() => {
      for (const f of fills) db.run("INSERT INTO trend_trades(at,coin,side,units,price,value,cost) VALUES(?,?,?,?,?,?,?)", now(), f.coin, f.side, f.units, f.price, f.value, f.cost);
      db.run("INSERT INTO trend_days(t,v,hold) VALUES(?,?,?) ON CONFLICT(t) DO UPDATE SET v=excluded.v, hold=excluded.hold", Math.floor(Date.now() / 1000), worth(book, r.prices), COINS.reduce((a, c) => a + s.held[c] * r.prices[c], 0));
      db.setSetting(KEY, { ...s, ...book, day: r.day } satisfies Saved);
    });
    for (const f of fills) notices.add({ kind: "operacion", title: "Tendencia: " + (f.side === "compra" ? "compró " : "vendió ") + f.coin, body: f.value.toFixed(2) + " USD simulados a " + f.price + ".", link: "tendencia" });
  }
  const refresh = () =>
    (running ??= (async () => {
      tried = Date.now();
      try {
        if (!enabled()) throw new AppError("Los datos públicos están apagados en Ajustes, Aplicación.", 409);
        const r = await look();
        if (closed) return;
        read = r;
        message = null;
        decide(r);
      } catch (e) {
        message = errorText(e);
      } finally {
        running = null;
        if (!closed) bus.changed("tendencia");
      }
    })());

  async function pages(c: Coin): Promise<Candle[]> {
    let list: Candle[] = [];
    for (let i = 0; i < 12; i++) {
      const got = (await feed.candles(idOf(c), DAY, 1000, list[0]?.t)).candles.filter((x) => x.t >= FIRST && (!list.length || x.t < list[0].t));
      if (!got.length) break;
      list = [...got, ...list];
      if (got.length < 1000) break;
    }
    return list;
  }
  /** Lo que habría pasado desde 2017. Se calcula una vez al día y no se guarda. */
  function lookBack() {
    const today = Math.floor(Date.now() / 1000 / DAY);
    if (historyRun || historyDay === today || Date.now() - historyTried < 10 * EVERY_MS || !enabled()) return;
    historyTried = Date.now();
    historyRun = Promise.all(COINS.map(pages))
      .then((l) => {
        history = past(replay(Object.fromEntries(COINS.map((c, i) => [c, l[i].filter((x) => x.t < today * DAY)])) as Record<Coin, Candle[]>));
        historyDay = today;
        if (!closed) bus.changed("tendencia");
      })
      .catch(() => undefined) // la pantalla dice que no se pudo leer
      .finally(() => (historyRun = null));
  }

  return {
    state(): TrendState {
      if (Date.now() - tried > EVERY_MS) void refresh();
      lookBack();
      const s = saved();
      const st = read && strengths(read);
      return {
        on: Boolean(s?.on), startedAt: s?.startedAt ?? null, start: s?.start ?? 0, cash: s?.cash ?? 0,
        value: s && read ? worth(s, read.prices) : null,
        hold: s && read ? COINS.reduce((a, c) => a + s.held[c] * read!.prices[c], 0) : null,
        coins: COINS.map((c) => ({ coin: c, price: read?.prices[c] ?? null, units: s?.units[c] ?? 0, value: s && read ? s.units[c] * read.prices[c] : null, strength: st?.[c] ?? null })),
        priceAt: read ? new Date(read.at).toISOString() : null,
        nextAt: new Date((Math.floor(Date.now() / 1000 / DAY) + 1) * DAY * 1000).toISOString(),
        message,
        days: db.all("SELECT t,v,hold FROM trend_days ORDER BY t DESC LIMIT 1000").reverse() as unknown as TrendState["days"],
        trades: db.all("SELECT * FROM trend_trades ORDER BY id DESC LIMIT 100") as unknown as TrendTrade[],
        past: history,
      };
    },
    /** Empieza con dinero simulado y toma posición enseguida, o reanuda lo que estaba en pausa. */
    async start(amount: number) {
      const s = saved();
      if (s) db.setSetting(KEY, { ...s, on: true });
      else {
        if (!enabled()) throw new AppError("Activa los datos públicos en Ajustes, Aplicación: de ahí salen los precios.", 409);
        const r = await look();
        if (!saved()) db.setSetting(KEY, { ...newBook(amount), on: true, start: amount, startedAt: now(), day: 0, held: each((c) => amount / COINS.length / (1 + COST) / r.prices[c]) } satisfies Saved);
      }
      await running; // una lectura que empezó antes de encender no habría decidido
      await refresh();
    },
    pause() {
      const s = saved();
      if (s) db.setSetting(KEY, { ...s, on: false });
      bus.changed("tendencia");
    },
    /** Borra la simulación para empezar otra. */
    reset() {
      db.tx(() => {
        db.run("DELETE FROM trend_trades");
        db.run("DELETE FROM trend_days");
        db.setSetting(KEY, null);
      });
      bus.changed("tendencia");
    },
    tick() {
      if (saved()?.on && Date.now() - tried > EVERY_MS) void refresh();
    },
    async close() {
      closed = true;
      await running;
      await historyRun;
    },
  };
}
