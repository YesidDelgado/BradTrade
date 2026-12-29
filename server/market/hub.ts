/** Única puerta a los datos de mercado: elige la fuente, guarda historial y sabe qué tan reciente es cada precio. */
import type { Candle, Env, Instrument, LiveQuote, Source } from "../../shared/types.ts";
import type { BrokerConnector, CandleBatch, FeedInstrument, MarketFeed, Quote } from "../broker/types.ts";
import type { Bus } from "../bus.ts";
import { now, type Db } from "../db.ts";
import { AppError, errorText } from "../errors.ts";

const LIST_MS = 60_000;
const CACHE = 1000;
/** El laboratorio mide con 60.000 velas por mercado. */
const KEEP = 62_000;
/** Más que un fin de semana sin velas guardadas: falta historial en medio. */
const GAP_SEC = 2.2 * 86_400;
const WATCH_MS = 90_000;
/** Lo público no trae aviso de cierre: sin velas nuevas en este tiempo, el precio se da por viejo. */
export type Live = { price: number; at: number };

export function createHub(deps: { db: Db; bus: Bus; env(): Env; brokers: Record<Env, BrokerConnector>; publicFeed: MarketFeed }) {
  const { db, bus, brokers, publicFeed } = deps;
  const series = new Map<string, { list: Candle[]; at: number; fetched: number }>();
  const quotes = new Map<string, Live>();
  const stored = new Map<string, number>();
  const watchers = new Map<string, { until: number; feed: MarketFeed; id: string; tf: number }>();
  const pending = new Map<string, Promise<CandleBatch>>();
  let list: FeedInstrument[] = [];
  let listAt = 0;
  let loading: Promise<void> | null = null;
  let next: Promise<void> | null = null;
  let message: string | null = null;
  const favorites = new Set(db.all("SELECT instrument_id FROM favorites").map((r) => String(r.instrument_id)));

  const broker = (): BrokerConnector | null => (brokers[deps.env()].ready() ? brokers[deps.env()] : ([brokers.demo, brokers.real].find((b) => b.ready()) ?? null));
  function feedOf(id: string): MarketFeed {
    if (id.startsWith("pub:")) {
      if (!publicFeed.ready()) throw new AppError("Los datos públicos están apagados en Ajustes, Aplicación.", 409);
      return publicFeed;
    }
    const b = broker();
    if (!b) throw new AppError("Conecta IQ Option para ver este instrumento.", 409);
    return b;
  }
  const key = (id: string, tf: number) => id + "|" + tf;
  const clock = (id: string) => (id.startsWith("iq:") ? (broker()?.serverNow() ?? Date.now()) : Date.now()) / 1000;

  async function load() {
    const feeds: MarketFeed[] = [];
    const b = broker();
    if (b) feeds.push(b);
    if (publicFeed.ready()) feeds.push(publicFeed);
    if (!feeds.length) {
      list = [];
      message = "Conecta IQ Option o activa los datos públicos.";
      return;
    }
    const all = await Promise.allSettled(feeds.map((f) => f.instruments()));
    const good = all.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    const bad = all.find((r) => r.status === "rejected");
    message = bad ? errorText(bad.reason) : null;
    if (good.length) {
      const before = new Map(list.map((i) => [i.id, i.open]));
      list = good;
      listAt = Date.now();
      db.tx(() => {
        for (const i of good) db.run("INSERT INTO instruments(id,source,symbol,category,data,seen_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET symbol=excluded.symbol, category=excluded.category, data=excluded.data, seen_at=excluded.seen_at", i.id, i.source, i.symbol, i.category, JSON.stringify(i), now());
      });
      for (const i of good) if (before.has(i.id) && before.get(i.id) !== i.open) openFns.forEach((f) => f({ ...i, favorite: favorites.has(i.id) }));
      bus.changed("mercado", "estado");
    }
  }
  const openFns: ((i: Instrument) => void)[] = [];

  function keep(id: string, tf: number, c: Candle[], at: number, fetched = Date.now()) {
    const k = key(id, tf);
    const map = new Map((series.get(k)?.list ?? []).map((x) => [x.t, x]));
    for (const x of c) map.set(x.t, x);
    const merged = [...map.values()].sort((a, b) => a.t - b.t).slice(-CACHE);
    series.set(k, { list: merged, at, fetched });
    const last = merged.at(-1);
    if (last && at >= (quotes.get(id)?.at ?? 0)) quotes.set(id, { price: last.c, at });
  }
  /** Guarda solo velas cerradas y nuevas. */
  function store(id: string, tf: number, c: Candle[], backfill = false) {
    const k = key(id, tf);
    const limit = clock(id) - tf;
    const since = stored.get(k) ?? Number(db.get("SELECT max(t) m FROM candles WHERE instrument_id=? AND tf=?", id, tf)?.m ?? 0);
    const fresh = c.filter((x) => x.t <= limit && (backfill || x.t > since));
    if (!fresh.length) return;
    const q = db.sql.prepare("INSERT INTO candles(instrument_id,tf,t,o,h,l,c,v) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET o=excluded.o,h=excluded.h,l=excluded.l,c=excluded.c,v=excluded.v");
    db.tx(() => fresh.forEach((x) => q.run(id, tf, x.t, x.o, x.h, x.l, x.c, x.v)));
    stored.set(k, Math.max(since, fresh.at(-1)!.t));
  }

  function onQuote(q: Quote) {
    quotes.set(q.id, { price: q.candle.c, at: q.at });
    const s = series.get(key(q.id, q.timeframe));
    // El flujo solo continúa una serie ya leída y sin huecos; si falta algo, la próxima lectura lo repone.
    if (s?.list.length && q.candle.t - s.list.at(-1)!.t <= q.timeframe) keep(q.id, q.timeframe, [q.candle], q.at, s.fetched);
    if (watchers.has(key(q.id, q.timeframe))) bus.emit({ type: "vela", quote: { id: q.id, timeframe: q.timeframe, candle: q.candle, at: q.at } satisfies LiveQuote });
  }
  for (const f of [brokers.demo, brokers.real, publicFeed]) f.onQuote(onQuote);

  const sweep = setInterval(() => {
    for (const [k, w] of watchers) {
      if (w.until > Date.now()) continue;
      w.feed.unwatch(w.id, w.tf);
      watchers.delete(k);
    }
  }, 15_000);
  sweep.unref();

  const self = {
    refresh: (force = false): Promise<void> => {
      if (!force && Date.now() - listAt < LIST_MS) return loading ?? Promise.resolve();
      // La lectura en curso pudo empezar antes de conectar: lo que se pide a propósito necesita una nueva.
      if (force && loading) return (next ??= loading.then(() => ((next = null), self.refresh(true))));
      return (loading ??= load()
        .catch((e: unknown) => void (message = errorText(e)))
        .finally(() => (loading = null)));
    },
    /** Al cambiar de conexión, la lista anterior deja de valer. */
    reset() {
      listAt = 0;
      for (const [k, w] of watchers) if (k.startsWith("iq:")) {
        w.feed.unwatch(w.id, w.tf);
        watchers.delete(k);
      }
    },
    instruments: (): Instrument[] => list.map((i) => ({ ...i, favorite: favorites.has(i.id) })),
    find: (id: string): Instrument | null => {
      const i = list.find((x) => x.id === id);
      return i ? { ...i, favorite: favorites.has(id) } : null;
    },
    onOpenChange: (f: (i: Instrument) => void) => void openFns.push(f),
    listAge: () => Date.now() - listAt,
    source: (): Source | null => (broker() ? "iqoption" : publicFeed.ready() ? "publico" : null),
    message: () => message,
    quote: (id: string) => quotes.get(id) ?? null,
    clock,

    /** Últimas velas. maxAge: hasta cuándo sirve lo ya leído, en milisegundos. */
    async candles(id: string, tf: number, count: number, maxAge = 5_000): Promise<{ closed: Candle[]; live: Candle | null; at: number }> {
      const k = key(id, tf);
      const s = series.get(k);
      const t = clock(id);
      const current = Math.floor(t / tf) * tf;
      const fresh = s && Date.now() - s.fetched < maxAge && s.list.length >= Math.min(count, CACHE) && s.list.at(-1)!.t >= current - tf;
      if (!fresh) {
        const want = Math.min(CACHE, count + 1);
        const pk = k + "|" + want;
        let p = pending.get(pk);
        if (!p) {
          p = feedOf(id).candles(id, tf, want);
          pending.set(pk, p);
          p.finally(() => pending.delete(pk)).catch(() => undefined);
        }
        const r = await p;
        keep(id, tf, r.candles, r.at);
        store(id, tf, r.candles);
      }
      const now2 = series.get(k)!;
      const end = clock(id);
      const closed = now2.list.filter((x) => x.t + tf <= end).slice(-count);
      const last = now2.list.at(-1) ?? null;
      return { closed, live: last && last.t + tf > end ? last : null, at: now2.at };
    },

    /** Historial largo para pruebas: usa lo guardado y pide a la fuente lo que falte hacia atrás. */
    async history(id: string, tf: number, count: number): Promise<Candle[]> {
      const recent = await self.candles(id, tf, 1000, 60_000);
      const read = () => db.all("SELECT t,o,h,l,c,v FROM candles WHERE instrument_id=? AND tf=? ORDER BY t DESC LIMIT ?", id, tf, count).reverse() as unknown as Candle[];
      store(id, tf, recent.closed, true);
      // Días con BradTrade cerrado dejan un hueco entre lo guardado y lo recién leído.
      for (let edge = recent.closed[0]?.t, i = 0; edge && i < 12; i++) {
        const before = db.get("SELECT max(t) m FROM candles WHERE instrument_id=? AND tf=? AND t<?", id, tf, edge)?.m;
        if (!before || edge - Number(before) <= GAP_SEC) break;
        const page = (await feedOf(id).candles(id, tf, 1000, edge)).candles.filter((x) => x.t < edge!);
        if (!page.length) break;
        store(id, tf, page, true);
        edge = page[0].t;
      }
      let have = read();
      for (let i = 0; i < Math.ceil(count / 1000) + 2 && have.length < count; i++) {
        const oldest = have[0]?.t;
        if (!oldest) break;
        const r = await feedOf(id).candles(id, tf, 1000, oldest);
        const older = r.candles.filter((x) => x.t < oldest);
        if (!older.length) break;
        store(id, tf, older, true);
        const next = read();
        if (next.length === have.length) break;
        have = next;
      }
      return have;
    },
    /** Mantiene el flujo en vivo mientras alguien lo mire: hay que renovarlo. */
    watch(id: string, tf: number) {
      const k = key(id, tf);
      const w = watchers.get(k);
      if (w) return void (w.until = Date.now() + WATCH_MS);
      const feed = feedOf(id);
      feed.watch(id, tf);
      watchers.set(k, { until: Date.now() + WATCH_MS, feed, id, tf });
    },
    favorite(id: string, on: boolean) {
      if (on) {
        favorites.add(id);
        db.run("INSERT INTO favorites(instrument_id) VALUES(?) ON CONFLICT DO NOTHING", id);
      } else {
        favorites.delete(id);
        db.run("DELETE FROM favorites WHERE instrument_id=?", id);
      }
      bus.changed("mercado");
    },
    prune() {
      for (const r of db.all("SELECT instrument_id i, tf, count(*) n FROM candles GROUP BY 1,2 HAVING n > ?", KEEP)) {
        db.run("DELETE FROM candles WHERE instrument_id=? AND tf=? AND t < (SELECT t FROM candles WHERE instrument_id=? AND tf=? ORDER BY t DESC LIMIT 1 OFFSET ?)", r.i, r.tf, r.i, r.tf, KEEP);
      }
    },
    close: () => clearInterval(sweep),
  };
  return self;
}
export type Hub = ReturnType<typeof createHub>;
