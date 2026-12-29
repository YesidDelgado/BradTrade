/**
 * Gestor de riesgo. Reglas deterministas: ningún modo de autonomía, agente ni persona las salta. Cada orden guarda el
 * resultado de todas. Si falta un dato para comprobar una regla, la regla no se cumple.
 */
import { breakevenFor } from "../../shared/stats.ts";
import type { BacktestResult, Direction, EconomicEvent, Env, Instrument, OptionKind, RiskCheck, RiskConfig, RiskUsage } from "../../shared/types.ts";
import type { Db } from "../db.ts";
import { AppError } from "../errors.ts";
import { blackout, localParts, zoned } from "../market/calendar.ts";

export const ZONE = "America/Bogota";
const DEFAULTS: Record<Env, RiskConfig> = {
  demo: {
    confirmed: true, maxCapital: 1000, sizing: "fijo", amount: 1, percent: 1, maxDailyLoss: 100, dailyTarget: 0, maxTradesPerDay: 500, maxOpen: 3, maxExposure: 10, maxLossStreak: 20, cooldownMin: 0,
    minPayout: 0.7, maxDataAgeSec: 15, maxLatencyMs: 2000, newsMin: 15, requireBacktest: false, instruments: [], strategies: [], days: [1, 2, 3, 4, 5, 6, 0], from: "00:00", to: "23:59",
  },
  real: {
    confirmed: false, maxCapital: 50, sizing: "fijo", amount: 1, percent: 1, maxDailyLoss: 5, dailyTarget: 0, maxTradesPerDay: 5, maxOpen: 1, maxExposure: 1, maxLossStreak: 3, cooldownMin: 30,
    minPayout: 0.8, maxDataAgeSec: 10, maxLatencyMs: 1500, newsMin: 30, requireBacktest: true, instruments: [], strategies: [], days: [1, 2, 3, 4, 5], from: "07:00", to: "17:00",
  },
};
const OPEN = "('enviando','incierta','abierta')";
export const today = (at = Date.now()) => localParts(at, ZONE).day;

export type Candidate = { env: Env; instrumentId: string; symbol: string; mode: OptionKind; direction: Direction; amount: number; strategyId: number | null; strategyVersion: number | null; auto: boolean; /** Orden que se vuelve a revisar: no se cuenta a sí misma. */ self?: number };
export type Context = {
  connected: boolean;
  accountVerified: boolean;
  balance: number | null;
  latencyMs: number | null;
  instrument: Instrument | null;
  listAgeMs: number;
  payout: number | null;
  quoteAt: number | null;
  emergency: boolean;
  /** El vencimiento más cercano dura lo que pide la orden. */
  onTime: boolean;
  events: EconomicEvent[];
  eventsFresh: boolean;
  restricted: boolean;
};
/** Divisas de un par. En lo que no es un par, el propio símbolo. */
const currencies = (symbol: string) => {
  const s = symbol.replace(/-.*$/, "").replace("/", "");
  return /^[A-Z]{6}$/.test(s) ? [s.slice(0, 3), s.slice(3)] : [s];
};
const m = (v: number) => (Math.round(v * 100) / 100).toLocaleString("es-CO", { maximumFractionDigits: 2 });

