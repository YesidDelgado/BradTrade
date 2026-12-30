/** Servicios ficticios: IQ Option, datos públicos, noticias, IA y Telegram. Solo para las pruebas y la demostración (npm run demo). */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { createApp, type AppOptions } from "../server/app.ts";
import type { Config } from "../server/config.ts";
import type { Candle, Order } from "../shared/types.ts";

type Msg = Record<string, any>; // eslint-disable-line
export const SSID = { demo: "sesion-de-prueba-demo-0001", real: "sesion-de-prueba-real-0002", other: "sesion-de-otra-persona-0003" };
export const DEMO_BALANCE = 9001;
export const REAL_BALANCE = 9002;

// ---------- WebSocket mínimo ----------
function frame(text: string): Buffer {
  const body = Buffer.from(text);
  const head = body.length < 126 ? Buffer.from([0x81, body.length]) : body.length < 65536 ? Buffer.from([0x81, 126, body.length >> 8, body.length & 255]) : Buffer.concat([Buffer.from([0x81, 127, 0, 0, 0, 0]), Buffer.from([body.length >>> 24, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255])]);
  return Buffer.concat([head, body]);
}
function read(socket: Socket, onText: (t: string) => void) {
  let buf: Buffer = Buffer.alloc(0);
  socket.on("data", (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 6) return;
      let len = buf[1] & 127;
      let at = 2;
      if (len === 126) (len = buf.readUInt16BE(2)), (at = 4);
      else if (len === 127) (len = Number(buf.readBigUInt64BE(2))), (at = 10);
      if (buf.length < at + 4 + len) return;
      const mask = buf.subarray(at, at + 4);
      const body = Buffer.from(buf.subarray(at + 4, at + 4 + len)).map((b, i) => b ^ mask[i % 4]);
      const op = buf[0] & 15;
      buf = buf.subarray(at + 4 + len);
      if (op === 8) return void socket.end();
      if (op === 1) onText(Buffer.from(body).toString("utf8"));
    }
  });
}

/** Serie de precios repetible, con olas de distinto largo. */
export function wave(t: number, size: number): Candle {
  const f = (x: number) => 100 + 6 * Math.sin(x / 41_000) + 2.5 * Math.sin(x / 7_300) + 0.8 * Math.sin(x / 1_900) + 0.5 * Math.sin(x * 12.9898);
  const o = f(t);
  const c = f(t + size);
  return { t, o, c, h: Math.max(o, c) + 0.25 + 0.2 * Math.abs(Math.sin(t)), l: Math.min(o, c) - 0.25 - 0.2 * Math.abs(Math.cos(t)), v: 100 + 50 * Math.abs(Math.sin(t / 500)) };
}
export const series = (n: number, size = 300, from = 1_700_000_100) => Array.from({ length: n }, (_, i) => wave(Math.floor(from / size) * size + i * size, size));

