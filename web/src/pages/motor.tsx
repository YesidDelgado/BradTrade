import { Pause, Play, Square } from "lucide-react";
import { useState } from "react";
import { AUTONOMY, tfLabel, type Order, type Signal, type Strategy } from "../../../shared/types.ts";
import { post, put, useApi, useAppState } from "../api.ts";
import { ROBOT } from "../App.tsx";
import { ago, dt, envName, px, side } from "../format.ts";
import { go } from "../nav.ts";
import { Proposals } from "../orders.tsx";
import { ActionButton, Banner, Button, Card, CheckList, Dialog, errText, Page, Stat, Switch, Tag, useToast } from "../ui.tsx";

export function Motor() {
  const s = useAppState();
  const r = s.robot;
  const signals = useApi<Signal[]>("/api/senales", "senales").data ?? [];
  const orders = useApi<Order[]>("/api/ordenes", "ordenes").data ?? [];
  const strategies = useApi<Strategy[]>("/api/estrategias", "estrategias").data ?? [];
  const active = strategies.filter((x) => (s.env === "real" ? x.activeReal : x.activeDemo));
  const [id, setId] = useState<number | null>(null);
  const toast = useToast();
  const shown = signals.find((x) => x.id === id);
  const fail = (e: unknown) => toast(errText(e), "error");
  return (
    <Page
      title="Señales y modo"
      note="Trabaja en el servidor: sigue aunque cierres esta página y aunque la IA no responda. Evalúa cada estrategia una vez por vela cerrada."
      actions={
        r.status === "emergencia" ? null : (
          <>
            {r.status === "activo" ? (
              <ActionButton icon={<Pause />} action={() => post("/api/robot/pausar")}>
                Pausar
              </ActionButton>
            ) : (
              <ActionButton kind="primary" icon={<Play />} action={() => post("/api/robot/iniciar")}>
                {r.status === "pausado" ? "Reanudar" : "Iniciar robot"}
              </ActionButton>
            )}
            {r.status !== "detenido" && (
              <ActionButton icon={<Square />} action={() => post("/api/robot/detener")}>
                Detener
              </ActionButton>
            )}
          </>
        )
      }
    >
      <div className="stats">
        <Stat label={"Robot en " + envName(s.env)} value={ROBOT[r.status][0]} tone={ROBOT[r.status][1] === "mute" ? undefined : ROBOT[r.status][1]} note={r.since ? "Desde " + dt(r.since) : undefined} />
        <Stat label="Estrategias activas" value={active.length} note={active.map((x) => x.name).join(", ") || "Activa al menos una"} />
        <Stat label="Velas evaluadas" value={r.evaluated} note="Desde que abriste BradTrade" />
        <Stat label="Último ciclo" value={ago(r.lastCycleAt)} note={r.lastCycleMs === null ? undefined : r.lastCycleMs + " ms"} />
      </div>
      {r.message && <Banner tone="warn">{r.message}</Banner>}
      {!active.length && (
        <Banner action={<Button onClick={() => go("estrategias")}>Ir a Estrategias propias</Button>}>No hay estrategias activas en {envName(s.env)}. Pruébalas con datos históricos antes de activarlas.</Banner>
      )}
      <Card title="Autonomía" note="Ningún modo salta las reglas de riesgo.">
        <div className="modes" role="radiogroup" aria-label="Autonomía">
          {AUTONOMY.map(([k, t, about]) => (
            <button key={k} type="button" className="mode" role="radio" aria-checked={r.mode === k} onClick={() => void put("/api/robot/modo", { mode: k }).catch(fail)}>
              <strong>{t}</strong>
              <span className="hint">{about}</span>
            </button>
          ))}
        </div>
        {r.mode === "semiautonomo" && (!s.risk.strategies.length || !s.risk.instruments.length) && (
          <Banner tone="warn" action={<Button onClick={() => go("riesgo")}>Ir a Riesgo</Button>}>
            Este modo no opera hasta que elijas estrategias e instrumentos autorizados.
          </Banner>
        )}
        <Switch checked={s.settings.aiVeto} onChange={(aiVeto) => void put("/api/ajustes", { ...s.settings, aiVeto }).catch(fail)} label="Consultar a la IA también en tus estrategias" hint={s.ai.ready ? "Las señales del robot las revisa siempre. Solo puede descartar; si no responde en 7 s, decide la regla." : "Necesita un proveedor de IA conectado. Sin él, no cambia nada."} />
      </Card>
      <Card title="Por aprobar" className={s.counts.proposals ? "hot" : ""}>
        <Proposals orders={orders} />
      </Card>
      <Card title="Señales" note="Con sus condiciones y lo que se hizo con cada una.">
        {signals.length ? (
          <div className="scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Hora</th>
                  <th>Instrumento</th>
                  <th>Lado</th>
                  <th>Estrategia</th>
                  <th>Velas</th>
                  <th className="right">Precio</th>
                  <th>Qué pasó</th>
                </tr>
              </thead>
              <tbody>
                {signals.slice(0, 80).map((x) => (
                  <tr key={x.id}>
                    <td className="num">{dt(x.createdAt)}</td>
                    <td>
                      <button type="button" className="link" onClick={() => setId(x.id)}>
                        {x.symbol}
                      </button>
                    </td>
                    <td>
                      <Tag tone={x.direction === "alza" ? "up" : "down"}>{side(x.direction)}</Tag>
                    </td>
                    <td>
                      {x.strategyName} <span className="hint">v{x.strategyVersion}</span>
                    </td>
                    <td>{tfLabel(x.timeframe)}</td>
                    <td className="num right">{px(x.price)}</td>
                    <td>{x.outcome}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="hint">{r.status === "activo" ? "Aún no hay señales. Una estrategia puede pasar horas sin dar una." : "Inicia el robot para que evalúe las estrategias activas."}</p>
        )}
      </Card>
      {shown && (
        <Dialog title={"Señal de " + side(shown.direction).toLowerCase() + " en " + shown.symbol} onClose={() => setId(null)}>
          <div className="stack pad">
            <p>{shown.outcome}</p>
            <CheckList items={shown.checks} />
          </div>
        </Dialog>
      )}
    </Page>
  );
}
