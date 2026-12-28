import { useState } from "react";
import type { AuditEntry, Order, Performance, ScanRow, SessionInfo, Strategy } from "../../../shared/types.ts";
import { tfLabel } from "../../../shared/types.ts";
import { useApi, useAppState } from "../api.ts";
import { Candles } from "../candles.tsx";
import { ago, envName, hm, n, pct, signed, tone } from "../format.ts";
import { go } from "../nav.ts";
import { OrdersTable, Proposals } from "../orders.tsx";
import { Button, Card, Empty, Meter, Page, Stat, Tag } from "../ui.tsx";
import { Dots } from "./escaner.tsx";

export function Panel() {
  const s = useAppState();
  const perf = useApi<Performance>("/api/rendimiento?env=" + s.env, "ordenes").data;
  const orders = useApi<Order[]>("/api/ordenes", "ordenes").data ?? [];
  const scan = useApi<ScanRow[]>("/api/mercado/escaner", "mercado").data ?? [];
  const strategies = useApi<Strategy[]>("/api/estrategias", "estrategias").data ?? [];
  const cal = useApi<{ sessions: SessionInfo[] }>("/api/calendario", "mercado").data;
  const audit = useApi<AuditEntry[]>("/api/auditoria", "estado", "ordenes", "auditoria").data ?? [];
  const best = scan.filter((r) => r.open && !r.error && r.direction).sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.met - a.met).slice(0, 7);
  const [picked, setPicked] = useState<string | null>(null);
  const shown = picked ?? best[0]?.id ?? null;
  const b = s.brokers[s.env];
  const open = orders.filter((o) => o.status === "abierta" || o.status === "incierta");
  const inPlay = open.reduce((a, o) => a + o.amount, 0);
  const active = strategies.filter((x) => (s.env === "real" ? x.activeReal : x.activeDemo));
  // La curva trae el acumulado: sus saltos son cada resultado.
  const steps = (perf?.equity ?? []).map((p, i, l) => p.v - (l[i - 1]?.v ?? 0));
  const won = steps.filter((v) => v > 0).reduce((x, y) => x + y, 0);
  const lost = steps.filter((v) => v < 0).reduce((x, y) => x + y, 0);
  const m = perf?.metrics;
  return (
    <Page title="Panel" note={"Todo lo de esta pantalla es de la cuenta " + envName(s.env) + "."}>
      <div className="stats">
        <Stat label="Saldo" value={n(b.balance)} note={b.balance === null ? "Conecta IQ Option" : (b.currency ?? "")} />
        <Stat label="Patrimonio" value={b.balance === null ? "—" : n(b.balance + inPlay)} note={"Saldo más " + n(inPlay) + " en juego"} />
        <Stat label="Ganancias" value={signed(won)} tone={won ? "up" : undefined} />
        <Stat label="Pérdidas" value={signed(lost)} tone={lost ? "down" : undefined} />
        <Stat label="Rentabilidad" value={m?.trades && m.returnPct ? signed(m.returnPct) + " %" : "—"} tone={tone(m?.returnPct)} />
        <Stat label="Acierto" value={pct(m?.winRate)} note={m?.trades ? m.trades + " cerradas" : "Sin operaciones cerradas"} />
        <Stat label="Mercados abiertos" value={s.data.open} note={"de " + s.data.instruments} />
      </div>
      {!!s.counts.proposals && (
        <Card title="Por aprobar" className="hot">
          <Proposals orders={orders} />
        </Card>
      )}
      <div className="cols side">
        <div className="stack">
          <Card
            title={shown ? (scan.find((r) => r.id === shown)?.name ?? "Gráfico") : "Gráfico"}
            note={"Velas de " + tfLabel(s.settings.scanTimeframe) + ", la temporalidad del escáner"}
            action={shown && <Button onClick={() => go("terminal?id=" + shown)}>Abrir en Terminal</Button>}
          >
            {shown ? <Candles id={shown} tf={s.settings.scanTimeframe} layers={["ema", "niveles", "operaciones", "volumen"]} orders={orders} height={360} /> : <Empty title="Sin datos de mercado">{s.data.message ?? "El escáner está haciendo su primera lectura."}</Empty>}
          </Card>
          <Card title="Operaciones abiertas" action={<Button onClick={() => go("historial")}>Ver historial</Button>}>
            <OrdersTable orders={open} empty="No hay operaciones abiertas." />
          </Card>
        </div>
        <div className="stack">
          <Card title="Mejores lecturas" note="Por condiciones técnicas cumplidas. No es probabilidad de ganar.">
            {best.length ? (
              <ul className="list">
                {best.map((r) => (
                  <li key={r.id}>
                    <button type="button" className="link grow" onClick={() => setPicked(r.id)}>
                      {r.name}
                    </button>
                    <Dots r={r} />
                    <Tag tone={r.direction === "alza" ? "up" : "down"}>{r.direction === "alza" ? "Compra" : "Venta"}</Tag>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">{s.data.message ?? "Aún no hay lecturas."}</p>
            )}
          </Card>
          <Card title="Límites de hoy" action={<Button onClick={() => go("riesgo")}>Ajustar</Button>}>
            <Meter label="Pérdida diaria" used={-s.usage.pnl} max={s.risk.maxDailyLoss} text={n(Math.max(0, -s.usage.pnl)) + " de " + n(s.risk.maxDailyLoss)} />
            <Meter label="Operaciones" used={s.usage.trades} max={s.risk.maxTradesPerDay} text={s.usage.trades + " de " + s.risk.maxTradesPerDay} />
            <Meter label="Exposición" used={s.usage.exposure} max={s.risk.maxExposure} text={n(s.usage.exposure) + " de " + n(s.risk.maxExposure)} />
            <Meter label="Pérdidas seguidas" used={s.usage.streak} max={s.risk.maxLossStreak} text={s.usage.streak + " de " + s.risk.maxLossStreak} />
          </Card>
          <Card title="Sistema">
            <dl className="kv">
              <dt>IQ Option</dt>
              <dd>{b.state === "conectado" ? "Conectado" : (b.message ?? "Sin conectar")}</dd>
              <dt>Datos de mercado</dt>
              <dd>{s.data.source === "iqoption" ? "IQ Option" : s.data.source === "publico" ? "Públicos (Binance)" : "Ninguno"}</dd>
              <dt>Última lectura</dt>
              <dd>{ago(s.data.lastScanAt)}</dd>
              <dt>IA</dt>
              <dd>{s.ai.active ?? "Sin conectar"}</dd>
              <dt>Estrategias activas</dt>
              <dd>{active.length ? active.map((x) => x.name).join(", ") : "Ninguna"}</dd>
              {cal?.sessions.map((x) => (
                <div key={x.id} style={{ display: "contents" }}>
                  <dt>{x.name}</dt>
                  <dd className={x.open ? "c-up" : ""}>{x.open ? "Abierta hasta " + hm(x.closesAt) : "Abre " + hm(x.opensAt)}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card title="Actividad reciente" action={<Button onClick={() => go("auditoria")}>Ver todo</Button>}>
            <ul className="list">
              {audit.slice(0, 7).map((a) => (
                <li key={a.id}>
                  <span className="grow">{a.action}</span>
                  <span className="hint nowrap">{ago(a.at)}</span>
                </li>
              ))}
              {!audit.length && <li className="hint">Sin actividad todavía.</li>}
            </ul>
          </Card>
        </div>
      </div>
    </Page>
  );
}