export async function startFake() {
  const clients = new Set<{ send(m: Msg): void; socket: Socket; user: string | null }>();
  const s = {
    offset: 0,
    sessions: new Map<string, { id: number; name: string }>([[SSID.demo, { id: 70001234, name: "Persona de prueba" }], [SSID.real, { id: 70001234, name: "Persona de prueba" }], [SSID.other, { id: 555, name: "Otra" }]]),
    balances: [{ id: DEMO_BALANCE, type: 4, amount: 10_000, currency: "USD" }, { id: REAL_BALANCE, type: 1, amount: 200, currency: "USD" }] as unknown,
    /** Vela con ruptura al alza, por su hora de inicio. */
    breakout: 0,
    /** Qué hace con la próxima orden. */
    order: "ok" as "ok" | "corta" | "corta-y-ejecuta" | "rechaza" | "sin-numero" | "calla",
    orders: [] as Msg[],
    open: [] as Msg[],
    closed: [] as Msg[],
    /** Peticiones que recibió la IA y mensajes de Telegram. */
    ai: [] as Msg[],
    aiStatus: 200, /** Lo que tarda la IA en responder, en milisegundos. */ aiWait: 0,
    veto: false,
    telegram: [] as Msg[],
    paused: false,
    candlesBroken: false,
    /** Lecturas de saldo que no se contestan. */
    muteBalance: 0,
    /** Precios con olas, en vez de planos. */
    waves: false,
    /** Más pares abiertos, por número y símbolo. */
    more: {} as Record<number, string>,
    asked: [] as string[],
    /** Precio de cada instrumento, para la demostración. Con esto las cotizaciones llegan cada medio segundo. */
    price: null as ((active: number, t: number, size: number) => Candle) | null,
    /** Instrumentos con margen y sus costos. */
    margin: [] as { id: number; name: string; kind: "forex" | "crypto" | "cfd"; markup: number; yearly: number; spread: number }[],
    /** Mensajes que la persona escribe al bot, y con qué responde getUpdates. */
    updates: [] as Msg[],
    updatesStatus: 200,
  };
  const now = () => Date.now() + s.offset;
  const flat = (t: number): Candle => (t === s.breakout ? { t, o: 1.1, c: 1.102, h: 1.1021, l: 1.0999, v: 900 } : { t, o: 1.1, c: (t / 60) % 2 ? 1.1001 : 1.0999, h: 1.1005, l: 1.0995, v: 100 });
  let nextId = 5000;
  const candle = (active: number, t: number, size: number) => (s.price ? s.price(active, t, size) : s.waves ? wave(t, size) : flat(t));
  const tick = (active: number, size: number): Msg => {
    const t = Math.floor(now() / 1000 / size) * size;
    const x = s.price ? s.price(active, t, size) : flat(t);
    const spread = s.margin.find((m) => m.id === active)?.spread;
    return { name: "candle-generated", msg: { active_id: active, size, from: x.t, open: x.o, close: x.c, min: x.l, max: x.h, volume: x.v, at: now() * 1e6, ...(spread === undefined ? {} : { bid: x.c, ask: x.c * (1 + spread), phase: "T" }) } };
  };
  /** Precio de este instante. */
  const quote = (active: number) => (s.price ? s.price(active, Math.floor(now() / 1000), 1).c : 1.1);
  const move = (id: number, by: number) => {
    const b = Array.isArray(s.balances) ? (s.balances as Msg[]).find((x) => x.id === id) : undefined;
    if (b) b.amount = Math.round((b.amount + by) * 100) / 100;
  };

  function reply(c: { send(m: Msg): void; socket: Socket }, id: string, m: Msg) {
    const b = m.body ?? {};
    const ask = /^marginal-(forex|crypto|cfd)-instruments\.get-(underlying-list|instruments-list|overnight-fee)$/.exec(m.name);
    if (ask && (s.margin.length || ask[2] !== "underlying-list")) {
      const list = s.margin.filter((x) => x.kind === ask[1]);
      const day: [number, number] = [now() / 1000 - 86_400, now() / 1000 + 86_400];
      s.asked.push(m.name);
      return c.send({
        name: ask[2], request_id: id, status: 0,
        msg: { items: list.map((x) => ask[2] === "underlying-list" ? { active_id: x.id, name: x.name, schedule: [{ open: day[0], close: day[1] }] } : ask[2] === "overnight-fee" ? { active_id: x.id, yearly_fee_long: String(-x.yearly), yearly_fee_short: String(-x.yearly) } : { active_id: x.id, markups: [{ leverage: 50, policy: "RELATIVE_PIPS", value: String(x.markup) }], commission: { open_fixed: "0", open_percent: "0" } }) },
      });
    }
    const send = (name: string, msg: unknown, status = 0) => c.send({ name, request_id: id, msg, status });
    const span: [number, number] = [now() / 1000 - 86_400, now() / 1000 + 86_400];
    const active = (name: string, on = true) => ({ name: "front." + name, enabled: on, is_suspended: false, option: { profit: { commission: 15 } }, minimal_bet: 1, maximal_bet: 20_000, schedule: [span] });
    s.asked.push(m.name);
    switch (m.name) {
      case "get-balances":
        if (s.muteBalance > 0) return void s.muteBalance--;
        return send("balances", s.balances);
      case "get-initialization-data": {
        const actives = { 1: active("EURUSD"), 76: active("GBPUSD-OTC"), 5: active("AUDUSD", false), ...Object.fromEntries(Object.entries(s.more).map(([k, v]) => [k, active(v)])) };
        return send("initialization-data", { turbo: { actives }, binary: { actives } });
      }
      case "digital-option-instruments.get-underlying-list":
        return send("underlying-list", { underlying: [{ active_id: 1, underlying: "EURUSD", schedule: [{ open: span[0], close: span[1] }] }] });
      case "marginal-forex-instruments.get-underlying-list":
        return send("underlying-list", { items: [{ active_id: 1, name: "EURUSD", schedule: [{ open: span[0], close: span[1] }] }] });
      case "marginal-crypto-instruments.get-underlying-list":
      case "marginal-cfd-instruments.get-underlying-list":
        return send("underlying-list", { items: [] });
      case "get-candles": {
        if (s.candlesBroken) return send("candles", { candles: [{ from: "x" }, null, { from: 1, open: -1 }] });
        const last = Math.floor(b.to / b.size) * b.size;
        const list = Array.from({ length: b.count }, (_, i) => candle(Number(b.active_id), last - (b.count - 1 - i) * b.size, b.size));
        return send("candles", { candles: list.map((x) => ({ from: x.t, to: x.t + b.size, open: x.o, close: x.c, min: x.l, max: x.h, volume: x.v, at: now() * 1e6 })) });
      }
      case "binary-options.open-option":
      case "digital-options.place-digital-option": {
        const digital = m.name.startsWith("digital");
        const mode = s.order;
        s.order = "ok";
        s.orders.push({ ...b, digital });
        const oid = ++nextId;
        const open = quote(Number(b.active_id ?? b.asset_id));
        const row = digital ? { id: oid, digital, open, amount: Number(b.amount), balance: b.user_balance_id } : { id: oid, digital, open, active_id: b.active_id, dir: b.direction, amount: b.price, created: now() / 1000, balance: b.user_balance_id };
        if (mode === "ok" || mode === "corta-y-ejecuta" || mode === "sin-numero") s.open.push(row), move(b.user_balance_id, -row.amount);
        if (mode.startsWith("corta")) return void c.socket.destroy();
        if (mode === "calla") return;
        if (mode === "rechaza") return send(digital ? "digital-option-placed" : "option", { message: "Active is suspended" }, 4103);
        if (mode === "sin-numero") return send(digital ? "digital-option-placed" : "option", { algo: true });
        return send(digital ? "digital-option-placed" : "option", digital ? { id: oid } : { id: oid, exp: b.expired, value: open });
      }
      case "get-options":
        return send("options", { open_options: s.open.filter((x) => !x.digital && x.balance === b.user_balance_id).map((x) => ({ ...x, amount: x.amount * 1e6, sum: x.amount })), closed_options: s.closed.filter((x) => !x.digital) });
      case "portfolio.get-history-positions":
        return send("history-positions", { positions: s.closed.filter((x) => x.digital).map((x) => x.position) });
      default:
        return send("result", { success: false, reason: "método desconocido " + m.name });
    }
  }

  const http = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const url = new URL(req.url!, "http://x");
      const json = (v: unknown, status = 200) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
      if (url.pathname === "/es/login") return res.writeHead(200, { "content-type": "text/html", "set-cookie": "ssid=" + SSID.demo + "; Path=/; HttpOnly" }).end("<p>Entraste</p>");
      if (url.pathname === "/rss") return res.writeHead(200, { "content-type": "text/xml" }).end("<rss><channel><item><title><![CDATA[Fed holds rates &amp; dollar rises]]></title><link>https://example.com/a</link><pubDate>" + new Date(Date.now() - 60_000).toUTCString() + "</pubDate></item><item><title>Malo</title><link>javascript:alert(1)</link><pubDate>x</pubDate></item></channel></rss>");
      if (url.pathname === "/rss-caido") return json({}, 503);
      if (url.pathname === "/economico") return json([{ title: "FOMC", country: "USD", date: new Date(Date.now() + 2 * 86_400_000).toISOString(), impact: "High", forecast: "", previous: "" }]);
      if (url.pathname === "/api/v3/ticker/24hr") return json([{ symbol: "BTCUSDT", quoteVolume: "900", count: 1 }, { symbol: "USDCUSDT", quoteVolume: "999", count: 1 }, { symbol: "ETHBTC", quoteVolume: "5", count: 1 }]);
      if (url.pathname === "/api/v3/klines") {
        const size = ({ "1m": 60, "5m": 300, "15m": 900, "1d": 86_400 } as Record<string, number>)[url.searchParams.get("interval")!] ?? 300;
        const n = Number(url.searchParams.get("limit"));
        const last = Math.floor(Number(url.searchParams.get("endTime") ?? Date.now()) / 1000 / size) * size;
        return json(Array.from({ length: n }, (_, i) => wave(last - (n - 1 - i) * size, size)).map((c) => [c.t * 1000, String(c.o), String(c.h), String(c.l), String(c.c), String(c.v)]));
      }
      if (url.pathname.startsWith("/bot")) {
        const b = JSON.parse(body) as Msg;
        if (url.pathname.endsWith("/getUpdates")) return json(s.updatesStatus === 200 ? { ok: true, result: s.updates.filter((u) => u.update_id >= b.offset) } : { ok: false }, s.updatesStatus);
        s.telegram.push({ path: url.pathname, ...b });
        return json({ ok: true });
      }
      if (url.pathname === "/v1/models") return json({ data: [{ id: "agil" }, { id: "potente" }] });
      if (url.pathname === "/v1/chat/completions") {
        const b = JSON.parse(body) as Msg;
        s.ai.push(b);
        const answer = (v: unknown) => void (s.aiWait ? setTimeout(() => json(v), s.aiWait) : json(v));
        if (s.aiStatus !== 200) return json({ error: { message: "falla de prueba" } }, s.aiStatus);
        const names: string[] = (b.tools ?? []).map((t: Msg) => t.function.name);
        const after = b.messages.at(-1).role === "tool";
        const args: Record<string, unknown> = { elegir: { agente: "riesgo" }, decidir: { entrar: !s.veto, motivo: "Evento cercano" }, confirmar: { ok: true }, proponer_reglas: { reglas: [{ tipo: "rsi", parametros: { periodo: 9, bajo: 25, alto: 75 }, horizonte: 0, confirmaciones: 1 }, { tipo: "inventada", parametros: {}, horizonte: 0, confirmaciones: 0 }, { tipo: "rsi", parametros: { periodo: 900 }, horizonte: 0, confirmaciones: 0 }], nota: "Probar RSI más corto." }, proponer: { id: "iq:1", modalidad: "turbo", direccion: "alza", minutos: 1, motivo: "Ruptura con volumen alto" }, riesgo: {} };
        const use = after ? undefined : Object.keys(args).find((k) => names.includes(k));
        const message = use ? { role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: use, arguments: JSON.stringify(args[use]) } }] } : { role: "assistant", content: "Informe de prueba." };
        return answer({ id: "x", object: "chat.completion", created: 1, model: b.model, choices: [{ index: 0, message, finish_reason: use ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } });
      }
      json({}, 404);
    });
  });
  http.on("upgrade", (req: IncomingMessage, socket: Socket) => {
    socket.on("error", () => undefined);
    if (s.paused) return void socket.destroy();
    const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
    const c = { socket, user: null as string | null, send: (m: Msg) => void (socket.destroyed || socket.write(frame(JSON.stringify(m)))) };
    if (req.url !== "/iq") return read(socket, () => undefined);
    clients.add(c);
    socket.on("close", () => clients.delete(c));
    const watched = new Map<string, () => Msg>();
    const sync = () => {
      c.send({ name: "timeSync", msg: now() });
      if (s.price) for (const f of watched.values()) c.send(f());
    };
    sync();
    const timer = setInterval(sync, 500);
    timer.unref();
    socket.on("close", () => clearInterval(timer));
    read(socket, (text) => {
      const m = JSON.parse(text) as Msg;
      if (m.name === "ssid") {
        const u = s.sessions.get(m.msg);
        c.user = u ? m.msg : null;
        c.send({ name: "profile", msg: u ? { user_id: u.id, name: u.name } : false });
      } else if (m.name === "sendMessage") reply(c, m.request_id, m.msg);
      else if (m.name === "subscribeMessage") {
        const f = m.msg.params.routingFilters;
        if (m.msg.name === "price-splitter.client-price-generated") c.send({ name: "client-price-generated", msg: { asset_id: f.asset_id, prices: [{ strike: "SPT", call: { ask: 54 } }] } });
        if (m.msg.name === "candle-generated") {
          c.send(tick(Number(f.active_id), f.size));
          watched.set(f.active_id + "/" + f.size, () => tick(Number(f.active_id), f.size));
        }
      } else if (m.name === "unsubscribeMessage") {
        const f = m.msg?.params?.routingFilters;
        if (f) watched.delete(f.active_id + "/" + f.size);
      }
    });
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const base = "127.0.0.1:" + (http.address() as AddressInfo).port;

  return {
    ...{ state: s },
    base: "http://" + base,
    endpoints: { iqSite: "http://" + base, iqLogin: "http://" + base + "/es/login", iqSocket: "ws://" + base + "/iq", publicRest: "http://" + base, publicSocket: "ws://" + base + "/publico", feeds: [{ name: "Prueba", url: "http://" + base + "/rss" }, { name: "Caída", url: "http://" + base + "/rss-caido" }], economic: "http://" + base + "/economico", telegram: "http://" + base } satisfies Config["endpoints"],
    /** Corta todas las conexiones, como una caída de red. */
    drop: () => clients.forEach((c) => c.socket.destroy()),
    clients: () => clients.size,
    quote,
    /** Cierra una operación y avisa, como hace IQ Option. */
    finish(id: number, win: boolean, tell = true, close = win ? 1.2 : 1) {
      const i = s.open.findIndex((x) => x.id === id);
      const [o] = s.open.splice(i, 1);
      if (win) move(o.balance, o.amount * 1.85);
      if (o.digital) {
        const position = { status: "closed", instrument_type: "digital-option", invest: o.amount, close_profit: win ? o.amount * 1.85 : 0, open_quote: o.open, close_quote: close, raw_event: { order_ids: [id] } };
        s.closed.push({ ...o, position });
        if (tell) clients.forEach((c) => c.send({ name: "position-changed", msg: position }));
      } else {
        const row = { ...o, win: win ? "win" : "loose", win_amount: win ? o.amount * 1.85 : 0, exp_value: Math.round(close * 1e6) };
        s.closed.push(row);
        if (tell) clients.forEach((c) => c.send({ name: "socket-option-closed", msg: { ...row, amount: o.amount * 1e6, sum: String(o.amount), win_amount: String(row.win_amount), value: String(o.open) } }));
      }
    },
    close: () =>
      new Promise<void>((r) => {
        clients.forEach((c) => c.socket.destroy());
        http.closeAllConnections();
        http.close(() => r());
      }),
  };
}
export type Fake = Awaited<ReturnType<typeof startFake>>;

export async function until(ok: () => unknown, what: string, ms = 6000) {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error("No ocurrió a tiempo: " + what);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Aplicación completa contra los servicios ficticios, con una carpeta de datos temporal. */
export async function world(t: TestContext, o: { fake?: Fake; dir?: string; connect?: boolean; options?: AppOptions } = {}) {
  const fake = o.fake ?? (await startFake());
  const dir = o.dir ?? mkdtempSync(path.join(tmpdir(), "bradtrade-prueba-"));
  const config: Config = { dataDir: dir, port: 0, portTries: 3, openBrowser: false, devOrigin: null, endpoints: fake.endpoints };
  const brad = await createApp(config, { masterKey: Buffer.alloc(32, 7), manual: true, retryMs: 40, ...o.options });
  let closed = false;
  const close = async () => {
    if (!closed) (closed = true), await brad.close();
  };
  t.after(async () => {
    await close();
    if (!o.fake) await fake.close();
    if (!o.dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const call = async <T = any>(method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown): Promise<{ status: number; body: T; text: string }> => {
    const r = await brad.app.inject({ method, url, headers: { cookie: "bradtrade_llave=" + brad.key, "x-bradtrade": "1" }, ...(body === undefined ? {} : { payload: body as object }) });
    return { status: r.statusCode, body: r.json() as T, text: r.body };
  };
  const connect = async (env: "demo" | "real" = "demo", id = SSID[env]) => {
    const r = await call("POST", "/api/iq/" + env + "/pegar", { text: id });
    if (r.status !== 200) throw new Error(r.text);
    await brad.hub.refresh(true);
  };
  const order = (x: object = {}) => call<Order & { error?: string }>("POST", "/api/ordenes", { env: "demo", key: crypto.randomUUID(), instrumentId: "iq:1", mode: "turbo", direction: "alza", minutes: 1, amount: 1, ...x });
  await brad.news.refresh();
  if (o.connect !== false) await connect();
  return { fake, brad, dir, config, call, connect, order, close, get: async (id: number) => brad.engine.get(id) };
}
