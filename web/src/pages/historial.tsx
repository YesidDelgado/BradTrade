import { Download } from "lucide-react";
import { useState } from "react";
import type { Env, Order, OrderStatus } from "../../../shared/types.ts";
import { useApi, useAppState } from "../api.ts";
import { envName, STATUS } from "../format.ts";
import { OrdersTable } from "../orders.tsx";
import { Banner, Card, Page, Segmented, Wait } from "../ui.tsx";

export function Historial() {
  const s = useAppState();
  const [env, setEnv] = useState<Env>(s.env);
  const [status, setStatus] = useState<OrderStatus | "">("");
  const [q, setQ] = useState("");
  const r = useApi<Order[]>("/api/ordenes?env=" + env, "ordenes");
  const list = (r.data ?? []).filter((o) => (!status || o.status === status) && (o.symbol + " " + (o.strategyName ?? "")).toLowerCase().includes(q.toLowerCase()));
  const unsure = (r.data ?? []).filter((o) => o.status === "incierta").length;
  return (
    <Page title="Operaciones" note="Todas las órdenes, también las que riesgo rechazó, con el motivo. Una operación figura abierta o cerrada solo si IQ Option lo confirmó." actions={
        <>
          <a className="btn btn-plain" href={"/api/ordenes/exportar?env=" + env} download>
            <Download />
            <span>Exportar a Excel</span>
          </a>
          <Segmented label="Cuenta" value={env} onChange={setEnv} options={[["demo", "DEMO"], ["real", "REAL"]]} />
        </>
      }
    >
      <Wait r={r} />
      {!!unsure && (
        <Banner tone="warn">
          {unsure === 1 ? "Hay una operación" : "Hay " + unsure + " operaciones"} sin confirmar en {envName(env)}. Hasta aclararlo no se envían más. Ábrela para buscarla en IQ Option.
        </Banner>
      )}
      <div className="row wrap">
        <input className="auto" type="search" placeholder="Instrumento o estrategia" aria-label="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="auto" aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value as OrderStatus | "")}>
          <option value="">Todos los estados</option>
          {(Object.keys(STATUS) as OrderStatus[]).map((k) => (
            <option key={k} value={k}>
              {STATUS[k][0]}
            </option>
          ))}
        </select>
      </div>
      <Card>
        <OrdersTable orders={list} empty={r.data?.length ? "Ninguna coincide con el filtro." : "Aún no hay operaciones en " + envName(env) + "."} />
      </Card>
    </Page>
  );
}
