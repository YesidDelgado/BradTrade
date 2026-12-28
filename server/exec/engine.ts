/**
 * Motor de ejecución: única puerta hacia el bróker. Registra antes de enviar, envía una sola vez y no da por hecho nada que
 * el bróker no confirme. Una orden sin respuesta queda "incierta": se busca leyendo y nunca se repite.
 */
import type { Candle, Direction, Env, OptionKind, Order, OrderStatus, RiskCheck } from "../../shared/types.ts";
import { DURATIONS, lastsAsPlanned } from "../../shared/options.ts";
import type { Account } from "../account.ts";
import type { IqConnector } from "../broker/iqoption/connector.ts";
import { BrokerError, type OrderClosed } from "../broker/types.ts";
import type { Bus } from "../bus.ts";
import { now, type Db, type Row } from "../db.ts";
import { AppError, errorText } from "../errors.ts";
import type { Hub } from "../market/hub.ts";
import type { News } from "../market/news.ts";
import type { Notices } from "../notices.ts";
import type { Candidate, Context, Risk } from "./risk.ts";

const EXPIRED_MIN = 30;
export type NewOrder = {
  /** Misma clave = misma operación: la segunda se descarta. */
  key: string;
  env: Env;
  origin: Order["origin"];
  instrumentId: string;
  mode: OptionKind;
  direction: Direction;
  durationSec: number;
  amount?: number;
  strategyId?: number;
  strategyVersion?: number;
  signalId?: number;
  timeframe?: number;
  reason: string;
  /** Hasta cuándo vale la señal, en milisegundos. */
  validUntil: number;
};
const toOrder = (r: Row): Order => ({
  id: Number(r.id), env: r.env as Env, origin: r.origin as Order["origin"], status: r.status as OrderStatus, instrumentId: String(r.instrument_id), symbol: String(r.symbol), mode: r.mode as OptionKind,
  direction: r.direction as Direction, amount: Number(r.amount), currency: String(r.currency), payout: r.payout as number | null, durationSec: Number(r.duration), strategyId: r.strategy_id as number | null,
  strategyName: (r.strategy_name as string | null) ?? null, timeframe: r.tf as number | null, reason: String(r.reason), risk: JSON.parse(String(r.risk)) as RiskCheck[], brokerId: r.broker_id as string | null,
  openPrice: r.open_price as number | null, closePrice: r.close_price as number | null, result: r.result as Order["result"], pnl: r.pnl as number | null, message: r.message as string | null, createdAt: String(r.created_at),
  expiresAt: r.expires_at as string | null, sentAt: r.sent_at as string | null, openedAt: r.opened_at as string | null, expiryAt: r.expiry_at as string | null, closedAt: r.closed_at as string | null,
});
const SELECT = "SELECT o.*, json_extract(s.data,'$.name') strategy_name FROM orders o LEFT JOIN strategies s ON s.id=o.strategy_id ";
const word = (d: Direction) => (d === "alza" ? "compra" : "venta");
const money = (v: number, c: string) => (v > 0 ? "+" : "") + v.toFixed(2) + " " + c;

