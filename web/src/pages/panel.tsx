import { Check, LogIn } from "lucide-react";
import type { ReactNode } from "react";
import type { AuditEntry, LabState, Order, Performance } from "../../../shared/types.ts";
import { useApi, useAppState } from "../api.ts";
import { ago, dt, envName, n, pct, signed, tone } from "../format.ts";
import { go } from "../nav.ts";
import { OrdersTable, Proposals } from "../orders.tsx";
import { Button, Card, Meter, Page, Stat } from "../ui.tsx";
import { Resume, StartLab, Trials, until, useLab } from "./laboratorio.tsx";

export function Panel() {
  const s = useAppState();
  const lab = useLab().data;
  const perf = useApi<Performance>("/api/rendimiento?env=" + s.env, "ordenes").data;
  const list = useApi<Order[]>("/api/ordenes", "ordenes").data;
  const orders = list ?? [];
  const audit = useApi<AuditEntry[]>("/api/auditoria", "estado", "ordenes", "auditoria").data;
  const b = s.brokers[s.env];
  const open = orders.filter((o) => o.status === "abierta" || o.status === "incierta");
  const recent = orders.filter((o) => o.status === "cerrada").slice(0, 6);
  const m = perf?.metrics;
  const active = lab?.trials.filter((t) => t.status !== "retirada") ?? [];
  return (
    <Page title="Inicio" note={"Cuenta " + envName(s.env) + (s.env === "demo" ? ": dinero de práctica." : ": tu dinero.")}>
      <Now lab={lab} active={active.length} />
      <div className="stats">
        <Stat label={"Saldo " + envName(s.env)} value={b.balance === null ? "—" : n(b.balance) + " " + (b.currency ?? "")} note={b.balance === null ? "Conecta IQ Option" : "Leído " + ago(b.balanceAt)} />
        <Stat label="Hoy" value={signed(s.usage.pnl)} tone={tone(s.usage.pnl)} note={s.usage.trades === 1 ? "1 operación" : s.usage.trades + " operaciones"} />
        <Stat label="En juego" value={n(s.usage.exposure)} note={open.length === 1 ? "1 abierta" : open.length + " abiertas"} />
        <Stat label="Total" value={signed(m?.net ?? 0)} tone={tone(m?.net)} note={m?.trades ? (m.trades === 1 ? "1 cerrada" : m.trades + " cerradas") : "Sin operaciones cerradas"} />
        <Stat label="Acierto" value={pct(m?.winRate)} note={m?.breakeven ? "Necesita " + pct(m.breakeven) + " para no perder" : undefined} />
      </div>
      {!!s.counts.proposals && (
        <Card title="Por aprobar" className="hot">
          <Proposals orders={orders} />
        </Card>
      )}
      <div className="cols side">
        <div className="stack">
          {s.env === "demo" && !!active.length && (
            <Card title="Lo que se está probando" action={<Button onClick={() => go("laboratorio")}>Ver laboratorio</Button>}>
              <Trials list={active} needed={lab!.needed} />
            </Card>
          )}
          <Card title="Operaciones abiertas">
            <OrdersTable orders={open} empty={list ? "No hay operaciones abiertas." : "Leyendo…"} />
          </Card>
          <Card title="Últimos resultados" action={<Button onClick={() => go("historial")}>Ver todas</Button>}>
            <OrdersTable orders={recent} empty={list ? "Aún no hay operaciones cerradas." : "Leyendo…"} />
          </Card>
        </div>
        <div className="stack">
          <Card title="Límites de hoy" action={<Button onClick={() => go("riesgo")}>Cambiar</Button>}>
            <Meter label="Pérdida" used={-s.usage.pnl} max={s.risk.maxDailyLoss} text={n(Math.max(0, -s.usage.pnl)) + " de " + n(s.risk.maxDailyLoss)} />
            <Meter label="Operaciones" used={s.usage.trades} max={s.risk.maxTradesPerDay} text={s.usage.trades + " de " + s.risk.maxTradesPerDay} />
            <Meter label="Pérdidas seguidas" used={s.usage.streak} max={s.risk.maxLossStreak} text={s.usage.streak + " de " + s.risk.maxLossStreak} />
          </Card>
          <Card title="Actividad reciente" action={<Button onClick={() => go("auditoria")}>Ver todo</Button>}>
            <ul className="list">
              {audit?.slice(0, 8).map((a) => (
                <li key={a.id}>
                  <span className="grow">{a.action}</span>
                  <span className="hint nowrap">{ago(a.at)}</span>
                </li>
              ))}
              {!audit?.length && <li className="hint">{audit ? "Sin actividad todavía." : "Leyendo…"}</li>}
            </ul>
          </Card>
        </div>
      </div>
    </Page>
  );
}

