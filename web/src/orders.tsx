/** Operaciones: tabla, detalle con sus reglas y propuestas por aprobar. */
import { Check, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { MODE_LABEL, type Order } from "../../shared/types.ts";
import { post } from "./api.ts";
import { dt, envName, hms, n, pct, px, side, signed, STATUS, tone } from "./format.ts";
import { ActionButton, Banner, CheckList, Dialog, Empty, Field, Num, Segmented, Tag } from "./ui.tsx";

const RESULT = { ganada: "Ganada", perdida: "Perdida", empate: "Empate" } as const;
export const SideTag = ({ o }: { o: Pick<Order, "direction"> }) => <Tag tone={o.direction === "alza" ? "up" : "down"}>{side(o.direction)}</Tag>;
export const ORIGIN: Record<Order["origin"], string> = { robot: "Robot", persona: "Tú", ia: "Propuesta de la IA" };

export function OrdersTable({ orders, empty = "Aún no hay operaciones." }: { orders: Order[]; empty?: string }) {
  const [id, setId] = useState<number | null>(null);
  const open = orders.find((o) => o.id === id);
  if (!orders.length) return <p className="hint">{empty}</p>;
  return (
    <>
      <div className="scroll">
        <table className="table">
          <thead>
            <tr>
              <th>Hora</th>
              <th>Instrumento</th>
              <th>Lado</th>
              <th className="right">Monto</th>
              <th className="right">Pago</th>
              <th>Origen</th>
              <th>Estado</th>
              <th className="right">Resultado</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td className="num">{dt(o.createdAt)}</td>
                <td>
                  <button type="button" className="link" onClick={() => setId(o.id)}>
                    {o.symbol}
                  </button>
                </td>
                <td>
                  <SideTag o={o} />
                </td>
                <td className="num right">{n(o.amount) + " " + o.currency}</td>
                <td className="num right">{pct(o.payout, 0)}</td>
                <td>{o.strategyName ?? ORIGIN[o.origin]}</td>
                <td>
                  <Tag tone={STATUS[o.status][1]}>{STATUS[o.status][0]}</Tag>
                </td>
                <td className={"num right c-" + (tone(o.pnl) ?? "mute")}>{o.pnl === null ? "—" : signed(o.pnl)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && <OrderDialog o={open} onClose={() => setId(null)} />}
    </>
  );
}

function OrderDialog({ o, onClose }: { o: Order; onClose(): void }) {
  const rows: [string, string][] = [
    ["Entorno", envName(o.env)],
    ["Modalidad", MODE_LABEL[o.mode] + ", " + o.durationSec / 60 + " min"],
    ["Monto", n(o.amount) + " " + o.currency],
    ["Pago ofrecido", pct(o.payout, 0)],
    ["Número en IQ Option", o.brokerId ?? "Sin número"],
    ["Registrada", dt(o.createdAt)],
    ["Enviada", o.sentAt ? hms(o.sentAt) : "No se envió"],
    ["Confirmada", o.openedAt ? hms(o.openedAt) : "—"],
    ["Vence", o.expiryAt ? hms(o.expiryAt) : "—"],
    ["Precio de entrada", px(o.openPrice)],
    ["Precio de cierre", px(o.closePrice)],
    ["Resultado", o.result ? RESULT[o.result] + " " + signed(o.pnl) : "—"],
  ];
  const stuck = o.status === "incierta" || (o.status === "abierta" && o.expiryAt !== null && Date.parse(o.expiryAt) + 30 * 60_000 < Date.now());
  return (
    <Dialog title={side(o.direction) + " de " + o.symbol} wide onClose={onClose}>
      <div className="stack pad">
        {o.message && <Banner tone={o.status === "incierta" ? "warn" : o.status === "fallida" ? "bad" : "info"}>{o.message}</Banner>}
        <div className="cols two">
          <dl className="kv">
            {rows.map(([k, v]) => (
              <div key={k} style={{ display: "contents" }}>
                <dt>{k}</dt>
                <dd className="num">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="stack">
            <h3>Motivo</h3>
            <p>{o.reason}</p>
          </div>
        </div>
        {(o.status === "incierta" || o.status === "abierta") && (
          <div className="row">
            <ActionButton icon={<Search />} action={() => post("/api/ordenes/" + o.id + "/verificar")}>
              Buscar en IQ Option
            </ActionButton>
            <span className="hint">Solo lee tu historial. Nunca repite la orden.</span>
          </div>
        )}
        {stuck && <Settle o={o} />}
        <h3>Reglas de riesgo al decidir</h3>
        <CheckList items={o.risk} />
      </div>
    </Dialog>
  );
}

function Settle({ o }: { o: Order }) {
  const [executed, setExecuted] = useState<"si" | "no">("no");
  const [pnl, setPnl] = useState(0);
  return (
    <div className="card">
      <h3>Resolver a mano</h3>
      <p className="hint">Revisa primero el historial en IQ Option. Lo que escribas cuenta para tus límites de hoy.</p>
      <div className="row wrap">
        <Segmented label="Se ejecutó" value={executed} onChange={setExecuted} options={[["no", "No se ejecutó"], ["si", "Sí se ejecutó"]]} />
        {executed === "si" && (
          <Field label="Ganancia o pérdida">
            <Num value={pnl} onChange={setPnl} />
          </Field>
        )}
        <ActionButton action={() => post("/api/ordenes/" + o.id + "/resolver", { executed: executed === "si", pnl })}>Guardar</ActionButton>
      </div>
    </div>
  );
}

/** Propuestas vigentes, con el tiempo que les queda. */
export function Proposals({ orders }: { orders: Order[] }) {
  const [now, setNow] = useState(Date.now());
  const list = orders.filter((o) => o.status === "propuesta");
  useEffect(() => {
    if (!list.length) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [list.length]);
  if (!list.length) return <Empty title="Nada por aprobar">En modo Asistido, cada señal que pase las reglas de riesgo espera aquí tu decisión.</Empty>;
  return (
    <ul className="list">
      {list.map((o) => {
        const left = Math.max(0, Math.round((Date.parse(o.expiresAt!) - now) / 1000));
        return (
          <li key={o.id}>
            <SideTag o={o} />
            <div className="grow">
              <strong>{o.symbol}</strong>{" "}
              <span className="num">
                {n(o.amount)} {o.currency}, {o.durationSec / 60} min, paga {pct(o.payout, 0)}
              </span>
              <p className="hint">{o.reason}</p>
            </div>
            <span className={"num " + (left < 10 ? "c-warn" : "c-mute")}>{left} s</span>
            <ActionButton icon={<X />} action={() => post("/api/ordenes/" + o.id + "/rechazar")}>
              Descartar
            </ActionButton>
            <ActionButton kind="primary" icon={<Check />} disabled={!left} action={() => post("/api/ordenes/" + o.id + "/aprobar")}>
              Aprobar en {envName(o.env)}
            </ActionButton>
          </li>
        );
      })}
    </ul>
  );
}