export function createEngine(deps: { db: Db; bus: Bus; notices: Notices; hub: Hub; risk: Risk; news: News; account: Account; brokers: Record<Env, IqConnector>; mode(env: Env): string }) {
  const { db, bus, notices, hub, risk, news, account, brokers } = deps;
  let emergency = false;
  let lane: Promise<unknown> = Promise.resolve();
  let sweeping = false;
  /** Una orden a la vez: así los límites se revisan con lo anterior ya contado. */
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = lane.then(work, work);
    lane = next.catch(() => undefined);
    return next;
  };
  const get = (id: number): Order => {
    const r = db.get(SELECT + "WHERE o.id=?", id);
    if (!r) throw new AppError("Esa operación no existe.", 404);
    return toOrder(r);
  };
  const versionOf = (id: number) => (db.get("SELECT s.strategy_version v FROM orders o JOIN signals s ON s.id=o.signal_id WHERE o.id=?", id)?.v as number | undefined) ?? null;
  const changed = () => bus.changed("ordenes", "estado");
  const finish = (id: number, status: OrderStatus, message: string | null) => {
    db.run("UPDATE orders SET status=?, message=? WHERE id=?", status, message, id);
    changed();
  };

  /** Lee todo lo que las reglas necesitan, en el momento. */
  async function context(env: Env, instrumentId: string, mode: OptionKind, timeframe: number | null, auto: boolean, durationSec?: number): Promise<Context> {
    const b = brokers[env];
    const st = b.status();
    const instrument = instrumentId.startsWith("iq:") ? hub.find(instrumentId) : null;
    let payout = instrument?.modes.find((m) => m.kind === mode)?.payout ?? null;
    if (b.ready() && instrument) {
      if (mode === "digital") payout = await b.digitalPayout(instrumentId).catch(() => null);
      await hub.candles(instrumentId, timeframe ?? 60, 2, 1_000).catch((): { closed: Candle[] } => ({ closed: [] }));
    }
    const q = hub.quote(instrumentId);
    // El reloj del bróker y el de este equipo pueden diferir: la edad se mide con el del bróker.
    const quoteAt = q ? q.at - (b.serverNow() - Date.now()) : null;
    return { connected: b.ready(), accountVerified: st.accountVerified, balance: st.balance, latencyMs: st.latencyMs, instrument, listAgeMs: hub.listAge(), payout, quoteAt, emergency, onTime: durationSec === undefined || lastsAsPlanned(mode, b.serverNow() / 1000, durationSec), events: news.events(), eventsFresh: news.eventsFresh(), restricted: auto && deps.mode(env) === "semiautonomo" };
  }

  async function submit(n: NewOrder, needsApproval: boolean): Promise<Order> {
    return serial(async () => {
      const st = brokers[n.env].status();
      const auto = n.origin !== "persona";
      if (!DURATIONS[n.mode].includes(n.durationSec / 60)) throw new AppError("Esa duración no existe para esta modalidad.");
      const x = await context(n.env, n.instrumentId, n.mode, n.timeframe ?? null, auto, n.durationSec);
      const amount = n.amount ?? risk.amountFor(n.env, x.balance ?? 0);
      const symbol = x.instrument?.symbol ?? n.instrumentId;
      const c: Candidate = { env: n.env, instrumentId: n.instrumentId, symbol, mode: n.mode, direction: n.direction, amount, strategyId: n.strategyId ?? null, strategyVersion: n.strategyVersion ?? null, auto };
      const r = risk.evaluate(c, x);
      const failed = r.checks.filter((k) => !k.ok);
      const row = db.get(
        "INSERT INTO orders(key,env,origin,status,instrument_id,symbol,mode,direction,amount,currency,payout,duration,strategy_id,signal_id,tf,reason,risk,message,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO NOTHING RETURNING id",
        n.key, n.env, n.origin, r.ok ? "propuesta" : "rechazada", n.instrumentId, symbol, n.mode, n.direction, amount, st.currency ?? "", x.payout, n.durationSec, n.strategyId ?? null, n.signalId ?? null, n.timeframe ?? null, n.reason.slice(0, 1000),
        JSON.stringify(r.checks), failed.length ? failed.map((k) => k.rule + ": " + k.detail).join(". ") : null, now(), new Date(n.validUntil).toISOString(),
      );
      if (!row) throw new AppError("Esa operación ya se había registrado: no se repite.", 409);
      const id = Number(row.id);
      changed();
      if (!r.ok) {
        db.audit("sistema", "Riesgo rechazó una " + word(n.direction) + " de " + symbol, failed.map((k) => k.rule).join(", "), n.env);
        return get(id);
      }
      if (needsApproval) {
        notices.add({ kind: "operacion", level: "aviso", title: "Operación por aprobar: " + word(n.direction) + " de " + symbol, body: n.env.toUpperCase() + ", " + amount + " " + (st.currency ?? "") + ". " + n.reason.slice(0, 200), link: "robot" });
        return get(id);
      }
      return send(id, auto ? "robot" : "yo", n.validUntil);
    });
  }

  /** Envía una orden ya registrada y revisada. Solo se llama una vez por orden: el cambio de estado lo garantiza. */
  async function send(id: number, actor: "yo" | "robot", validUntil: number): Promise<Order> {
    const o = get(id);
    try {
      account.assertCanSend(o.env, o.mode);
    } catch (e) {
      finish(id, "rechazada", errorText(e));
      return get(id);
    }
    if (!db.run("UPDATE orders SET status='enviando', sent_at=? WHERE id=? AND status='propuesta'", now(), id).changes) throw new AppError("Esa operación ya no está pendiente.", 409);
    changed();
    try {
      const ack = await brokers[o.env].placeOrder({
        env: o.env, kind: o.mode, instrumentId: o.instrumentId, direction: o.direction, amount: o.amount, durationSec: o.durationSec, exact: o.strategyId !== null,
        guard() {
          if (emergency) throw new Error("Parada de emergencia activa.");
          if (Date.now() > validUntil) throw new Error("La señal venció antes de enviarse.");
          account.assertCanSend(o.env, o.mode);
        },
      });
      db.run("UPDATE orders SET status='abierta', broker_id=?, balance_id=?, open_price=?, opened_at=?, expiry_at=? WHERE id=? AND status='enviando'", ack.brokerId, ack.balanceId, ack.openPrice, now(), new Date(ack.expiryAt).toISOString(), id);
      db.audit(actor, "Ejecutó una " + word(o.direction) + " de " + o.symbol, o.amount + " " + o.currency + ". Operación " + ack.brokerId + " confirmada por IQ Option", o.env);
      notices.add({ kind: "operacion", title: "Operación ejecutada: " + word(o.direction) + " de " + o.symbol, body: o.env.toUpperCase() + ", " + o.amount + " " + o.currency + ". Confirmada por IQ Option.", link: "historial" });
      changed();
      const early = pendingClosed.get(o.env + "|" + ack.brokerId);
      if (early) onClosed(o.env, early);
    } catch (e) {
      const kind = e instanceof BrokerError ? e.kind : "incierto"; // un fallo inesperado tras empezar a enviar también es duda
      const text = errorText(e);
      if (kind === "incierto") {
        db.run("UPDATE orders SET status='incierta', message=?, expiry_at=? WHERE id=?", text + " Se está verificando; no se repetirá.", new Date(Date.now() + o.durationSec * 1000 + 60_000).toISOString(), id);
        notices.add({ kind: "error", level: "critico", title: "Operación sin confirmar en " + o.symbol, body: "Revisa tu cuenta en IQ Option. BradTrade la busca y no la repite.", link: "historial" });
      } else {
        db.run("UPDATE orders SET status='fallida', message=?, sent_at=CASE WHEN ? THEN NULL ELSE sent_at END WHERE id=?", text, kind === "validacion" ? 1 : 0, id);
        notices.add({ kind: "error", level: "aviso", title: "No se ejecutó la operación de " + o.symbol, body: text, link: "historial" });
      }
      db.audit(actor, kind === "incierto" ? "Envió una orden sin confirmación" : "No se ejecutó una orden de " + o.symbol, text, o.env);
      changed();
    }
    return get(id);
  }

  /** Un resultado puede llegar antes que la confirmación: se guarda un momento. */
  const pendingClosed = new Map<string, OrderClosed>();
  function onClosed(env: Env, c: OrderClosed) {
    const r = db.get("SELECT id FROM orders WHERE env=? AND broker_id=? AND mode=?", env, c.brokerId, c.kind);
    if (!r) {
      pendingClosed.set(env + "|" + c.brokerId, c);
      if (pendingClosed.size > 200) pendingClosed.delete(pendingClosed.keys().next().value!);
      return;
    }
    close(Number(r.id), c);
  }
  function close(id: number, c: OrderClosed) {
    // No se puede perder más de lo apostado ni ganar varias veces el monto en una opción simple. Si pasa, se leyó mal: sigue abierta y se consulta.
    const was = get(id);
    if (c.pnl < -was.amount - 0.01 || (was.mode !== "digital" && c.pnl > was.amount * 3)) return void db.audit("sistema", "Descartó un resultado imposible de " + was.symbol, money(c.pnl, was.currency) + " con un monto de " + was.amount + ". Se volverá a consultar.", was.env);
    const done = db.run("UPDATE orders SET status='cerrada', broker_id=coalesce(broker_id,?), result=?, pnl=?, open_price=coalesce(open_price,?), close_price=?, closed_at=?, message=NULL WHERE id=? AND status IN ('abierta','incierta','enviando')", c.brokerId, c.result, c.pnl, c.openPrice, c.closePrice, now(), id).changes;
    if (!done) return;
    const o = get(id);
    pendingClosed.delete(o.env + "|" + c.brokerId);
    // Ciclo completo en DEMO: abrió, cerró y el bróker dio el resultado. Desde aquí la modalidad queda comprobada.
    if (o.env === "demo" && db.run("INSERT INTO verifications(kind,order_id,at) VALUES(?,?,?) ON CONFLICT DO NOTHING", o.mode, id, now()).changes) db.audit("sistema", "Modalidad " + o.mode + " comprobada en DEMO", "Operación " + c.brokerId, "demo");
    db.audit("sistema", "Cerró la operación de " + o.symbol, (o.result ?? "") + " " + money(c.pnl, o.currency), o.env);
    notices.add({ kind: "resultado", level: c.pnl < 0 ? "aviso" : "info", title: (c.pnl > 0 ? "Ganancia" : c.pnl < 0 ? "Pérdida" : "Empate") + " en " + o.symbol + ": " + money(c.pnl, o.currency), body: o.env.toUpperCase() + (o.strategyName ? ", " + o.strategyName : ""), link: "historial" });
    const limit = risk.reached(o.env);
    if (limit) notices.add({ kind: "riesgo", level: "critico", title: limit + " alcanzado en " + o.env.toUpperCase(), body: "Riesgo bloquea nuevas operaciones hasta mañana o hasta que cambies el límite.", link: "riesgo", dedupe: "limite-" + o.env + "-" + limit + "-" + risk.usage(o.env).day });
    changed();
  }
  for (const env of ["demo", "real"] as const) brokers[env].onClosed((c) => onClosed(env, c));

  // Lo que quedó a medio enviar en un cierre inesperado es incierto, no fallido.
  db.run("UPDATE orders SET status='incierta', message='BradTrade se cerró mientras se enviaba. Se está verificando.' WHERE status='enviando'");

  async function verify(o: Order): Promise<void> {
    const b = brokers[o.env];
    if (!b.ready()) return;
    if (o.brokerId) {
      const c = await b.resolve(o.mode, o.brokerId);
      if (c) close(o.id, c);
      return;
    }
    const found = await b.locate({ kind: o.mode, instrumentId: o.instrumentId, direction: o.direction, amount: o.amount, sentAt: Date.parse(o.sentAt!) + (b.serverNow() - Date.now()) });
    if (found.found === "abierta") {
      db.run("UPDATE orders SET status='abierta', broker_id=?, opened_at=sent_at, message=NULL WHERE id=? AND status='incierta'", found.brokerId, o.id);
      db.audit("sistema", "Encontró una orden sin confirmar", "Operación " + found.brokerId, o.env);
      changed();
    } else if (found.found === "cerrada") close(o.id, found.closed);
    else if (found.found === "ninguna" && Date.now() > Date.parse(o.sentAt!) + 60_000) {
      finish(o.id, "fallida", "IQ Option no la tiene registrada: no se ejecutó.");
      db.audit("sistema", "Una orden sin confirmar no existe en IQ Option", o.symbol, o.env);
    }
  }

  const list = (where: string, ...args: (string | number)[]) => db.all(SELECT + where, ...args).map(toOrder);
  return {
    submit,
    get,
    context,
    emergency: () => emergency,
    setEmergency(on: boolean) {
      emergency = on;
      if (on) {
        const n = db.run("UPDATE orders SET status='descartada', message='Parada de emergencia' WHERE status='propuesta'").changes;
        if (n) changed();
      }
    },
    approve: (id: number) =>
      serial(async () => {
        const o = get(id);
        if (o.status !== "propuesta") throw new AppError("Esa operación ya no está pendiente.", 409);
        const until = Date.parse(o.expiresAt!);
        if (Date.now() > until) {
          finish(id, "vencida", "La señal venció sin aprobarse.");
          throw new AppError("La señal venció. Espera una nueva.", 409);
        }
        const x = await context(o.env, o.instrumentId, o.mode, o.timeframe, false, o.durationSec);
        const r = risk.evaluate({ env: o.env, instrumentId: o.instrumentId, symbol: o.symbol, mode: o.mode, direction: o.direction, amount: o.amount, strategyId: o.strategyId, strategyVersion: versionOf(id), auto: o.origin === "robot", self: id }, x);
        db.run("UPDATE orders SET risk=?, payout=? WHERE id=?", JSON.stringify(r.checks), x.payout, id);
        if (!r.ok) {
          finish(id, "rechazada", r.checks.filter((k) => !k.ok).map((k) => k.rule + ": " + k.detail).join(". "));
          return get(id);
        }
        db.audit("yo", "Aprobó una " + word(o.direction) + " de " + o.symbol, o.amount + " " + o.currency, o.env);
        return send(id, "yo", until);
      }),
    reject(id: number) {
      if (!db.run("UPDATE orders SET status='descartada', message='Descartada por ti' WHERE id=? AND status='propuesta'", id).changes) throw new AppError("Esa operación ya no está pendiente.", 409);
      db.audit("yo", "Descartó una operación de " + get(id).symbol, "", get(id).env);
      changed();
      return get(id);
    },
    async verify(id: number) {
      const o = get(id);
      if (o.status !== "incierta" && o.status !== "abierta") throw new AppError("Esa operación ya tiene resultado.", 409);
      if (!brokers[o.env].ready()) throw new AppError("Conecta IQ Option " + o.env.toUpperCase() + " para verificar.", 409);
      await verify(o);
      return get(id);
    },
    /** La persona revisó en IQ Option una orden que BradTrade no logró confirmar. */
    settle(id: number, input: { executed: boolean; pnl: number }) {
      const o = get(id);
      if (o.status !== "incierta" && !(o.status === "abierta" && Date.parse(o.expiryAt ?? "") + EXPIRED_MIN * 60_000 < Date.now())) throw new AppError("Solo se resuelven a mano las operaciones sin confirmar.", 409);
      if (!input.executed) finish(id, "fallida", "Marcada por ti: no se ejecutó.");
      else {
        db.run("UPDATE orders SET status='cerrada', result=?, pnl=?, closed_at=?, message='Resultado escrito por ti' WHERE id=?", input.pnl > 0 ? "ganada" : input.pnl < 0 ? "perdida" : "empate", input.pnl, now(), id);
        changed();
      }
      db.audit("yo", "Resolvió a mano la operación de " + o.symbol, input.executed ? money(input.pnl, o.currency) : "No se ejecutó", o.env);
      return get(id);
    },
    list: (env: Env, limit = 300) => list("WHERE o.env=? ORDER BY o.id DESC LIMIT ?", env, limit),
    pending: (env: Env) => list("WHERE o.env=? AND o.status='propuesta' ORDER BY o.id DESC", env),
    counts: (env: Env) => {
      const r = db.get("SELECT sum(status='propuesta') p, sum(status='abierta') a, sum(status='incierta') i FROM orders WHERE env=?", env)!;
      return { proposals: Number(r.p ?? 0), openOrders: Number(r.a ?? 0), uncertain: Number(r.i ?? 0) };
    },
    /** Vence propuestas y busca resultados que no llegaron por aviso. */
    async sweep() {
      const n = db.run("UPDATE orders SET status='vencida', message='La señal venció sin aprobarse.' WHERE status='propuesta' AND expires_at<?", now()).changes;
      if (n) changed();
      if (sweeping) return;
      sweeping = true;
      try {
        const due = new Date(Date.now() - 4_000).toISOString();
        for (const o of list("WHERE (o.status='incierta' AND o.sent_at<?) OR (o.status='abierta' AND o.expiry_at<?)", due, due)) await verify(o).catch(() => undefined); // se reintenta en la próxima vuelta: solo lee
      } finally {
        sweeping = false;
      }
    },
    idle: () => lane.then(() => undefined),
  };
}
export type Engine = ReturnType<typeof createEngine>;
