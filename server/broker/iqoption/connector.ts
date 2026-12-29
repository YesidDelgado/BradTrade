/**
 * IQOptionConnector. Hay uno por entorno, con su propia sesión y su propia conexión. El entorno se fija al crearlo y decide
 * el único tipo de saldo con el que puede operar: una orden DEMO no tiene cómo llegar al saldo REAL, ni al revés.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import type { BrokerState, BrokerStatus, Env, MarketCost, OptionKind } from "../../../shared/types.ts";
import { DURATIONS, expiryFor, lastsAsPlanned } from "../../../shared/options.ts";
import type { Bus } from "../../bus.ts";
import type { Config } from "../../config.ts";
import { now, type Db, type Secrets } from "../../db.ts";
import { AppError, errorText } from "../../errors.ts";
import type { Notices } from "../../notices.ts";
import { BrokerError, type BrokerConnector, type CandleBatch, type FeedInstrument, type Located, type OrderAck, type OrderClosed, type OrderRequest, type Quote } from "../types.ts";
import { loginWithWindow } from "./login.ts";
import * as parse from "./parse.ts";
import { parsePasted } from "./session.ts";
import { createSocket, isObj, type Json, type Message, type Socket } from "./socket.ts";

/** Tipo de saldo que informa IQ Option: 1 dinero real, 4 práctica. */
const BALANCE_TYPE: Record<Env, number> = { real: 1, demo: 4 };
const TYPES = { turbo: "turbo-option", binary: "binary-option", digital: "digital-option" } as const;
const BEAT_MS = 15_000;
const SILENCE_MS = 25_000;
const ORDER_TIMEOUT_MS = 8_000;
type Profile = { userId: string; name: string };
export type Diagnostic = { label: string; ok: boolean; detail: string; ms: number };