/** Qué pasa ahora y el único paso que sigue. */
function Now({ lab, active }: { lab: LabState | undefined; active: number }) {
  const s = useAppState();
  const b = s.brokers[s.env];
  const connected = b.state === "conectado";
  const busy = b.state === "conectando" || b.state === "reconectando";
  const steps: [string, boolean][] = [["Conectar IQ Option", connected], ["Encender el laboratorio", Boolean(lab?.on)], ["Regla a prueba en DEMO", active > 0], ["Resultado con evidencia", Boolean(lab?.trials.some((t) => t.status === "con-evidencia"))]];
  const [title, text, action] = ((): [string, string, ReactNode] => {
    if (s.robot.status === "emergencia") return ["Todo está detenido", "Usaste Parar todo. No se envía ninguna orden hasta que lo rearmes.", <Resume key="a" />];
    if (busy) return ["Conectando con IQ Option", b.message ?? "Tarda unos segundos.", null];
    if (!connected) return [b.state === "vencida" ? "Tu sesión de IQ Option venció" : "Conecta tu cuenta de IQ Option", "Se abre una ventana para que inicies sesión. BradTrade no ve tu contraseña.", <Button key="a" kind="primary" icon={<LogIn />} onClick={() => go("conector?cuenta=" + s.env)}>Conectar</Button>];
    if (s.env === "real") return [s.robot.status === "activo" ? "El robot trabaja en REAL" : "Estás en la cuenta REAL", "El laboratorio y las pruebas automáticas solo funcionan en DEMO.", <Button key="a" onClick={() => go("cuentas")}>Ver cuentas</Button>];
    if (!lab) return ["Un momento", "Leyendo el laboratorio.", null];
    if (!lab.on)
      return s.robot.status === "activo"
        ? ["El robot opera con tus estrategias", "Con el laboratorio, BradTrade busca y mide las reglas por ti. Al encenderlo se apagan las tuyas en DEMO.", <StartLab key="a" />]
        : ["Listo para empezar", "El laboratorio estudia los precios, prueba en DEMO lo que mejor midió y retira lo que pierde. Tú solo miras.", <StartLab key="a" />];
    if (s.robot.status !== "activo") return ["El robot está en pausa", "El laboratorio sigue estudiando, pero no se abren operaciones.", <Resume key="a" />];
    const see = <Button key="a" onClick={() => go("laboratorio")}>Ver laboratorio</Button>;
    if (lab.working) return ["Estudiando el mercado", lab.working.text + (lab.working.total ? ": " + lab.working.done + " de " + lab.working.total : "") + "." + (active ? " Mientras tanto sigue operando en DEMO." : ""), see];
    if (lab.activity.state === "detenido") return ["Hoy ya no opera", lab.activity.text, see];
    if (active && lab.activity.state === "esperando") return ["Esperando a que abran los mercados", lab.activity.text + until(lab.activity), see];
    if (active) return ["Probando en DEMO", (active === 1 ? "Una regla opera" : active + " reglas operan") + " con montos pequeños. Pueden pasar horas sin señal: solo entra cuando se cumple la regla.", see];
    return ["Buscando una regla que valga la pena", "Ninguna ha pasado el examen, así que no opera. " + (lab.nextStudyAt ? "Vuelve a estudiar el " + dt(lab.nextStudyAt) + "." : ""), see];
  })();
  return (
    <section className="card now">
      <div className="now-main">
        <div className="grow">
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
        {action}
      </div>
      {s.env === "demo" && (
        <ol className="steps">
          {steps.map(([label, done], i) => (
            <li key={label} className={done ? "done" : steps.findIndex(([, d]) => !d) === i ? "next" : ""}>
              <i>{done ? <Check aria-label="Hecho" /> : i + 1}</i>
              {label}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
