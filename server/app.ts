/** Arma la aplicación: módulos, seguridad local, ciclo de fondo y rutas HTTP. */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { atr, fibonacci, levels, pivots } from "../shared/indicators.ts";
import { candlePatterns, structure } from "../shared/patterns.ts";
import { breakevenFor } from "../shared/stats.ts";
import { KINDS, STRATEGIES } from "../shared/strategies.ts";
import { OPTION_KINDS, type AgentConfig, type AiConfig, type AppState, type BacktestInput, type BacktestResult, type ChannelId, type Env, type LabState, type NoticeKind, type RiskConfig, type Settings, type StrategyInput, type Timeframe } from "../shared/types.ts";
import { createAccount } from "./account.ts";
import { AGENT_IDS, createAgents } from "./ai/agents.ts";
import { createAi } from "./ai/providers.ts";
import { createBackup } from "./backup.ts";
import { createIqConnector } from "./broker/iqoption/connector.ts";
import { DURATIONS, openHours } from "../shared/options.ts";
import { createPublicFeed } from "./broker/public-data.ts";
import { BrokerError } from "./broker/types.ts";
import { createBus } from "./bus.ts";
import { VERSION, type Config } from "./config.ts";
import { createSecrets, now, openDb } from "./db.ts";
import { AppError, errorText } from "./errors.ts";
import { createEngine } from "./exec/engine.ts";
import { createRisk } from "./exec/risk.ts";
import { sessions } from "./market/calendar.ts";
import { createHub } from "./market/hub.ts";
import { createLab } from "./lab/lab.ts";
import { createNews } from "./market/news.ts";
import { createRadar } from "./market/radar.ts";
import { CHANNELS, createNotices } from "./notices.ts";
import { ordersCsv } from "./export.ts";
import { createSurvey } from "./lab/survey.ts";
import { performance } from "./performance.ts";
import { createPulse } from "./pulse.ts";
import { createSummary } from "./summary.ts";
import { createTelegram } from "./telegram.ts";
import { createTrend } from "./trend.ts";
import { backtest, optimize } from "./quant/backtest.ts";
import { createScanner } from "./quant/scanner.ts";
import { createRobot } from "./robot.ts";
import { createStrategies } from "./strategies.ts";
import { createSealer, masterKeyFromKeyring } from "./vault.ts";

const DIST = path.join(import.meta.dirname, "..", "dist");
const SOON_MS = 10 * 60_000;

const text = (max: number) => z.string().trim().max(max);
const zId = z.coerce.number().int().positive();
const zEnv = z.enum(["demo", "real"]);
const zTf = z.coerce.number().refine((v): v is Timeframe => [60, 300, 900, 1800, 3600, 14400, 86400].includes(v), "no es una temporalidad admitida");
const zInst = z.string().regex(/^(iq:\d+|pub:[A-Z0-9]{5,20})$/);
const zDir = z.enum(["alza", "baja"]);
const zKind = z.enum(OPTION_KINDS);
const zEffort = z.enum(["auto", "none", "low", "medium", "high"]);
const zStrategy = z.object({
  name: text(80).min(2),
  kind: z.enum(KINDS as [StrategyInput["kind"], ...StrategyInput["kind"][]]),
  params: z.record(z.string(), z.number()),
  timeframe: zTf,
  instruments: z.array(zInst).max(200),
  direction: z.enum(["ambas", "alza", "baja"]),
  minConfirm: z.number().int().min(0).max(3),
  holdCandles: z.number().int().min(1).max(60),
  mode: zKind,
}) satisfies z.ZodType<StrategyInput>;
const zMoney = z.number().min(0).max(1_000_000);
const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const zRisk = z.object({
  confirmed: z.boolean(), maxCapital: zMoney.positive(), sizing: z.enum(["fijo", "porcentaje"]), amount: zMoney.positive(), percent: z.number().min(0.1).max(10), maxDailyLoss: zMoney.positive(), dailyTarget: zMoney,
  maxTradesPerDay: z.number().int().min(1).max(500), maxOpen: z.number().int().min(1).max(20), maxExposure: zMoney.positive(), maxLossStreak: z.number().int().min(1).max(20), cooldownMin: z.number().int().min(0).max(1440),
  minPayout: z.number().min(0).max(2), maxDataAgeSec: z.number().int().min(2).max(120), maxLatencyMs: z.number().int().min(100).max(10_000), newsMin: z.number().int().min(0).max(240), requireBacktest: z.boolean(),
  instruments: z.array(zInst).max(300), strategies: z.array(z.number().int().positive()).max(200), days: z.array(z.number().int().min(0).max(6)).max(7), from: zTime, to: zTime,
}) satisfies z.ZodType<RiskConfig>;
const zSettings = z.object({ scanTimeframe: zTf, scanSeconds: z.number().int().min(10).max(600), scanMax: z.number().int().min(5).max(300), publicData: z.boolean(), aiVeto: z.boolean(), news: z.boolean() }) satisfies z.ZodType<Settings>;
const zCosts = { candles: z.number().int().min(300).max(6000), model: z.enum(["opcion", "direccional"]), payout: z.number().min(0.1).max(3), amount: zMoney.positive(), capital: zMoney.positive(), slippageBps: z.number().min(0).max(100), commissionBps: z.number().min(0).max(200), stopAtr: z.number().min(0).max(20), takeAtr: z.number().min(0).max(40) };
const zBacktest = z.object({ strategyId: z.number().int().positive(), instrumentId: zInst, ...zCosts }) satisfies z.ZodType<BacktestInput>;
const zRef = z.object({ provider: text(40), model: text(200).min(1) }).nullable();
const zAiConfig = z.object({ routing: z.enum(["automatico", "manual"]), primary: zRef, fallback: zRef }) satisfies z.ZodType<AiConfig>;
const zPrice = z.number().min(0).max(10_000).nullable();
const zProvider = z.object({ key: z.string().max(500), fast: text(200).nullable(), strong: text(200).nullable(), url: text(300).nullable(), effort: zEffort, maxTokens: z.number().int().min(200).max(64_000), priceIn: zPrice, priceOut: zPrice }).partial();
const zAgent = z.object({ enabled: z.boolean(), provider: text(40).nullable(), model: text(200).nullable(), effort: zEffort, priority: z.number().int().min(1).max(10), everyMinutes: z.number().int().min(0).max(1440), tools: z.array(z.enum(["escaner", "instrumento", "noticias", "calendario", "estrategias", "pruebas", "riesgo", "operaciones", "rendimiento", "proponer"])) }) satisfies z.ZodType<AgentConfig>;
const NOTICE_KINDS = ["mercado", "oportunidad", "senal", "operacion", "resultado", "riesgo", "conexion", "sesion", "error", "ia", "resumen", "sistema"] as const satisfies NoticeKind[];

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value ?? {});
  if (!r.success) throw new AppError("Datos no válidos: " + r.error.issues.map((i) => i.path.join(".") + " " + i.message).join("; "));
  return r.data;
}
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export type AppOptions = { masterKey?: Buffer; loginArgs?: string[]; retryMs?: number; /** Las pruebas llevan el ciclo a mano. */ manual?: boolean; labCandles?: number; surveyCandles?: number; /** Demostración con datos ficticios. */ showcase?: boolean; onOpen?(): void; onShutdown?(): void };

