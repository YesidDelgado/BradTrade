/** Rendimiento de las operaciones cerradas. Solo cuenta resultados confirmados. */
import { metrics } from "../shared/stats.ts";
import { tfLabel, type Env, type Order, type PerfGroup, type Performance } from "../shared/types.ts";
import type { Db } from "./db.ts";
import type { Engine } from "./exec/engine.ts";
import { ZONE } from "./exec/risk.ts";
import { localParts, sessionAt } from "./market/calendar.ts";

export function performance(db: Db, engine: Engine, env: Env): Performance {
  const orders = engine.list(env, 5000).reverse();
  const done = orders.filter((o) => o.status === "cerrada" && o.pnl !== null).sort((a, b) => a.closedAt!.localeCompare(b.closedAt!));
  const balance = db.get("SELECT balance b FROM accounts WHERE env=?", env)?.b as number | null | undefined;
  const net = done.reduce((s, o) => s + o.pnl!, 0);
  // Capital de partida aproximado: saldo de hoy menos lo ganado aquí. Sin saldo, la rentabilidad no se calcula.
  const capital = balance ? Math.max(0, balance - net) : 0;
  const at = (o: Order) => Date.parse(o.openedAt ?? o.createdAt);
  const group = (key: (o: Order) => string, label = (k: string) => k): PerfGroup[] => {
    const map = new Map<string, number[]>();
    for (const o of done) {
      const k = key(o);
      const list = map.get(k);
      if (list) list.push(o.pnl!);
      else map.set(k, [o.pnl!]);
    }
    return [...map].map(([k, v]) => ({ key: k, label: label(k), metrics: metrics(v, capital) })).sort((a, b) => b.metrics.net - a.metrics.net);
  };
  let v = 0;
  const conditions = new Map<string, { label: string; withWin: number; withLoss: number }>();
  for (const r of db.all("SELECT s.checks, o.pnl FROM orders o JOIN signals s ON s.id=o.signal_id WHERE o.env=? AND o.status='cerrada' AND o.pnl<>0", env)) {
    for (const c of JSON.parse(String(r.checks)) as { label: string; ok: boolean }[]) {
      if (!c.ok) continue;
      const x = conditions.get(c.label) ?? { label: c.label, withWin: 0, withLoss: 0 };
      if (Number(r.pnl) > 0) x.withWin++;
      else x.withLoss++;
      conditions.set(c.label, x);
    }
  }
  const failed = new Map<string, number>();
  for (const o of orders) if (o.status === "fallida" || o.status === "incierta") failed.set(o.message ?? "Sin detalle", (failed.get(o.message ?? "Sin detalle") ?? 0) + 1);
  return {
    env,
    metrics: metrics(done.map((o) => o.pnl!), capital),
    equity: done.map((o) => ({ t: Math.floor(Date.parse(o.closedAt!) / 1000), v: Math.round((v += o.pnl!) * 100) / 100 })),
    byInstrument: group((o) => o.symbol),
    byStrategy: group((o) => o.strategyName ?? (o.origin === "persona" ? "Operación manual" : "Propuesta de la IA")),
    byTimeframe: group((o) => String(o.timeframe ?? 0), (k) => (k === "0" ? "Sin temporalidad" : tfLabel(Number(k)))),
    bySession: group((o) => sessionAt(at(o))),
    byHour: group((o) => localParts(at(o), ZONE).time.slice(0, 2), (k) => k + ":00").sort((a, b) => a.key.localeCompare(b.key)),
    errors: [...failed].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    conditions: [...conditions.values()].sort((a, b) => b.withWin + b.withLoss - a.withWin - a.withLoss),
  };
}
