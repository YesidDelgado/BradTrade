/** Resumen diario: qué hizo BradTrade en 24 horas, cuánto ganó o perdió y, si no operó, por qué. */
import type { Env, SummaryConfig } from "../shared/types.ts";
import type { IqConnector } from "./broker/iqoption/connector.ts";
import type { Db } from "./db.ts";
import { ZONE } from "./exec/risk.ts";
import type { Lab } from "./lab/lab.ts";
import { localParts, zoned } from "./market/calendar.ts";
import type { Notices } from "./notices.ts";
import { lasted, type Pulse } from "./pulse.ts";

const DAY = 86_400_000;
const money = (v: number) => v.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const some = (n: number, one: string, many: string) => n + " " + (n === 1 ? one : many);
const STATE = { operando: "Operando", esperando: "En espera", detenido: "Detenido", apagado: "Robot autónomo apagado" };

export function createSummary(deps: { db: Db; notices: Notices; lab: Lab; pulse: Pulse; brokers: Record<Env, IqConnector> }) {
  const { db, notices, lab, pulse, brokers } = deps;
  const config = (): SummaryConfig => ({ on: true, at: "20:00", last: null, ...db.getSetting<Partial<SummaryConfig>>("resumen") });
  const save = (c: Partial<SummaryConfig>) => db.setSetting("resumen", { ...config(), ...c });

  function build(to = Date.now()): string {
    const from = to - DAY;
    const range = [new Date(from).toISOString(), new Date(to).toISOString()] as const;
    const out: string[] = [];
    for (const env of ["demo", "real"] as const) {
      const r = db.get("SELECT count(*) n, coalesce(sum(pnl>0),0) w, coalesce(sum(pnl<0),0) l, coalesce(sum(pnl),0) s, max(currency) c FROM orders WHERE env=? AND status='cerrada' AND pnl IS NOT NULL AND closed_at>? AND closed_at<=?", env, ...range)!;
      const st = brokers[env].status();
      const n = Number(r.n);
      const now = db.get("SELECT coalesce(sum(status='incierta'),0) i, coalesce(sum(status='abierta'),0) a FROM orders WHERE env=?", env)!;
      if (env === "real" && !n && !Number(now.i) && !Number(now.a)) continue;
      const net = Math.round(Number(r.s) * 100) / 100;
      out.push(env.toUpperCase() + ": " + (n ? some(n, "operación", "operaciones") + ", " + some(Number(r.w), "ganada", "ganadas") + " y " + some(Number(r.l), "perdida", "perdidas") + ". Resultado: " + (net > 0 ? "+" : "") + money(net) + " " + String(r.c ?? "") + "." : "no operó.") + (st.balance === null ? "" : " Saldo: " + money(st.balance) + " " + (st.currency ?? "") + "."));
      if (Number(now.i)) out.push("Atención: " + some(Number(now.i), "operación", "operaciones") + " " + env.toUpperCase() + " sin confirmar. Revísalo en Operaciones.");
      if (Number(now.a)) out.push("Abiertas ahora en " + env.toUpperCase() + ": " + Number(now.a) + ".");
    }
    const s = db.get("SELECT count(*) n, coalesce(sum(tested),0) t, coalesce(sum(passed),0) p FROM lab_studies WHERE at>? AND at<=?", ...range)!;
    const gone = Number(db.get("SELECT count(*) n FROM lab_trials WHERE ended_at>? AND ended_at<=?", ...range)!.n);
    if (Number(s.n)) out.push("Estudio: midió " + some(Number(s.t), "regla", "reglas") + "; " + (Number(s.p) ? some(Number(s.p), "pasó", "pasaron") : "ninguna pasó") + " el examen." + (gone ? " Retiró " + gone + "." : ""));
    else if (gone) out.push("Robot: retiró " + some(gone, "regla", "reglas") + ".");
    const m = db.get("SELECT coalesce(sum(tested),0) t, coalesce(sum(passed),0) p FROM market_studies WHERE at>? AND at<=?", ...range)!;
    if (Number(m.t)) out.push("Otros mercados: midió " + Number(m.t) + " combinaciones; " + (Number(m.p) ? some(Number(m.p), "pasó", "pasaron") : "ninguna pasó") + " el examen.");
    const lost = pulse.gaps(from, to).reduce((a, g) => a + Math.min(g.to, to) - Math.max(g.from, from), 0);
    if (lost) out.push("Estuvo detenido " + lasted(lost) + ".");
    const a = lab.state().activity;
    out.push("Ahora: " + STATE[a.state] + ". " + a.text);
    if (lab.on()) {
      const v = lab.verdict();
      out.push(v.title + ". " + v.text);
    }
    return out.join("\n");
  }
  /** Último corte que ya pasó. */
  function due(now: number): { day: string; at: number } {
    const { at } = config();
    const today = localParts(now, ZONE).day;
    const cut = zoned(today, at, ZONE);
    if (cut <= now) return { day: today, at: cut };
    const before = localParts(cut - DAY, ZONE).day;
    return { day: before, at: zoned(before, at, ZONE) };
  }
  const title = (day: string) => "Resumen del " + Number(day.slice(8)) + "/" + Number(day.slice(5, 7));

  return {
    config,
    build,
    save(c: { on: boolean; at: string }) {
      save(c);
      save({ last: due(Date.now()).day }); // cambiar la hora no reenvía el de un corte que ya pasó
      db.audit("yo", c.on ? "Programó el resumen diario" : "Apagó el resumen diario", c.on ? "A las " + c.at : "");
    },
    sendNow: () => notices.add({ kind: "resumen", title: "Resumen de las últimas 24 horas", body: build(), link: "panel" }),
    tick(now = Date.now()) {
      const c = config();
      if (!c.on) return;
      const d = due(now);
      if (c.last === null) return save({ last: d.day }); // recién instalado: no hay un día que contar
      if (c.last >= d.day) return;
      save({ last: d.day });
      notices.add({ kind: "resumen", title: title(d.day), body: build(d.at), link: "panel", dedupe: "resumen-" + d.day });
    },
  };
}
export type Summary = ReturnType<typeof createSummary>;