export async function createApp(config: Config, options: AppOptions = {}) {
  // Las cookies no distinguen puertos: con el mismo nombre, abrir la demostración sacaría a la persona de su BradTrade.
  const COOKIE = options.showcase ? "bradtrade_demostracion" : "bradtrade_llave";
  const db = openDb(config.dataDir);
  const sealer = createSealer(options.masterKey ?? masterKeyFromKeyring(db.hasSealedData()));
  const secrets = createSecrets(db, sealer);
  const bus = createBus();
  const notices = createNotices(db, bus, secrets, config.endpoints);
  const make = (env: Env) => createIqConnector({ env, config, db, secrets, bus, notices, loginArgs: options.loginArgs, retryMs: options.retryMs });
  const brokers = { demo: make("demo"), real: make("real") };
  const publicFeed = createPublicFeed(config.endpoints, () => db.settings().publicData);
  const risk = createRisk(db);
  const account = createAccount({ db, bus, brokers, risk });
  const hub = createHub({ db, bus, env: account.env, brokers, publicFeed });
  const news = createNews({ db, bus, endpoints: config.endpoints, enabled: () => db.settings().news });
  const strategies = createStrategies(db, bus);
  const scanner = createScanner({ db, bus, hub, notices, settings: db.settings });
  const ai = createAi(db, secrets, bus);
  const backup = createBackup(config.dataDir, db);
  const agents = createAgents({ db, bus, ai, hub, scanner, news, strategies, risk, account, notices, engine: () => engine, robot: () => robot, performance: (env) => performance(db, engine, env), brief: (id) => radar.brief(id), situation: () => {
    const env = account.env();
    const r = robot.state(env);
    const l = lab.state();
    const m = radar.state();
    return {
      hora: now(), cuenta: env, estado: r.status, modo: r.mode, haciendo: l.activity.text, abrenLosMercados: m.opensAt, ultimaRevision: r.lastCycleAt, velasRevisadas: r.evaluated,
      reglas: l.trials.filter((t) => t.status !== "retirada").map((t) => ({ nombre: t.name, idea: STRATEGIES[t.rule.kind].about, duraMinutos: (t.rule.timeframe * t.rule.holdCandles) / 60, operaciones: t.live.trades, neto: t.live.net })),
      paresAbiertos: m.open, masCercaDeEntrar: m.rows.filter((x) => x.open && x.reading?.near != null).slice(0, 5).map((x) => ({ par: x.symbol, tendencia: x.reading!.trend, haria: x.reading!.direction === "alza" ? "comprar" : "vender", cercaniaPct: Math.round(x.reading!.near! * 100) })),
      ultimasSenales: robot.signals(env, 5).map((s) => ({ hora: s.createdAt, par: s.symbol, direccion: s.direction, quePaso: s.outcome })), usadoHoy: risk.usage(env), limiteAlcanzado: risk.reached(env), frecuenciaNormal: (l.practice ? "La práctica opera varias veces por hora, sin ventaja medida, solo para ver resultados. " : "") + "La regla principal da unas 6 operaciones al día en promedio. Casi 9 de cada 10 salen entre 1 a. m. y 11 a. m. de Colombia; después hay muy pocas. Puede haber días sin ninguna.",
    };
  } });
  const robot = createRobot({ db, bus, notices, hub, risk, account, strategies, engine: () => engine, maxInstruments: () => db.settings().scanMax, labOn: () => lab.on(), isPractice: (id) => lab.isPractice(id), advise: agents.advise, aiReady: () => ai.summary().ready > 0, vetoOn: () => db.settings().aiVeto });
  const radar = createRadar({ db, bus, hub, news, ai, record: () => robot.record(), on: () => lab.on() && account.env() === "demo" });
  const lab = createLab({ db, bus, hub, ai, account, strategies, notices, risk, broker: brokers.demo, robot: () => robot, candles: options.labCandles });
  const engine = createEngine({ db, bus, notices, hub, risk, news, account, brokers, mode: robot.mode });
  const survey = createSurvey({ db, bus, hub, notices, broker: brokers.demo, on: () => lab.on() && account.env() === "demo", candles: options.surveyCandles });
  const trend = createTrend({ db, bus, notices, feed: publicFeed, enabled: () => db.settings().publicData });
  const pulse = createPulse({ db, notices, busy: () => robot.state(account.env()).status === "activo" });
  const summary = createSummary({ db, notices, lab, pulse, brokers });
  const telegram = createTelegram({ db, secrets, notices, endpoints: config.endpoints, status: () => statusText(), summary: () => summary.build(), stopped: () => engine.emergency(), stop: () => robot.kill() });
  if (robot.wasEmergency()) engine.setEmergency(true); // sobrevive a un reinicio hasta que la persona rearme

  for (const b of Object.values(brokers)) b.onConnected(() => {
    hub.reset();
    void hub.refresh(true);
    void engine.sweep();
  });
  account.onSwitch(() => {
    hub.reset();
    void hub.refresh(true);
  });

  // ---------- avisos de mercados ----------
  const hour = (iso: string | number) => new Date(iso).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit" });
  hub.onOpenChange((i) => {
    if (i.favorite) notices.add({ kind: "mercado", title: i.name + (i.open ? " abrió" : " cerró"), body: "Según IQ Option.", link: "calendario" });
  });
  const wasOpen = new Map<string, boolean>();
  function marketAlerts() {
    for (const s of sessions()) {
      const before = wasOpen.get(s.id);
      wasOpen.set(s.id, s.open);
      if (before !== undefined && before !== s.open) notices.add({ kind: "mercado", title: s.name + (s.open ? " abrió" : " cerró"), link: "calendario", dedupe: "sesion-" + s.id + "-" + s.open + "-" + now().slice(0, 13) });
      const next = s.open ? s.closesAt : s.opensAt;
      const left = Date.parse(next) - Date.now();
      if (left > 0 && left < SOON_MS) notices.add({ kind: "mercado", title: s.name + (s.open ? " cierra" : " abre") + " a las " + hour(next), link: "calendario", dedupe: "pronto-" + s.id + "-" + next });
    }
    for (const i of hub.instruments()) {
      if (!i.favorite) continue;
      const next = i.open ? i.nextClose : i.nextOpen;
      if (next && next * 1000 - Date.now() > 0 && next * 1000 - Date.now() < SOON_MS) notices.add({ kind: "mercado", title: i.name + (i.open ? " cierra" : " abre") + " a las " + hour(next * 1000), body: "Según IQ Option.", link: "calendario", dedupe: "pronto-" + i.id + "-" + next });
    }
  }

  /** Lo mismo que se ve en Inicio, en pocas líneas. */
  function statusText(): string {
    const env = account.env();
    const st = brokers[env].status();
    const u = risk.usage(env);
    const c = engine.counts(env);
    const money = (v: number) => v.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return [
      "Cuenta " + env.toUpperCase() + ": " + (st.balance === null ? "saldo sin leer" : money(st.balance) + " " + (st.currency ?? "")) + ". IQ Option: " + (st.state === "conectado" ? "conectado" : "sin conexión") + ".",
      "Hoy: " + u.trades + (u.trades === 1 ? " operación" : " operaciones") + ", " + (u.pnl > 0 ? "+" : "") + money(u.pnl) + ". Abiertas: " + c.openOrders + "." + (c.uncertain ? " Sin confirmar: " + c.uncertain + "." : ""),
      "Robot: " + { detenido: "detenido", activo: "activo", pausado: "en pausa", emergencia: "parado por emergencia" }[robot.state(env).status] + "." + (lab.on() && env === "demo" ? " " + lab.state().activity.text : ""),
    ].join("\n");
  }

  // ---------- ciclo de fondo ----------
  let closed = false;
  let beats = 0;
  const beat = () => {
    if (closed) return;
    try {
      pulse.tick();
      robot.tick();
      if (beats % 3 === 0) void engine.sweep();
      if (beats % 5 === 0) {
        void hub.refresh();
        scanner.tick();
        agents.tick();
        lab.tick();
        trend.tick();
        radar.tick();
        if (!lab.busy()) survey.tick();
      }
      if (beats % 20 === 0) {
        void robot.settle();
        news.tick();
        marketAlerts();
        backup.daily();
        summary.tick();
      }
      if (beats % 3600 === 3599) hub.prune();
    } catch (e) {
      console.error("[ciclo]", errorText(e));
    }
    beats++;
  };
  let timer: NodeJS.Timeout | undefined;
  function run() {
    if (!options.manual) {
      timer = setInterval(beat, 1000);
      beat();
      telegram.run();
    }
    return Promise.all([brokers.demo.connect(), brokers.real.connect()]);
  }

  // Llave de la interfaz: llega una vez en el enlace que abre la aplicación y queda en una cookie solo de este sitio.
  let accessKey = secrets.get("interfaz");
  if (!accessKey) secrets.set("interfaz", (accessKey = randomBytes(32).toString("base64url")));
  const key = accessKey;
  // Llave de esta ejecución para los scripts: solo abre o apaga.
  const controlToken = randomBytes(32).toString("base64url");

  const app = Fastify({ logger: false, bodyLimit: 1_000_000, forceCloseConnections: true });
  const live = new Set<FastifyReply>();
  const cookieOk = (req: FastifyRequest) => {
    const m = new RegExp("(?:^|;\\s*)" + COOKIE + "=([^;]+)").exec(req.headers.cookie ?? "");
    return m !== null && same(m[1], key);
  };
  app.addHook("onRequest", async (req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("x-frame-options", "DENY");
    reply.header("cross-origin-opener-policy", "same-origin");
    reply.header("cross-origin-resource-policy", "same-origin");
    reply.header("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    // Un sitio externo no puede hacerse pasar por este equipo con un dominio propio (DNS rebinding).
    const host = req.headers.host ?? "";
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return reply.code(403).send({ error: "Origen no permitido." });
    const pathname = req.url.split("?")[0];
    if (!pathname.startsWith("/api/")) return;
    reply.header("cache-control", "no-store");
    if (pathname === "/api/salud") return;
    if (pathname.startsWith("/api/control/")) {
      const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
      if (!same(given, controlToken)) return reply.code(401).send({ error: "Llave de control no válida." });
      return;
    }
    if (!cookieOk(req)) return reply.code(401).send({ error: "Abre BradTrade con npm start.", code: "llave" });
    if (req.method !== "GET") {
      const origin = req.headers.origin;
      if (req.headers["x-bradtrade"] !== "1" || (origin && origin !== "http://" + host && origin !== config.devOrigin)) return reply.code(403).send({ error: "Origen no permitido." });
    }
  });
  app.setErrorHandler((e: Error & { statusCode?: number }, _req, reply) => {
    if (e instanceof AppError) return reply.code(e.status).send({ error: e.message });
    if (e instanceof BrokerError) return reply.code(502).send({ error: e.message });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: "Solicitud no válida." });
    console.error("[error]", e);
    return reply.code(500).send({ error: "Algo falló en BradTrade: " + errorText(e) });
  });

  // ---------- estado ----------
  app.get("/api/salud", async () => ({ ok: true, product: "BradTrade", version: VERSION }));
  app.get("/api/estado", async (): Promise<AppState> => {
    const env = account.env();
    const list = hub.instruments();
    return {
      version: VERSION, showcase: options.showcase === true, env, realArmed: account.armed(), realBlockers: account.blockers(), robot: robot.state(env), brokers: { demo: brokers.demo.status(), real: brokers.real.status() }, verified: account.verified(), settings: db.settings(),
      risk: risk.config(env), usage: risk.usage(env), ai: ai.summary(),
      data: { source: hub.source(), instruments: list.length, open: list.filter((i) => i.open).length, scanned: scanner.rows().filter((r) => r.at).length, lastScanAt: scanner.lastAt(), message: hub.message() },
      lab: lab.summary(),
      counts: { ...engine.counts(env), unread: notices.unread() },
    };
  });
  app.get("/api/eventos", (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    reply.raw.write("retry: 2000\n\n");
    const off = bus.on((e) => void reply.raw.write("data: " + JSON.stringify(e) + "\n\n"));
    const pulse = setInterval(() => void reply.raw.write(": vivo\n\n"), 25_000);
    live.add(reply);
    req.raw.on("close", () => {
      off();
      clearInterval(pulse);
      live.delete(reply);
    });
  });
  app.put("/api/ajustes", async (req) => {
    const next = parse(zSettings, req.body);
    const old = db.settings();
    db.setSetting("ajustes", next);
    if (old.aiVeto !== next.aiVeto) db.audit("yo", next.aiVeto ? "Activó el veto de la IA" : "Desactivó el veto de la IA");
    if (old.publicData !== next.publicData) void hub.refresh(true);
    bus.changed("estado", "mercado");
    return next;
  });

  // ---------- mercado ----------
  app.get("/api/mercado/instrumentos", async () => hub.instruments());
  app.get("/api/mercado/escaner", async () => scanner.rows());
  app.post("/api/mercado/escanear", async () => {
    await hub.refresh(true);
    await scanner.run();
    return { ok: true };
  });
  app.post("/api/mercado/favorito", async (req) => {
    const b = parse(z.object({ id: zInst, on: z.boolean() }), req.body);
    hub.favorite(b.id, b.on);
    return { ok: true };
  });
  /** Velas para el gráfico, con lo que BradTrade lee en ellas. */
  app.get("/api/mercado/velas", async (req) => {
    const q = parse(z.object({ id: zInst, tf: zTf, n: z.coerce.number().int().min(50).max(1000).default(500) }), req.query);
    const c = await hub.candles(q.id, q.tf, q.n, 5_000);
    hub.watch(q.id, q.tf);
    const patterns = c.closed.length > 10 ? c.closed.flatMap((_, i) => (i > c.closed.length - 120 ? candlePatterns(c.closed, i).filter((p) => p.dir) : [])) : [];
    return { candles: c.live ? [...c.closed, c.live] : c.closed, at: c.at, levels: levels(c.closed), fibonacci: fibonacci(c.closed), structure: c.closed.length > 20 ? structure(c.closed).now : null, pivots: pivots(c.closed, 4).slice(-12).map((p) => ({ t: c.closed[p.i].t, price: p.price, kind: p.kind })), patterns, atr: atr(c.closed).at(-1) ?? null };
  });
  app.post("/api/mercado/seguir", async (req) => {
    const b = parse(z.object({ id: zInst, tf: zTf }), req.body);
    hub.watch(b.id, b.tf);
    return { ok: true };
  });
  app.get("/api/calendario", async () => ({ sessions: sessions(), events: news.events(), eventsFresh: news.eventsFresh(), instruments: hub.instruments().map((i) => ({ id: i.id, name: i.name, category: i.category, otc: i.otc, open: i.open, nextOpen: i.nextOpen, nextClose: i.nextClose, favorite: i.favorite, source: i.source })) }));
  app.get("/api/noticias", async () => ({ items: news.list(), ...news.status() }));
  app.post("/api/noticias/actualizar", async () => {
    await news.refresh();
    return { ok: true };
  });

  // ---------- cuentas y conector ----------
  app.post("/api/cuenta/entorno", async (req) => {
    const b = parse(z.object({ env: zEnv, confirm: text(40).default("") }), req.body);
    account.switchTo(b.env, b.confirm);
    return { ok: true };
  });
  app.post("/api/cuenta/real/habilitar", async (req) => {
    if (engine.emergency()) throw new AppError("Hay una parada de emergencia. Rearma el robot primero.", 409);
    account.arm(parse(z.object({ confirm: text(40) }), req.body).confirm);
    return { ok: true };
  });
  app.post("/api/cuenta/real/bloquear", async () => {
    account.disarm("Bloqueada por ti");
    return { ok: true };
  });
  const broker = (req: FastifyRequest) => brokers[parse(zEnv, (req.params as { env: string }).env)];
  app.post("/api/iq/:env/ventana", async (req) => {
    broker(req).startWindowLogin();
    return { ok: true };
  });
  app.post("/api/iq/:env/ventana/cancelar", async (req) => {
    await broker(req).cancelWindowLogin();
    return { ok: true };
  });
  app.post("/api/iq/:env/pegar", async (req) => {
    await broker(req).connectPasted(parse(z.object({ text: z.string().max(100_000) }), req.body).text);
    return { ok: true };
  });
  app.post("/api/iq/:env/reconectar", async (req) => {
    await broker(req).reconnect();
    return { ok: true };
  });
  app.post("/api/iq/:env/desconectar", async (req) => {
    await broker(req).disconnect();
    return { ok: true };
  });
  app.post("/api/iq/:env/diagnostico", async (req) => broker(req).diagnose());
  app.get("/api/iq/:env/sesiones", async (req) => broker(req).sessions());

  // ---------- robot y operaciones ----------
  const envNow = () => account.env();
  app.post("/api/robot/:action", async (req) => {
    const action = parse(z.enum(["iniciar", "pausar", "reanudar", "detener", "emergencia", "rearmar"]), (req.params as { action: string }).action);
    if (action === "iniciar" || action === "reanudar") robot.start(envNow());
    else if (action === "pausar") robot.pause(envNow());
    else if (action === "detener") robot.stop(envNow());
    else if (action === "emergencia") robot.kill();
    else robot.rearm();
    return robot.state(envNow());
  });
  app.put("/api/robot/modo", async (req) => {
    robot.setMode(envNow(), parse(z.object({ mode: z.enum(["manual", "asistido", "semiautonomo", "autonomo"]) }), req.body).mode);
    return robot.state(envNow());
  });
  app.get("/api/senales", async () => robot.signals(envNow()));
  app.get("/api/ordenes", async (req) => engine.list(parse(z.object({ env: zEnv.optional() }), req.query).env ?? envNow()));
  const zOrder = z.object({ env: zEnv, key: z.string().uuid(), instrumentId: zInst, mode: zKind, direction: zDir, minutes: z.number().int().min(1).max(240), amount: zMoney.positive() });
  /** Revisión previa: qué dirían las reglas ahora. No registra ni envía nada. */
  app.post("/api/ordenes/revisar", async (req) => {
    const b = parse(zOrder.omit({ key: true }), req.body);
    const x = await engine.context(b.env, b.instrumentId, b.mode, null, false);
    const r = risk.evaluate({ env: b.env, instrumentId: b.instrumentId, symbol: x.instrument?.symbol ?? b.instrumentId, mode: b.mode, direction: b.direction, amount: b.amount, strategyId: null, strategyVersion: null, auto: false }, x);
    let gate: string | null = null;
    try {
      account.assertCanSend(b.env, b.mode);
    } catch (e) {
      gate = errorText(e);
    }
    return { ...r, gate, payout: x.payout, breakeven: x.payout === null ? null : breakevenFor(x.payout), win: x.payout === null ? null : Math.round(b.amount * x.payout * 100) / 100, lose: b.amount };
  });
  app.post("/api/ordenes", async (req) => {
    const b = parse(zOrder, req.body);
    account.assertCanSend(b.env, b.mode);
    return engine.submit({ key: "manual|" + b.key, env: b.env, origin: "persona", instrumentId: b.instrumentId, mode: b.mode, direction: b.direction, durationSec: b.minutes * 60, amount: b.amount, reason: "Operación manual", validUntil: Date.now() + 15_000 }, false);
  });
  app.get("/api/ordenes/exportar", async (req, reply) => {
    const { env } = parse(z.object({ env: zEnv }), req.query);
    const name = "bradtrade-operaciones-" + env + "-" + new Date().toLocaleDateString("sv-SE") + ".csv";
    return reply.type("text/csv; charset=utf-8").header("content-disposition", 'attachment; filename="' + name + '"').send(ordersCsv(engine.list(env, 1_000_000)));
  });
  app.get("/api/ordenes/duraciones", async () => DURATIONS);
  app.post<{ Params: { id: string } }>("/api/ordenes/:id/aprobar", async (req) => engine.approve(parse(zId, req.params.id)));
  app.post<{ Params: { id: string } }>("/api/ordenes/:id/rechazar", async (req) => engine.reject(parse(zId, req.params.id)));
  app.post<{ Params: { id: string } }>("/api/ordenes/:id/verificar", async (req) => engine.verify(parse(zId, req.params.id)));
  app.post<{ Params: { id: string } }>("/api/ordenes/:id/resolver", async (req) => engine.settle(parse(zId, req.params.id), parse(z.object({ executed: z.boolean(), pnl: z.number().min(-1_000_000).max(1_000_000).default(0) }), req.body)));
  app.get("/api/riesgo/:env", async (req) => {
    const env = parse(zEnv, (req.params as { env: string }).env);
    return { config: risk.config(env), usage: risk.usage(env), reached: risk.reached(env) };
  });
  app.put("/api/riesgo/:env", async (req) => {
    const env = parse(zEnv, (req.params as { env: string }).env);
    const saved = risk.save(env, parse(zRisk, req.body));
    bus.changed("estado");
    return saved;
  });
  app.get("/api/rendimiento", async (req) => performance(db, engine, parse(z.object({ env: zEnv }), req.query).env));

  // ---------- laboratorio ----------
  const labState = (): LabState => ({ ...lab.state(), markets: survey.state() });
  app.get("/api/laboratorio", async () => labState());
  app.post("/api/laboratorio/encender", async () => lab.start());
  app.post("/api/laboratorio/apagar", async () => {
    lab.stop();
    return { ok: true };
  });
  app.post("/api/laboratorio/estudiar", async () => {
    lab.studyNow();
    return { ok: true };
  });
  app.put("/api/laboratorio", async (req) => {
    lab.configure(parse(z.object({ aiPerDay: z.number().int().min(0).max(100) }), req.body).aiPerDay);
    return labState();
  });
  app.put("/api/laboratorio/practica", async (req) => {
    lab.setPractice(parse(z.object({ on: z.boolean() }), req.body).on);
    return labState();
  });
  app.post("/api/laboratorio/mercados", async () => {
    survey.studyNow();
    return { ok: true };
  });
  app.get("/api/mercados", async () => radar.state());
  // ---------- robot de tendencia (dinero simulado) ----------
  app.get("/api/tendencia", async () => trend.state());
  app.post("/api/tendencia/encender", async (req) => {
    await trend.start(parse(z.object({ amount: z.number().min(50).max(1_000_000).default(1000) }), req.body).amount);
    return trend.state();
  });
  app.post("/api/tendencia/pausar", async () => {
    trend.pause();
    return trend.state();
  });
  app.post("/api/tendencia/reiniciar", async () => {
    trend.reset();
    return trend.state();
  });
  // ---------- estrategias y pruebas ----------
  app.get("/api/estrategias", async () => strategies.list());
  app.post("/api/estrategias", async (req) => strategies.add(parse(zStrategy, req.body)));
  app.put<{ Params: { id: string } }>("/api/estrategias/:id", async (req) => strategies.update(parse(zId, req.params.id), parse(zStrategy, req.body)));
  app.post<{ Params: { id: string } }>("/api/estrategias/:id/duplicar", async (req) => strategies.duplicate(parse(zId, req.params.id)));
  app.delete<{ Params: { id: string } }>("/api/estrategias/:id", async (req) => {
    strategies.remove(parse(zId, req.params.id));
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/estrategias/:id/activar", async (req) => {
    const b = parse(z.object({ env: zEnv, on: z.boolean() }), req.body);
    return strategies.activate(parse(zId, req.params.id), b.env, b.on);
  });
  app.post<{ Params: { id: string } }>("/api/estrategias/:id/autorizar", async (req) => strategies.authorizeReal(parse(zId, req.params.id), parse(z.object({ version: z.number().int().positive() }), req.body).version));
  app.get<{ Params: { id: string } }>("/api/estrategias/:id/versiones", async (req) => strategies.versions(parse(zId, req.params.id)));

  let testing = false;
  async function heavy<T>(b: BacktestInput, work: (c: Awaited<ReturnType<typeof hub.history>>, s: ReturnType<typeof strategies.get>) => Promise<T>): Promise<T> {
    if (testing) throw new AppError("Ya hay una prueba en curso. Espera a que termine.", 409);
    testing = true;
    try {
      const s = strategies.get(b.strategyId);
      const c = await hub.history(b.instrumentId, s.timeframe, b.candles);
      if (c.length < 300) throw new AppError("Solo hay " + c.length + " velas de esa temporalidad: se necesitan al menos 300.");
      return await work(c, s);
    } finally {
      testing = false;
    }
  }
  const nameOf = (id: string) => hub.find(id)?.symbol ?? String(db.get("SELECT symbol FROM instruments WHERE id=?", id)?.symbol ?? id);
  /** Una opción solo se compra en las horas en que el bróker la vende. */
  const hoursOf = (b: BacktestInput, mode: string) => (b.model === "opcion" ? openHours(hub.find(b.instrumentId)?.modes.find((m) => m.kind === mode)?.schedule ?? []) : undefined);
  app.post("/api/pruebas", async (req): Promise<BacktestResult> => {
    const b = parse(zBacktest, req.body);
    return heavy(b, async (c, s) => {
      const r = await backtest(c, s, { ...b, open: hoursOf(b, s.mode) });
      const data: Omit<BacktestResult, "id"> = { createdAt: now(), strategyId: s.id, strategyName: s.name, strategyVersion: s.version, symbol: nameOf(b.instrumentId), timeframe: s.timeframe, input: b, from: c[0].t, to: c.at(-1)!.t, candles: c.length, ...r };
      const row = db.get("INSERT INTO backtests(strategy_id,strategy_version,instrument_id,tf,data,created_at) VALUES(?,?,?,?,?,?) RETURNING id", s.id, s.version, b.instrumentId, s.timeframe, JSON.stringify(data), data.createdAt)!;
      return { ...data, id: Number(row.id) };
    });
  });
  app.get("/api/pruebas", async () =>
    db.all("SELECT id, data FROM backtests ORDER BY id DESC LIMIT 60").map((r) => {
      const { trades: _t, equity: _e, walk: _w, ...b } = JSON.parse(String(r.data)) as BacktestResult;
      return { ...b, id: Number(r.id) };
    }),
  );
  app.get<{ Params: { id: string } }>("/api/pruebas/:id", async (req): Promise<BacktestResult> => {
    const r = db.get("SELECT id, data FROM backtests WHERE id=?", parse(zId, req.params.id));
    if (!r) throw new AppError("Esa prueba no existe.", 404);
    return { ...(JSON.parse(String(r.data)) as BacktestResult), id: Number(r.id) };
  });
  app.post("/api/pruebas/optimizar", async (req) => {
    const b = parse(zBacktest, req.body);
    return heavy(b, (c, s) => optimize(c, s, { ...b, open: hoursOf(b, s.mode) }));
  });

  // ---------- IA ----------
  app.get("/api/ia", async () => ai.state());
  app.put("/api/ia/config", async (req) => {
    ai.saveConfig(parse(zAiConfig, req.body));
    return ai.state();
  });
  app.put<{ Params: { id: string } }>("/api/ia/:id", async (req) => {
    ai.save(req.params.id, parse(zProvider, req.body));
    return ai.state();
  });
  app.delete<{ Params: { id: string } }>("/api/ia/:id", async (req) => {
    ai.forget(req.params.id);
    return ai.state();
  });
  app.get<{ Params: { id: string } }>("/api/ia/:id/modelos", async (req) => ai.models(req.params.id));
  app.post<{ Params: { id: string } }>("/api/ia/:id/probar", async (req) => ai.test(req.params.id));
  app.get("/api/ia/historial", async () => ai.runs());
  app.get("/api/agentes", async () => agents.list());
  const zAgentId = z.enum(AGENT_IDS as [(typeof AGENT_IDS)[number], ...typeof AGENT_IDS]);
  app.put<{ Params: { id: string } }>("/api/agentes/:id", async (req) => {
    agents.save(parse(zAgentId, req.params.id), parse(zAgent, req.body));
    return agents.list();
  });
  app.post<{ Params: { id: string } }>("/api/agentes/:id/ejecutar", async (req) => agents.run(parse(zAgentId, req.params.id), parse(z.object({ task: text(2000).optional() }), req.body).task));
  app.post("/api/agentes/preguntar", async (req) => agents.ask(parse(z.object({ question: text(2000).min(3) }), req.body).question));

  // ---------- avisos, auditoría y copias ----------
  app.get("/api/avisos", async () => notices.list());
  app.post("/api/avisos/leidos", async (req) => {
    notices.markRead(parse(z.object({ id: z.number().int().positive().optional() }), req.body).id);
    return { ok: true };
  });
  const zChannel = z.enum(Object.keys(CHANNELS) as [ChannelId, ...ChannelId[]]);
  app.get("/api/canales", async () => notices.channels());
  app.put<{ Params: { id: string } }>("/api/canales/:id", async (req) => {
    notices.saveChannel(parse(zChannel, req.params.id), parse(z.object({ enabled: z.boolean(), kinds: z.array(z.enum(NOTICE_KINDS)), public: z.record(z.string(), text(200)), secret: text(600).optional(), commands: z.boolean().optional() }), req.body));
    return notices.channels();
  });
  app.delete<{ Params: { id: string } }>("/api/canales/:id", async (req) => {
    notices.forgetChannel(parse(zChannel, req.params.id));
    return notices.channels();
  });
  app.post<{ Params: { id: string } }>("/api/canales/:id/probar", async (req) => {
    await notices.test(parse(zChannel, req.params.id));
    return { ok: true };
  });
  app.get("/api/resumen", async () => summary.config());
  app.put("/api/resumen", async (req) => {
    summary.save(parse(z.object({ on: z.boolean(), at: zTime }), req.body));
    return summary.config();
  });
  app.post("/api/resumen/enviar", async () => {
    summary.sendNow();
    return { ok: true };
  });
  app.get("/api/auditoria", async () => db.auditList(500));
  app.get("/api/respaldos", async () => backup.state());
  app.post("/api/respaldos", async () => {
    backup.make();
    db.audit("yo", "Creó una copia de la base");
    return backup.state();
  });

  // ---------- control local ----------
  app.post("/api/control/abrir", async () => {
    options.onOpen?.();
    return { ok: true };
  });
  app.post("/api/control/apagar", async () => {
    setTimeout(() => options.onShutdown?.(), 100);
    return { ok: true };
  });

  // ---------- interfaz ----------
  app.get<{ Querystring: { llave?: string } }>("/entrar", (req, reply) => {
    if (typeof req.query.llave === "string" && same(req.query.llave, key)) reply.header("set-cookie", COOKIE + "=" + key + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000");
    return reply.code(303).header("location", "/").send(); // la llave no queda en la barra de direcciones
  });
  if (existsSync(path.join(DIST, "index.html"))) {
    // Se leen al pedirlos: si la interfaz se recompila con BradTrade abierto, la página no queda en blanco.
    await app.register(fastifyStatic, { root: DIST, index: false });
    const page = (reply: FastifyReply) => reply.header("cache-control", "no-store").type("text/html; charset=utf-8").send(readFileSync(path.join(DIST, "index.html"), "utf8"));
    app.get("/", (_req, reply) => page(reply));
    app.setNotFoundHandler((req, reply) => (req.url.startsWith("/api/") || req.method !== "GET" ? reply.code(404).send({ error: "Ruta no encontrada." }) : page(reply)));
  }

  return {
    app, db, bus, brokers, hub, scanner, engine, cookie: COOKIE, robot, lab, survey, pulse, summary, telegram, risk, account, strategies, ai, agents, news, notices, backup, key, controlToken, run,
    async close() {
      closed = true;
      clearInterval(timer);
      hub.close();
      notices.close();
      pulse.close();
      await Promise.all([telegram.close(), survey.close(), robot.idle(), scanner.idle(), news.idle(), agents.close(), lab.close(), trend.close(), radar.close(), engine.idle()]);
      await Promise.all([brokers.demo.close(), brokers.real.close(), publicFeed.close()]);
      for (const r of live) r.raw.end();
      await app.close();
      db.close();
    },
  };
}
export type BradTrade = Awaited<ReturnType<typeof createApp>>;