export type IqConnector = ReturnType<typeof createIqConnector>;
export function createIqConnector(deps: { env: Env; config: Config; db: Db; secrets: Secrets; bus: Bus; notices: Notices; loginArgs?: string[]; retryMs?: number }) {
  const { env, config, db, secrets, bus, notices } = deps;
  const { endpoints } = config;
  const SECRET = "iq.sesion." + env;
  const label = env.toUpperCase();
  const profileDir = path.join(config.dataDir, "navegador-" + env);
  const retryBase = deps.retryMs ?? 2_000;

  let ssid = secrets.get(SECRET);
  let savedAt = db.getSetting<string>("iq.guardada." + env);
  let socket: Socket | null = null;
  let state: BrokerState = "sin-conectar";
  let message: string | null = null;
  let user: Profile | null = null;
  let balance: parse.Balance | null = null;
  let balanceAt: string | null = null;
  let missed = 0;
  let latency: number | null = null;
  let connectedAt: string | null = null;
  let reconnects = 0;
  let attempts = 0;
  let retry: NodeJS.Timeout | undefined;
  let beat: NodeJS.Timeout | undefined;
  let stopped = false;
  let login: { abort: AbortController; done: Promise<void> } | null = null;
  let loginMessage: string | null = null;
  let generation = 0;
  const watched = new Map<string, number>();
  const quoteFns: ((q: Quote) => void)[] = [];
  const closedFns: ((c: OrderClosed) => void)[] = [];
  const payouts = new Map<number, { value: number; at: number }>();
  const payoutWaiters = new Map<number, (() => void)[]>();
  /** Último precio de compra y de venta por instrumento. */
  const touches = new Map<number, { ask: number; bid: number; live: boolean }>();

  const changed = () => bus.changed("estado");
  const event = (name: string, detail = "") => void db.run("INSERT INTO sessions(env,event,detail,at) VALUES(?,?,?,?)", env, name, detail.slice(0, 300), now());
  const set = (s: BrokerState, m: string | null = null) => {
    if (s === state && m === message) return;
    state = s;
    message = m;
    changed();
  };

  // ---------- turnos: pocas lecturas a la vez y espaciadas, para no cargar la plataforma ----------
  let running = 0;
  let nextAt = 0;
  const queue: (() => void)[] = [];
  async function slot<T>(work: () => Promise<T>): Promise<T> {
    if (running >= 5) await new Promise<void>((r) => queue.push(r));
    running++;
    try {
      const wait = nextAt - Date.now();
      nextAt = Math.max(Date.now(), nextAt) + 80;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      return await work();
    } finally {
      running--;
      queue.shift()?.();
    }
  }
  const live = (): Socket => {
    if (!socket || state !== "conectado") throw new BrokerError("red", "IQ Option " + label + " no está conectado.");
    return socket;
  };
  const read = <T>(name: string, version: string | null, body: Json, accept: string[], ms?: number) => slot(() => live().request<T>(name, version, body, accept, ms));

  // ---------- sesión ----------
  /** Abre una conexión y presenta la sesión. Null = IQ Option no la reconoce. */
  async function present(id: string, onEvent: (m: Message) => void, onClose: (r: string) => void): Promise<{ s: Socket; profile: Profile } | null> {
    let answer!: (p: Profile | null) => void;
    let fail!: (e: Error) => void;
    const got = new Promise<Profile | null>((r, j) => {
      answer = r;
      fail = j;
    });
    got.catch(() => undefined);
    const s = createSocket({
      url: endpoints.iqSocket,
      origin: endpoints.iqSite,
      onEvent(m) {
        if (m.name === "profile") {
          const p = m.msg;
          const uid = isObj(p) ? (p.user_id ?? p.id) : undefined;
          answer(isObj(p) && uid !== undefined ? { userId: String(uid), name: String(p.name ?? p.first_name ?? "Cuenta") } : null);
        } else if (m.name === "authenticated" && m.msg === false) answer(null);
        onEvent(m);
      },
      onClose(r) {
        fail(new BrokerError("red", r));
        onClose(r);
      },
    });
    const timer = setTimeout(() => fail(new BrokerError("red", "IQ Option no confirmó la sesión a tiempo.")), 20_000);
    try {
      await s.opened;
      s.send("ssid", id);
      const profile = await got;
      if (!profile) {
        s.close();
        return null;
      }
      return { s, profile };
    } catch (e) {
      s.close();
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async function readBalance(s: Socket): Promise<parse.Balance> {
    const list = parse.parseBalances(await s.request("get-balances", "1.0", {}, ["balances"]));
    const own = list.filter((b) => b.type === BALANCE_TYPE[env]);
    if (own.length !== 1) throw new BrokerError("validacion", own.length ? "Hay varios saldos " + label + " y no se puede saber cuál usar." : "La cuenta no tiene saldo " + label + ".");
    return own[0];
  }

  async function connect(): Promise<void> {
    if (!ssid || stopped) return;
    clearTimeout(retry);
    const mine = ++generation;
    const old = socket;
    socket = null;
    old?.close();
    set(attempts ? "reconectando" : "conectando");
    try {
      const r = await present(ssid, onEvent, (reason) => {
        if (mine === generation && socket) lost(reason);
      });
      if (mine !== generation) return r?.s.close();
      if (!r) return expired();
      const known = db.get("SELECT user_id FROM accounts WHERE env=?", env);
      if (known && known.user_id !== r.profile.userId) {
        r.s.close();
        event("identidad", "La sesión es de otra cuenta");
        set("error", "La sesión guardada es de otra cuenta. Desconecta y vuelve a iniciar sesión.");
        return;
      }
      balance = await readBalance(r.s);
      balanceAt = now();
      missed = 0;
      if (mine !== generation) return r.s.close();
      user = r.profile;
      socket = r.s;
      db.run(
        "INSERT INTO accounts(env,user_id,name,balance_id,balance,currency,verified_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(env) DO UPDATE SET name=excluded.name, balance_id=excluded.balance_id, balance=excluded.balance, currency=excluded.currency, verified_at=excluded.verified_at",
        env, user.userId, user.name, balance.id, balance.amount, balance.currency, now(),
      );
      r.s.send("setOptions", { sendResults: true });
      for (const t of Object.values(TYPES)) r.s.subscribe("portfolio.position-changed", { instrument_type: t, user_balance_id: Number(balance.id) }, "2.0");
      for (const key of watched.keys()) stream(key, true);
      if (attempts) reconnects++;
      attempts = 0;
      connectedAt = now();
      notices.forget("sesion-" + env);
      notices.forget("caida-" + env);
      event("conectado");
      set("conectado");
      clearInterval(beat);
      beat = setInterval(() => void check(), BEAT_MS);
      connectedFn?.();
    } catch (e) {
      if (mine !== generation) return;
      lost(errorText(e));
    }
  }
  let connectedFn: (() => void) | null = null;

  function expired() {
    clearInterval(beat);
    socket = null;
    event("vencida");
    set("vencida", "IQ Option ya no reconoce la sesión. Inicia sesión de nuevo.");
    notices.add({ kind: "sesion", level: "critico", title: "La sesión " + label + " de IQ Option venció", body: "Inicia sesión de nuevo en Ajustes, IQ Option.", link: "conector", dedupe: "sesion-" + env });
  }
  function lost(reason: string) {
    clearInterval(beat);
    generation++;
    const s = socket;
    socket = null;
    s?.close();
    if (stopped || !ssid) return;
    attempts++;
    event("caida", reason);
    set("reconectando", reason);
    if (attempts === 3) notices.add({ kind: "conexion", level: "critico", title: "Sin conexión con IQ Option " + label, body: reason + " BradTrade sigue intentando y no envía órdenes.", link: "conector", dedupe: "caida-" + env });
    // Espera creciente con algo de azar: reconectar no debe parecer un ataque.
    retry = setTimeout(() => void connect(), Math.min(60_000, retryBase * 2 ** Math.min(attempts - 1, 6)) * (0.8 + Math.random() * 0.4));
  }
  async function check() {
    const s = socket;
    if (!s) return;
    if (s.silence() > SILENCE_MS) return lost("IQ Option dejó de responder.");
    const at = Date.now();
    try {
      const b = await readBalance(s);
      if (s !== socket) return;
      const before = balance;
      latency = Date.now() - at;
      balance = b;
      balanceAt = now();
      missed = 0;
      if (before?.amount !== b.amount) db.run("UPDATE accounts SET balance=? WHERE env=?", b.amount, env);
      changed();
    } catch (e) {
      // Una lectura perdida no es una caída: se corta a la segunda seguida, o si la conexión ya se cerró.
      if (s === socket && (++missed >= 2 || !s.isOpen())) lost(errorText(e));
    }
  }
  /** El saldo cambia al abrir y al cerrar: se lee enseguida y otra vez poco después, por si IQ Option tarda en anotarlo. */
  const rereads: NodeJS.Timeout[] = [];
  function reread() {
    rereads.splice(0).forEach(clearTimeout);
    for (const ms of [250, 2_500]) rereads.push(setTimeout(() => void check(), ms));
  }

  // ---------- datos ----------
  const parts = (key: string) => key.split("|").map(Number) as [number, number];
  const keyOf = (id: string, tf: number) => activeOf(id) + "|" + tf;
  function activeOf(id: string): number {
    const m = /^iq:(\d+)$/.exec(id);
    if (!m) throw new BrokerError("validacion", "Ese instrumento no es de IQ Option.");
    return Number(m[1]);
  }
  function stream(key: string, on: boolean) {
    const [active_id, size] = parts(key);
    try {
      socket?.[on ? "subscribe" : "unsubscribe"]("candle-generated", { active_id: String(active_id), size });
    } catch {
      // sin conexión: al reconectar se vuelven a pedir
    }
  }
  function onEvent(m: Message) {
    if (m.name === "candle-generated" && isObj(m.msg)) {
      const c = parse.parseCandle(m.msg);
      const touch = parse.parseTouch(m.msg);
      if (touch) touches.set(Number(m.msg.active_id), touch);
      if (c) for (const f of quoteFns) f({ id: "iq:" + Number(m.msg.active_id), timeframe: Number(m.msg.size), candle: c.candle, at: c.at ?? Date.now() });
    } else if (m.name === "position-changed") {
      const p = parse.parsePosition(m.msg);
      if (p) for (const brokerId of p.ids) emitClosed({ kind: p.kind, brokerId, result: p.result, pnl: p.pnl, openPrice: p.openPrice, closePrice: p.closePrice });
    } else if (m.name === "socket-option-closed") {
      const c = parse.parseOptionRow(m.msg, true)?.closed;
      if (c) for (const kind of ["turbo", "binary"] as const) emitClosed({ ...c, kind });
    } else if (m.name === "client-price-generated" && isObj(m.msg)) {
      const value = parse.parseDigitalPayout(m.msg);
      const id = Number(m.msg.asset_id ?? m.msg.active_id);
      if (value !== null && Number.isInteger(id)) {
        payouts.set(id, { value, at: Date.now() });
        payoutWaiters.get(id)?.forEach((f) => f());
        payoutWaiters.delete(id);
      }
    } else if (m.name === "balance-changed" && isObj(m.msg) && isObj(m.msg.current_balance)) {
      const [b] = parse.parseBalances([m.msg.current_balance]);
      if (b && balance && b.id === balance.id) {
        balance = { ...balance, amount: b.amount };
        balanceAt = now();
        changed();
      }
    }
  }
  const emitClosed = (c: OrderClosed) => {
    closedFns.forEach((f) => f(c));
    reread();
  };

  async function digitalPayout(active: number): Promise<number | null> {
    const have = payouts.get(active);
    if (have && Date.now() - have.at < 10_000) return have.value;
    const s = live();
    const filters = { instrument_type: "digital-option", asset_id: active };
    const got = new Promise<void>((r) => {
      payoutWaiters.set(active, [...(payoutWaiters.get(active) ?? []), r]);
      setTimeout(r, 4_000);
    });
    s.subscribe("price-splitter.client-price-generated", filters, "1.0");
    await got;
    try {
      s.unsubscribe("price-splitter.client-price-generated", filters, "1.0");
    } catch {
      // se cayó mientras tanto
    }
    const p = payouts.get(active);
    return p && Date.now() - p.at < 10_000 ? p.value : null;
  }

  async function instruments(): Promise<FeedInstrument[]> {
    const at = live().now() / 1000;
    const marginal = (k: "forex" | "crypto" | "cfd") => read<unknown>("marginal-" + k + "-instruments.get-underlying-list", "1.0", {}, ["underlying-list"]).then((m) => parse.parseMarginal(k, m, at));
    const all = await Promise.allSettled([
      read<unknown>("get-initialization-data", "3.0", {}, ["initialization-data"], 30_000).then(parse.parseOptions),
      read<unknown>("digital-option-instruments.get-underlying-list", "3.0", { filter_suspended: true }, ["underlying-list"], 30_000).then((m) => parse.parseDigital(m, at)),
      marginal("forex"),
      marginal("crypto"),
      marginal("cfd"),
    ]);
    const found = all.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    if (!found.length) throw new BrokerError("red", "IQ Option no entregó la lista de instrumentos.");
    return parse.merge(found, at);
  }

  async function candles(id: string, timeframe: number, count: number, to?: number): Promise<CandleBatch> {
    const active_id = activeOf(id);
    const m = await read<unknown>("get-candles", "2.0", { active_id, split_normalization: true, size: timeframe, to: Math.floor(to ?? live().now() / 1000), count: Math.min(1000, count) }, ["candles"]);
    const list = (isObj(m) && Array.isArray(m.candles) ? m.candles : []).map(parse.parseCandle).filter((x) => x !== null);
    list.sort((a, b) => a.candle.t - b.candle.t);
    return { candles: list.map((x) => x.candle), at: list.at(-1)?.at ?? 0 };
  }

  /** Costos vigentes de instrumentos con margen, como fracción del precio. Solo lee. Lo que falte no aparece en la respuesta. */
  async function costs(ids: string[]): Promise<Map<string, MarketCost & { live: boolean }>> {
    const fees = new Map<number, parse.Fees>();
    for (const k of ["forex", "crypto", "cfd"]) {
      const name = "marginal-" + k + "-instruments.";
      const [list, nightly] = await Promise.all([read<unknown>(name + "get-instruments-list", "1.0", {}, ["instruments-list"], 30_000), read<unknown>(name + "get-overnight-fee", "1.0", {}, ["overnight-fee"], 30_000)]).catch(() => [null, null]);
      for (const [id, f] of parse.parseFees(list, nightly)) fees.set(id, f);
    }
    const wanted = ids.filter((id) => fees.has(activeOf(id)));
    for (const id of wanted) touches.delete(activeOf(id));
    try {
      for (const id of wanted) {
        self.watch(id, 60);
        await new Promise((r) => setTimeout(r, 40));
      }
      for (let i = 0; i < 40 && wanted.some((id) => !touches.has(activeOf(id))); i++) await new Promise((r) => setTimeout(r, 200));
    } finally {
      for (const id of wanted) self.unwatch(id, 60);
    }
    return new Map(
      wanted.flatMap((id) => {
        const f = fees.get(activeOf(id))!;
        const t = touches.get(activeOf(id));
        // El margen se cuenta al entrar y al salir: es la lectura más cara de las posibles.
        return t ? [[id, { spread: (t.ask - t.bid + 2 * f.markup) / t.bid, open: f.open, nightLong: f.nightLong, nightShort: f.nightShort, live: t.live }] as const] : [];
      }),
    );
  }

  // ---------- órdenes ----------
  async function placeOrder(o: OrderRequest): Promise<OrderAck> {
    if (o.env !== env) throw new BrokerError("validacion", "Orden " + o.env.toUpperCase() + " en la conexión " + label + ": bloqueada.");
    const s = live();
    if (s.clockAge() > 10_000) throw new BrokerError("validacion", "El reloj de IQ Option no llega: conexión poco fiable.");
    const active = activeOf(o.instrumentId);
    const minutes = o.durationSec / 60;
    if (!DURATIONS[o.kind].includes(minutes)) throw new BrokerError("validacion", "Esa duración no existe para esta modalidad.");
    if (!(o.amount > 0) || !Number.isFinite(o.amount)) throw new BrokerError("validacion", "Monto no válido.");
    // Se vuelve a leer el saldo: el tipo de cuenta se comprueba en cada orden, no se recuerda.
    const b = await readBalance(s);
    if (b.id !== balance?.id) throw new BrokerError("validacion", "El saldo " + label + " cambió de identificador. Reconecta antes de operar.");
    if (b.amount < o.amount) throw new BrokerError("validacion", "Saldo insuficiente.");
    const expiry = expiryFor(o.kind, s.now() / 1000, o.durationSec);
    if (o.exact && !lastsAsPlanned(o.kind, s.now() / 1000, o.durationSec)) throw new BrokerError("validacion", "El vencimiento más cercano no dura lo que pide la estrategia.");
    const guard = () => {
      if (s !== socket) throw new BrokerError("validacion", "La conexión cambió.");
      o.guard();
    };
    let m: unknown;
    try {
      if (o.kind === "digital") {
        const body = { amount: String(o.amount), asset_id: active, instrument_id: parse.digitalInstrument(active, expiry, minutes, o.direction), instrument_index: 0, user_balance_id: Number(b.id) };
        m = await s.request("digital-options.place-digital-option", "2.0", body, ["digital-option-placed"], ORDER_TIMEOUT_MS, guard);
      } else {
        const body = { price: o.amount, active_id: active, expired: expiry, direction: o.direction === "alza" ? "call" : "put", option_type_id: o.kind === "turbo" ? 3 : 1, user_balance_id: Number(b.id) };
        m = await s.request("binary-options.open-option", "1.0", body, ["option"], ORDER_TIMEOUT_MS, guard);
      }
    } catch (e) {
      // Ya se había escrito en la conexión: pudo ejecutarse.
      if (e instanceof BrokerError && e.kind === "red") throw new BrokerError("incierto", "Se envió y no hubo confirmación.");
      throw e;
    }
    const id = isObj(m) ? m.id : null;
    if (typeof id !== "number" && typeof id !== "string") {
      const why = isObj(m) && typeof m.message === "string" ? m.message.slice(0, 200) : null;
      if (why) throw new BrokerError("rechazo", why);
      throw new BrokerError("incierto", "IQ Option respondió sin número de operación.");
    }
    const value = isObj(m) && typeof m.value === "number" ? m.value : null;
    const exp = isObj(m) && typeof m.exp === "number" ? m.exp : expiry;
    reread();
    return { brokerId: String(id), balanceId: b.id, expiryAt: exp * 1000, openPrice: value };
  }

  const history = (kind: OptionKind) => read<unknown>("portfolio.get-history-positions", null, { instrument_types: [TYPES[kind]], limit: 50, offset: 0, start: 0, end: 0, user_balance_id: Number(balance!.id) }, ["history-positions"]);
  async function options() {
    const m = await read<unknown>("get-options", null, { limit: 50, instrument_type: "binary,turbo", user_balance_id: Number(balance!.id) }, ["options"]);
    if (!isObj(m) || !Array.isArray(m.closed_options)) return null;
    const rows = (list: unknown, c: boolean) => (Array.isArray(list) ? list : []).map((x) => parse.parseOptionRow(x, c)).filter((x) => x !== null);
    return { open: rows(m.open_options, false), closed: rows(m.closed_options, true) };
  }
  const positions = (m: unknown) => (isObj(m) && Array.isArray(m.positions) ? m.positions : null);

  async function resolve(kind: OptionKind, brokerId: string): Promise<OrderClosed | null> {
    if (kind !== "digital") {
      const row = (await options().catch(() => null))?.closed.find((r) => r.id === brokerId);
      if (row?.closed) return { ...row.closed, kind };
    }
    for (const raw of positions(await history(kind)) ?? []) {
      const p = parse.parsePosition(raw);
      if (p?.ids.includes(brokerId)) return { kind, brokerId, result: p.result, pnl: p.pnl, openPrice: p.openPrice, closePrice: p.closePrice };
    }
    return null;
  }

  async function locate(o: Parameters<BrokerConnector["locate"]>[0]): Promise<Located> {
    const active = activeOf(o.instrumentId);
    if (o.kind === "digital") return { found: "desconocido" }; // su historial no trae con certeza lo necesario para reconocerla
    const r = await options();
    if (!r) return { found: "desconocido" };
    const all = [...r.open, ...r.closed];
    if (all.some((x) => x.activeId === null || x.amount === null || x.created === null)) return { found: "desconocido" };
    const mine = all.filter((x) => x.activeId === active && x.amount === o.amount && (x.direction === null || x.direction === o.direction) && x.created! >= o.sentAt - 5_000 && x.created! <= o.sentAt + 30_000);
    if (!mine.length) return { found: "ninguna" };
    if (mine.length > 1) return { found: "desconocido" };
    return mine[0].closed ? { found: "cerrada", closed: { ...mine[0].closed, kind: o.kind } } : { found: "abierta", brokerId: mine[0].id };
  }

  /** Guarda una sesión ya comprobada y conecta. Otra cuenta reemplaza a la anterior, con registro. */
  async function adopt(id: string, how: string) {
    const r = await present(id, () => undefined, () => undefined);
    if (!r) throw new AppError("IQ Option no reconoce esa sesión. Inicia sesión de nuevo.", 502);
    let own: parse.Balance;
    try {
      own = await readBalance(r.s);
    } finally {
      r.s.close();
    }
    const known = db.get("SELECT user_id FROM accounts WHERE env=?", env);
    if (known && known.user_id !== r.profile.userId) {
      if (db.get("SELECT 1 FROM orders WHERE env=? AND status IN ('enviando','incierta','abierta')", env)) throw new AppError("Es otra cuenta y hay operaciones " + label + " sin cerrar con la anterior.", 409);
      db.run("DELETE FROM accounts WHERE env=?", env);
      db.audit("yo", "Cambió la cuenta de IQ Option", "Saldo " + own.currency, env);
    }
    ssid = id;
    savedAt = now();
    secrets.set(SECRET, id);
    db.setSetting("iq.guardada." + env, savedAt);
    attempts = 0;
    db.audit("yo", "Conectó IQ Option", how, env);
    await connect();
  }

  const self = {
    env,
    ready: () => state === "conectado",
    serverNow: () => socket?.now() ?? Date.now(),
    status: (): BrokerStatus => ({
      env,
      state,
      message,
      user: user && ssid ? { name: user.name, idMask: "…" + user.userId.slice(-4) } : null,
      balance: balance && ssid ? balance.amount : null,
      currency: balance?.currency ?? null,
      balanceAt: balance && ssid ? balanceAt : null,
      accountVerified: state === "conectado" && balance?.type === BALANCE_TYPE[env],
      latencyMs: state === "conectado" ? latency : null,
      connectedAt: state === "conectado" ? connectedAt : null,
      savedAt: ssid ? savedAt : null,
      reconnects,
      login: { running: login !== null, message: loginMessage },
    }),
    instruments,
    candles,
    costs,
    /** Pago vigente de una digital: se pide solo cuando hace falta. */
    digitalPayout: (id: string) => digitalPayout(activeOf(id)),
    watch(id: string, tf: number) {
      const key = keyOf(id, tf);
      const n = watched.get(key) ?? 0;
      watched.set(key, n + 1);
      if (!n && state === "conectado") stream(key, true);
    },
    unwatch(id: string, tf: number) {
      const key = keyOf(id, tf);
      const n = (watched.get(key) ?? 0) - 1;
      if (n > 0) watched.set(key, n);
      else if (watched.delete(key) && state === "conectado") stream(key, false);
    },
    onQuote: (f: (q: Quote) => void) => void quoteFns.push(f),
    onClosed: (f: (c: OrderClosed) => void) => void closedFns.push(f),
    onConnected: (f: () => void) => void (connectedFn = f),
    placeOrder,
    resolve,
    locate,
    connect,
    startWindowLogin() {
      if (login) throw new AppError("Ya hay una ventana de inicio de sesión abierta.", 409);
      const abort = new AbortController();
      loginMessage = "Inicia sesión en la ventana que se abrió. Se cierra sola al terminar.";
      const done = loginWithWindow({ site: endpoints.iqSite, page: endpoints.iqLogin, profileDir, signal: abort.signal, extraArgs: deps.loginArgs, verify: async (id) => {
        const r = await present(id, () => undefined, () => undefined);
        r?.s.close();
        return r !== null;
      } })
        .then((id) => adopt(id, "Inicio de sesión por ventana"))
        .then(() => void (loginMessage = null))
        .catch((e: unknown) => void (loginMessage = errorText(e)))
        .finally(() => {
          login = null;
          changed();
        });
      login = { abort, done };
      changed();
    },
    async cancelWindowLogin() {
      login?.abort.abort();
      await login?.done;
    },
    async connectPasted(text: string) {
      let id: string;
      try {
        id = parsePasted(text, endpoints.iqSite);
      } catch (e) {
        throw new AppError(errorText(e));
      }
      await adopt(id, "Sesión pegada");
    },
    async reconnect() {
      if (!ssid) throw new AppError("Inicia sesión primero.", 409);
      attempts = 0;
      await connect();
    },
    async disconnect() {
      if (db.get("SELECT 1 FROM orders WHERE env=? AND status IN ('enviando','incierta','abierta')", env)) throw new AppError("Hay operaciones " + label + " sin cerrar. Espera su resultado antes de desconectar.", 409);
      await self.cancelWindowLogin();
      drop();
      ssid = null;
      user = null;
      balance = null;
      loginMessage = null;
      secrets.delete(SECRET);
      db.run("DELETE FROM accounts WHERE env=?", env);
      await rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
      db.audit("yo", "Desconectó IQ Option", "Se borraron la sesión y el perfil del navegador", env);
      set("sin-conectar");
    },
    /** Comprueba en vivo cada lectura que usa BradTrade. No envía órdenes. */
    async diagnose(): Promise<Diagnostic[]> {
      const out: Diagnostic[] = [];
      const step = async (name: string, work: () => Promise<string>) => {
        const at = Date.now();
        try {
          out.push({ label: name, ok: true, detail: await work(), ms: Date.now() - at });
        } catch (e) {
          out.push({ label: name, ok: false, detail: errorText(e), ms: Date.now() - at });
        }
      };
      let sample: FeedInstrument | undefined;
      await step("Sesión reconocida", async () => {
        live();
        return user!.name + ", cuenta …" + user!.userId.slice(-4);
      });
      await step("Tipo de cuenta", async () => {
        const b = await readBalance(live());
        return label + " comprobado (tipo " + b.type + "), saldo " + b.amount + " " + b.currency;
      });
      await step("Reloj del bróker", async () => {
        const s = live();
        if (s.clockAge() > 10_000) throw new Error("No llega la hora del servidor.");
        return "Diferencia con este equipo: " + Math.round(s.now() - Date.now()) + " ms";
      });
      await step("Instrumentos", async () => {
        const list = await instruments();
        sample = list.find((i) => i.open && i.modes.some((m) => m.executable && m.open)) ?? list.find((i) => i.open) ?? list[0];
        const count = (k: string) => list.filter((i) => i.modes.some((m) => m.kind === k)).length;
        return list.length + " en total, " + list.filter((i) => i.open).length + " abiertos. Turbo " + count("turbo") + ", binaria " + count("binary") + ", digital " + count("digital") + ", forex " + count("forex") + ", cripto " + count("crypto") + ", CFD " + count("cfd");
      });
      await step("Velas históricas", async () => {
        if (!sample) throw new Error("No hay instrumento de muestra.");
        const r = await candles(sample.id, 60, 50);
        if (r.candles.length < 10) throw new Error("Llegaron " + r.candles.length + " velas de " + sample.symbol);
        return r.candles.length + " velas de " + sample.symbol + ", último precio " + r.candles.at(-1)!.c;
      });
      await step("Precios en vivo", async () => {
        if (!sample) throw new Error("No hay instrumento de muestra.");
        const id = sample.id;
        self.watch(id, 60);
        try {
          return await new Promise<string>((r, j) => {
            const t = setTimeout(() => {
              quoteFns.splice(quoteFns.indexOf(f), 1);
              j(new Error("No llegaron precios de " + sample!.symbol + " en 10 s."));
            }, 10_000);
            const f = (q: Quote) => {
              if (q.id !== id) return;
              clearTimeout(t);
              quoteFns.splice(quoteFns.indexOf(f), 1);
              r(sample!.symbol + " en " + q.candle.c);
            };
            quoteFns.push(f);
          });
        } finally {
          self.unwatch(id, 60);
        }
      });
      await step("Historial de operaciones", async () => {
        const o = await options();
        if (!o) throw new Error("Respuesta con un formato que BradTrade no reconoce.");
        return o.open.length + " abiertas y " + o.closed.length + " cerradas recientes";
      });
      db.audit("yo", "Probó el conector", out.filter((x) => x.ok).length + " de " + out.length + " comprobaciones correctas", env);
      return out;
    },
    sessions: () => db.all("SELECT event, detail, at FROM sessions WHERE env=? ORDER BY id DESC LIMIT 30", env),
    async close() {
      stopped = true;
      login?.abort.abort();
      await login?.done;
      drop();
    },
  };
  function drop() {
    generation++;
    rereads.splice(0).forEach(clearTimeout);
    clearTimeout(retry);
    clearInterval(beat);
    const s = socket;
    socket = null;
    s?.close();
  }
  return self satisfies BrokerConnector;
}
