import { useState } from "react";
import type { AuditEntry } from "../../../shared/types.ts";
import { useApi } from "../api.ts";
import { dt, envName } from "../format.ts";
import { Card, Page, Tag, Wait } from "../ui.tsx";

const ACTOR: Record<AuditEntry["actor"], string> = { yo: "Tú", robot: "Robot", ia: "IA", sistema: "Sistema" };
export function Auditoria() {
  const r = useApi<AuditEntry[]>("/api/auditoria", "estado", "ordenes", "auditoria");
  const [actor, setActor] = useState("");
  const [q, setQ] = useState("");
  const list = (r.data ?? []).filter((x) => (!actor || x.actor === actor) && (x.action + " " + x.detail).toLowerCase().includes(q.toLowerCase()));
  return (
    <Page title="Auditoría" note="Quién hizo qué y cuándo: cambios de cuenta, límites, versiones, órdenes y respuestas de la IA. No se puede editar desde BradTrade.">
      <Wait r={r} />
      <div className="row wrap">
        <input className="auto" type="search" placeholder="Buscar" aria-label="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="auto" aria-label="Quién" value={actor} onChange={(e) => setActor(e.target.value)}>
          <option value="">Todos</option>
          {Object.entries(ACTOR).map(([k, t]) => (
            <option key={k} value={k}>
              {t}
            </option>
          ))}
        </select>
      </div>
      <Card>
        <div className="scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Hora</th>
                <th>Quién</th>
                <th>Acción</th>
                <th>Detalle</th>
                <th>Cuenta</th>
              </tr>
            </thead>
            <tbody>
              {list.map((x) => (
                <tr key={x.id}>
                  <td className="num">{dt(x.at)}</td>
                  <td>{ACTOR[x.actor]}</td>
                  <td>{x.action}</td>
                  <td className="hint">{x.detail}</td>
                  <td>{x.env && <Tag tone={x.env === "real" ? "down" : "info"}>{envName(x.env)}</Tag>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {r.data && !list.length && <p className="hint">Sin registros.</p>}
      </Card>
    </Page>
  );
}
