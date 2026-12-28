/**
 * Gestor de cuentas. BradTrade arranca siempre en DEMO y con la ejecución REAL bloqueada: ninguna de las dos cosas se
 * recuerda entre reinicios. Cambiar de entorno y habilitar REAL son decisiones separadas y con confirmación escrita.
 */
import type { Env, OptionKind, Verification } from "../shared/types.ts";
import type { BrokerConnector } from "./broker/types.ts";
import type { Bus } from "./bus.ts";
import type { Db } from "./db.ts";
import { AppError } from "./errors.ts";
import type { Risk } from "./exec/risk.ts";

export const CONFIRM_REAL = "OPERAR EN REAL";

export function createAccount(deps: { db: Db; bus: Bus; brokers: Record<Env, BrokerConnector>; risk: Risk }) {
  const { db, bus, brokers, risk } = deps;
  let env: Env = "demo";
  let armed = false;
  const listeners: ((from: Env, to: Env) => void)[] = [];
  const verified = (): Verification[] => db.all("SELECT kind, at, order_id FROM verifications").map((r) => ({ kind: r.kind as OptionKind, at: String(r.at), orderId: Number(r.order_id) }));

  /** Qué falta para poder habilitar la ejecución REAL. */
  function blockers(): string[] {
    const out: string[] = [];
    if (env !== "real") out.push("Cambia al entorno REAL.");
    if (!brokers.real.status().accountVerified) out.push("Conecta IQ Option REAL y espera a que se compruebe el tipo de cuenta.");
    if (!risk.config("real").confirmed) out.push("Guarda los límites de riesgo de REAL.");
    if (!verified().length) out.push("Completa en DEMO al menos una operación con resultado confirmado por IQ Option.");
    return out;
  }
  function disarm(why: string, actor: "yo" | "sistema" = "yo") {
    if (!armed) return;
    armed = false;
    db.audit(actor, "Bloqueó la ejecución REAL", why, "real");
    bus.changed("estado");
  }
  const demand = (text: string) => {
    if (text.trim() !== CONFIRM_REAL) throw new AppError("Escribe " + CONFIRM_REAL + " para confirmar.");
  };
  return {
    env: () => env,
    armed: () => armed,
    verified,
    blockers,
    disarm,
    onSwitch: (f: (from: Env, to: Env) => void) => void listeners.push(f),
    switchTo(next: Env, confirm = "") {
      if (next === env) return;
      if (next === "real") demand(confirm);
      const from = env;
      disarm("Cambio de entorno");
      env = next;
      db.audit("yo", "Cambió al entorno " + next.toUpperCase(), "", next);
      listeners.forEach((f) => f(from, next));
      bus.changed("estado", "ordenes", "senales", "mercado");
    },
    arm(confirm: string) {
      demand(confirm);
      const missing = blockers();
      if (missing.length) throw new AppError(missing.join(" "), 409);
      armed = true;
      db.audit("yo", "Habilitó la ejecución REAL", "Hasta que se cierre BradTrade, se cambie de entorno o se bloquee", "real");
      bus.changed("estado");
    },
    /** Última barrera antes de enviar: vale para personas y para el robot. */
    assertCanSend(orderEnv: Env, kind: OptionKind) {
      if (orderEnv !== env) throw new AppError("La orden es de " + orderEnv.toUpperCase() + " y el entorno activo es " + env.toUpperCase() + ".", 409);
      if (orderEnv === "demo") return;
      if (!armed) throw new AppError("La ejecución REAL está bloqueada.", 409);
      if (!verified().some((v) => v.kind === kind)) throw new AppError("Esta modalidad aún no tiene una operación confirmada en DEMO.", 409);
    },
  };
}
export type Account = ReturnType<typeof createAccount>;