export function createRisk(db: Db) {
  const config = (env: Env): RiskConfig => ({ ...DEFAULTS[env], ...db.getSetting<Partial<RiskConfig>>("riesgo." + env) });
  function usage(env: Env, self = 0): RiskUsage {
    const day = today();
    const since = new Date(zoned(day, "00:00", ZONE)).toISOString();
    const done = db.all("SELECT pnl FROM orders WHERE env=? AND status='cerrada' AND closed_at>=? ORDER BY closed_at DESC, id DESC", env, since).map((r) => Number(r.pnl));
    const open = db.get("SELECT count(*) n, coalesce(sum(amount),0) s FROM orders WHERE env=? AND id<>? AND status IN " + OPEN, env, self)!;
    // Cuenta toda orden que salió hacia el bróker hoy, incluidas las de resultado incierto.
    const sent = db.get("SELECT count(*) n FROM orders WHERE env=? AND sent_at>=? AND status NOT IN ('fallida')", env, since)!;
    let streak = 0;
    for (const p of done) {
      if (p > 0) break;
      if (p < 0) streak++;
    }
    return { day, pnl: Math.round(done.reduce((a, b) => a + b, 0) * 100) / 100, trades: Number(sent.n), open: Number(open.n), exposure: Number(open.s), streak };
  }

  return {
    config,
    usage,
    defaults: (env: Env) => DEFAULTS[env],
    save(env: Env, c: RiskConfig): RiskConfig {
      if (c.from >= c.to) throw new AppError("La hora de inicio debe ser anterior a la de fin.");
      if (c.sizing === "fijo" && c.amount > c.maxExposure) throw new AppError("El monto por operación supera la exposición máxima.");
      if (c.amount > c.maxDailyLoss) throw new AppError("El monto por operación supera la pérdida máxima diaria: nunca podría operar.");
      const next = { ...c, confirmed: true };
      db.setSetting("riesgo." + env, next);
      const old = config(env);
      db.audit("yo", "Guardó los límites de riesgo", "Monto " + (c.sizing === "fijo" ? m(c.amount) : c.percent + " %") + ", pérdida diaria " + m(c.maxDailyLoss) + ", operaciones " + c.maxTradesPerDay + ", exposición " + m(c.maxExposure), env);
      return { ...old, ...next };
    },
    /** Monto según la configuración. Nunca crece por haber perdido: no hay martingala. */
    amountFor(env: Env, balance: number): number {
      const c = config(env);
      const raw = c.sizing === "fijo" ? c.amount : (Math.min(balance, c.maxCapital) * c.percent) / 100;
      return Math.floor(raw * 100) / 100;
    },
    evaluate(c: Candidate, x: Context, at = Date.now()): { ok: boolean; checks: RiskCheck[] } {
      const cfg = config(c.env);
      const u = usage(c.env, c.self);
      const checks: RiskCheck[] = [];
      const rule = (name: string, ok: boolean, detail: string) => void checks.push({ rule: name, ok, detail });
      const p = localParts(at, ZONE);
      const dow = new Date(p.day + "T00:00:00Z").getUTCDay();
      const mode = x.instrument?.modes.find((k) => k.kind === c.mode);
      const age = x.quoteAt === null ? null : Math.max(0, (at - x.quoteAt) / 1000);

      rule("Parada de emergencia", !x.emergency, x.emergency ? "Activa: no se ejecuta nada" : "Inactiva");
      rule("Límites guardados", cfg.confirmed, cfg.confirmed ? "Sí" : "Guarda los límites de este entorno primero");
      rule("Conexión", x.connected && x.accountVerified, x.connected ? (x.accountVerified ? "Conectado, cuenta " + c.env.toUpperCase() + " comprobada" : "Tipo de cuenta sin comprobar") : "Sin conexión con el bróker");
      rule("Latencia", x.latencyMs === null ? x.connected : x.latencyMs <= cfg.maxLatencyMs, x.latencyMs === null ? "Aún sin medir" : x.latencyMs + " ms, máximo " + cfg.maxLatencyMs);
      rule("Monto válido", Number.isFinite(c.amount) && c.amount > 0 && (!mode?.minAmount || c.amount >= mode.minAmount) && (!mode?.maxAmount || c.amount <= mode.maxAmount), m(c.amount) + (mode?.minAmount ? ", mínimo del bróker " + m(mode.minAmount) : ""));
      rule("Saldo", x.balance !== null && x.balance >= c.amount, x.balance === null ? "Saldo desconocido" : "Disponible " + m(x.balance));
      rule("Capital máximo", u.exposure + c.amount + Math.max(0, -u.pnl) <= cfg.maxCapital, "En uso y perdido hoy " + m(u.exposure + Math.max(0, -u.pnl)) + ", máximo " + m(cfg.maxCapital));
      rule("Mercado abierto", Boolean(x.instrument?.open && mode?.open) && x.listAgeMs < 180_000, !x.instrument ? "Instrumento no disponible" : x.listAgeMs >= 180_000 ? "La lista del bróker está desactualizada" : mode?.open ? "Abierto según el bróker" : "Cerrado según el bróker");
      rule("Modalidad ejecutable", Boolean(mode?.executable), mode?.executable ? "Admitida" : "BradTrade no ejecuta esta modalidad");
      rule("Pago mínimo", x.payout !== null && x.payout >= cfg.minPayout, x.payout === null ? "El bróker no informó el pago" : "Paga " + Math.round(x.payout * 100) + " %, mínimo " + Math.round(cfg.minPayout * 100) + " %. Equilibrio con " + (breakevenFor(x.payout) * 100).toFixed(1) + " % de acierto");
      rule("Datos al día", age !== null && age <= cfg.maxDataAgeSec, age === null ? "Sin precio" : "Último precio hace " + Math.round(age) + " s, máximo " + cfg.maxDataAgeSec);
      rule("Pérdida diaria", -u.pnl + u.exposure + c.amount <= cfg.maxDailyLoss, "Hoy " + m(u.pnl) + ", en juego " + m(u.exposure + c.amount) + ", límite " + m(cfg.maxDailyLoss));
      rule("Objetivo diario", cfg.dailyTarget <= 0 || u.pnl < cfg.dailyTarget, cfg.dailyTarget <= 0 ? "Sin objetivo" : "Hoy " + m(u.pnl) + ", objetivo " + m(cfg.dailyTarget));
      rule("Operaciones del día", u.trades < cfg.maxTradesPerDay, u.trades + " de " + cfg.maxTradesPerDay);
      rule("Operaciones abiertas", u.open < cfg.maxOpen, u.open + " de " + cfg.maxOpen);
      rule("Exposición", u.exposure + c.amount <= cfg.maxExposure, m(u.exposure + c.amount) + " de " + m(cfg.maxExposure));
      rule("Racha negativa", u.streak < cfg.maxLossStreak, u.streak + " pérdidas seguidas hoy, máximo " + cfg.maxLossStreak);
      const lost = db.get("SELECT closed_at t FROM orders WHERE env=? AND status='cerrada' AND pnl<0 ORDER BY closed_at DESC LIMIT 1", c.env);
      const since = lost ? (at - Date.parse(String(lost.t))) / 60_000 : Infinity;
      rule("Pausa tras pérdida", since >= cfg.cooldownMin, since === Infinity ? "Sin pérdidas" : "Última hace " + Math.floor(since) + " min, pausa de " + cfg.cooldownMin);
      const twin = db.get("SELECT id FROM orders WHERE env=? AND instrument_id=? AND id<>? AND status IN " + OPEN, c.env, c.instrumentId, c.self ?? 0);
      rule("Sin duplicados", !twin, twin ? "Ya hay una operación en " + c.symbol : "Ninguna abierta en " + c.symbol);
      if (c.strategyId !== null) rule("Duración exacta", x.onTime, x.onTime ? "El vencimiento coincide con la estrategia" : "El vencimiento más cercano dura otra cosa: no sería la operación que se probó");
      if (c.auto) {
        rule("Sin OTC", x.instrument !== null && !x.instrument.otc, x.instrument?.otc ? "El robot no opera OTC: su precio lo pone el propio bróker" : "Mercado real");
        // EURUSD y EURGBP a la vez son casi la misma apuesta: una operación automática por divisa.
        const mine = currencies(c.symbol);
        const same = db.all("SELECT symbol FROM orders WHERE env=? AND id<>? AND status IN " + OPEN, c.env, c.self ?? 0).map((r) => String(r.symbol)).find((s) => s !== c.symbol && currencies(s).some((k) => mine.includes(k)));
        rule("Sin apuestas repetidas", !same, same ? "Ya hay una abierta en " + same + ", que comparte divisa" : "Ninguna abierta comparte divisa");
      }
      const unsure = db.get("SELECT id FROM orders WHERE env=? AND id<>? AND status='incierta'", c.env, c.self ?? 0);
      rule("Sin operaciones inciertas", !unsure, unsure ? "La operación " + unsure.id + " está sin confirmar" : "Todas confirmadas");
      rule("Horario", cfg.days.includes(dow) && p.time >= cfg.from && p.time <= cfg.to, "Son las " + p.time + " en Bogotá; permitido de " + cfg.from + " a " + cfg.to);
      rule("Instrumento permitido", cfg.instruments.length ? cfg.instruments.includes(c.instrumentId) : !x.restricted, cfg.instruments.length ? cfg.instruments.length + " autorizados" : x.restricted ? "El modo semiautónomo exige elegir instrumentos" : "Todos");
      if (c.strategyId !== null) rule("Estrategia autorizada", cfg.strategies.length ? cfg.strategies.includes(c.strategyId) : !x.restricted, cfg.strategies.length ? cfg.strategies.length + " autorizadas" : x.restricted ? "El modo semiautónomo exige elegir estrategias" : "Todas las activas");
      if (cfg.newsMin) {
        const e = blackout(x.events, c.symbol, cfg.newsMin, at);
        rule("Noticias de alto impacto", x.eventsFresh && !e, e ? e.title + " (" + e.currency + ") cerca" : x.eventsFresh ? "Ninguna a menos de " + cfg.newsMin + " min" : "Calendario económico sin actualizar");
      }
      if (cfg.requireBacktest && c.auto && c.strategyId !== null) {
        const r = db.get("SELECT data FROM backtests WHERE strategy_id=? AND strategy_version=? AND instrument_id=? ORDER BY id DESC LIMIT 1", c.strategyId, c.strategyVersion, c.instrumentId);
        const o = r ? (JSON.parse(String(r.data)) as BacktestResult).outSample : null;
        const need = x.payout === null ? null : breakevenFor(x.payout);
        rule("Prueba histórica", Boolean(o && need !== null && o.trades >= 30 && o.winRate !== null && o.winRate > need), !o ? "Esta versión no se ha probado en " + c.symbol : "Fuera de muestra: " + o.trades + " operaciones, acierto " + (o.winRate === null ? "sin dato" : (o.winRate * 100).toFixed(1) + " %") + (need === null ? "" : ", necesita más de " + (need * 100).toFixed(1) + " %"));
      }
      return { ok: checks.every((k) => k.ok), checks };
    },
    /** Límites alcanzados hoy, para avisar una vez. */
    reached(env: Env): string | null {
      const cfg = config(env);
      const u = usage(env);
      if (-u.pnl >= cfg.maxDailyLoss) return "Pérdida diaria máxima";
      if (cfg.dailyTarget > 0 && u.pnl >= cfg.dailyTarget) return "Objetivo diario";
      if (u.streak >= cfg.maxLossStreak) return "Racha negativa máxima";
      if (u.trades >= cfg.maxTradesPerDay) return "Operaciones máximas del día";
      return null;
    },
  };
}
export type Risk = ReturnType<typeof createRisk>;
