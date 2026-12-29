/** Mercados en tendencia: hacia dónde va cada par, qué tan cerca está de una entrada y qué opina la IA. */
import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import { useState } from "react";
import { RULE, type AiRecord, type MarketRow, type MarketState, type Trend } from "../../../shared/market.ts";
import type { Signal } from "../../../shared/types.ts";
import { useApi } from "../api.ts";
import { ago, dt, hm, n, pct, px, signed, tone } from "../format.ts";
import { go } from "../nav.ts";
import { SideTag } from "../orders.tsx";
import { Banner, Button, Card, Dialog, Page, Segmented, Stat, Tag, Wait } from "../ui.tsx";

export const useMarkets = () => useApi<MarketState>("/api/mercados", "mercado", "ia", "senales");
const TREND: Record<Trend, [string, typeof Minus, string]> = { alcista: ["Sube", TrendingUp, "up"], bajista: ["Baja", TrendingDown, "down"], lateral: ["Sin tendencia", Minus, "mute"] };
const NEAR = 0.7;

export function TrendMark({ t, label }: { t: Trend; label?: string }) {
  const [text, Icon, c] = TREND[t];
  return (
    <span className={"trend c-" + c} title={(label ? label + ": " : "") + text}>
      <Icon aria-hidden />
      <span>{label ?? text}</span>
    </span>
  );
}
/** Últimas 8 horas del precio con su línea de tendencia. */
function Spark({ r, big = false }: { r: NonNullable<MarketRow["reading"]>; big?: boolean }) {
  const [w, h] = big ? [560, 200] : [120, 34];
  const edge = RULE.desviaciones * r.channel.dev;
  const all = [...r.line, ...(big ? [r.channel.from - edge, r.channel.to - edge, r.channel.from + edge, r.channel.to + edge] : [r.channel.from, r.channel.to])];
  const lo = Math.min(...all);
  const span = Math.max(...all) - lo || 1;
  const y = (v: number) => (h - 3 - ((v - lo) / span) * (h - 6)).toFixed(1);
  const line = (by: number) => <line x1={0} x2={w} y1={y(r.channel.from + by)} y2={y(r.channel.to + by)} />;
  return (
    <svg className={big ? "spark spark-big" : "spark"} viewBox={"0 0 " + w + " " + h} role="img" aria-label="Precio de las últimas 8 horas y su línea de tendencia">
      <g className="spark-line">{line(0)}</g>
      {big && (
        <g className="spark-edge">
          {line(edge)}
          {line(-edge)}
        </g>
      )}
      <polyline points={r.line.map((v, i) => ((i / (r.line.length - 1)) * w).toFixed(1) + "," + y(v)).join(" ")} />
    </svg>
  );
}
const waits = (r: MarketRow) => {
  const x = r.reading;
  if (!x) return "Leyendo precios";
  if (x.near === null) return "Sin tendencia clara";
  const what = x.direction === "alza" ? "comprar" : "vender";
  if (x.near >= 1) return "En zona de " + what;
  if (x.near >= NEAR) return "Cerca de " + what;
  return "Espera un retroceso para " + what;
};

export function MarketTable({ rows }: { rows: MarketRow[] }) {
  const [id, setId] = useState<string | null>(null);
  const seen = rows.find((r) => r.id === id);
  return (
    <>
      <div className="scroll">
        <table className="table">
          <thead>
            <tr>
              <th>Par</th>
              <th>Tendencia</th>
              <th className="hide-s">5 min · 15 min · 1 h</th>
              <th className="hide-s">Últimas 8 horas</th>
              <th>Qué espera el robot</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <button type="button" className="link" onClick={() => setId(r.id)}>
                    {r.symbol}
                  </button>
                  {!r.open && <p className="hint">Cerrado{r.changesAt && " · abre " + dt(r.changesAt)}</p>}
                </td>
                <td>{r.reading ? <TrendMark t={r.reading.trend} /> : "—"}</td>
                <td className="hide-s">
                  <div className="row">{r.reading?.frames.map((f) => <TrendMark key={f.minutes} t={f.trend} label={f.minutes === 60 ? "1 h" : String(f.minutes)} />)}</div>
                </td>
                <td className="hide-s">{r.reading && <Spark r={r.reading} />}</td>
                <td>
                  {r.open ? waits(r) : "Espera a que abra"}
                  {r.open && r.reading?.near != null && <progress className="near-bar" value={r.reading.near} max={1} aria-label={"Cercanía a una entrada: " + pct(r.reading.near, 0)} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {seen && <MarketDialog r={seen} onClose={() => setId(null)} />}
    </>
  );
}
function MarketDialog({ r, onClose }: { r: MarketRow; onClose(): void }) {
  const x = r.reading;
  return (
    <Dialog title={r.symbol} onClose={onClose}>
      <div className="stack pad">
        {x ? (
          <>
            <div className="row wrap">
              <TrendMark t={x.trend} />
              <span>{r.open ? waits(r) : "Mercado cerrado"}</span>
            </div>
            <Spark r={x} big />
            <p className="hint">Las líneas de los lados son el canal. Si hay tendencia y el precio se sale en contra, el robot entra a favor de la tendencia.</p>
            <div className="stats">
              <Stat label="Precio" value={px(x.price)} note={x.changePct === null ? undefined : signed(x.changePct) + " % en 24 h"} />
              <Stat label="Soporte" value={px(x.support)} />
              <Stat label="Resistencia" value={px(x.resistance)} />
              <Stat label="Fuerza (ADX)" value={n(x.adx, 0)} note={x.adx === null ? undefined : x.adx >= 25 ? "Tendencia fuerte" : "Tendencia débil"} />
              <Stat label="Pago" value={pct(r.payout, 0)} />
            </div>
            {!!x.patterns.length && (
              <div className="row wrap">
                {x.patterns.map((p, i) => (
                  <Tag key={i}>{p.name}</Tag>
                ))}
              </div>
            )}
            <p className="hint">Leído {ago(r.at)}.</p>
          </>
        ) : (
          <p className="hint">Aún no hay velas suficientes de este par.</p>
        )}
      </div>
    </Dialog>
  );
}

const score = (r: AiRecord) => (r.n ? r.wins + " de " + r.n + " ganaron" : "Aún sin resultados");
/** Qué ve la IA, qué decidió en cada señal y si acierta. */
export function AiCard({ m, limit = 4 }: { m: MarketState; limit?: number }) {
  const list = (useApi<Signal[]>("/api/senales", "senales").data ?? []).filter((s) => s.ai).slice(0, limit);
  if (!m.ai.ready)
    return (
      <Card title="Inteligencia artificial" action={<Button onClick={() => go("ia")}>Conectar IA</Button>}>
        <p className="hint">Sin IA conectada, el robot decide solo con la regla medida.</p>
      </Card>
    );
  return (
    <Card title="Inteligencia artificial" note="Revisa cada señal antes de operar. Puede descartarla; no cambia el monto.">
      {m.ai.text ? (
        <div>
          <p>{m.ai.text}</p>
          <p className="hint">Leído {ago(m.ai.at)}.</p>
        </div>
      ) : (
        <p className="hint">Lee los mercados cada hora mientras están abiertos y el robot está encendido.</p>
      )}
      {!!list.length && (
        <ul className="list">
          {list.map((s) => (
            <li key={s.id}>
              <div className="grow">
                <div className="row wrap">
                  <strong>{s.symbol}</strong>
                  <SideTag o={s} />
                  <Tag tone={s.ai === "entrar" ? "info" : "mute"}>{s.ai === "entrar" ? "Aprobó" : "Descartó"}</Tag>
                  <span className="hint">{hm(s.createdAt)}</span>
                </div>
                <p className="hint">{s.aiWhy}</p>
              </div>
              {s.shadow !== null && <span className={"num c-" + (tone(s.shadow) ?? "mute")} title="Cómo terminó por cada 1 arriesgado, se haya operado o no">{signed(s.shadow)}</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="hint">
        Lo que aprobó: {score(m.ai.enter)}. Lo que descartó: {score(m.ai.pass)}.{!m.ai.trusted && " Sus descartes habrían ganado: por ahora opina, pero no frena operaciones."}
      </p>
    </Card>
  );
}
export const openText = (m: MarketState) => (m.open ? m.open + (m.open === 1 ? " mercado abierto" : " mercados abiertos") : m.opensAt ? "Mercados cerrados. Abren " + dt(m.opensAt) : "Mercados cerrados");

export function Mercados() {
  const r = useMarkets();
  const [show, setShow] = useState<"tendencia" | "todos">("tendencia");
  const m = r.data;
  if (!m) return <Wait r={r} />;
  const rows = m.rows.filter((x) => show === "todos" || (x.reading && x.reading.trend !== "lateral"));
  return (
    <Page title="Mercados en tendencia" note="Los pares principales, con precios de IQ Option. Nunca OTC. El robot los revisa solo: aquí solo miras." actions={<Segmented label="Mostrar" value={show} onChange={setShow} options={[["tendencia", "En tendencia"], ["todos", "Todos"]]} />}>
      {!m.rows.length && <Banner tone="warn" action={<Button onClick={() => go("conector")}>Conectar</Button>}>Conecta IQ Option para ver sus mercados.</Banner>}
      {!!m.rows.length && (
        <div className="cols side">
          <Card title={openText(m)} note={show === "tendencia" ? "Primero los que están más cerca de una entrada." : undefined}>
            {rows.length ? <MarketTable rows={rows} /> : <p className="hint">Ningún par tiene una tendencia clara ahora.</p>}
          </Card>
          <AiCard m={m} limit={10} />
        </div>
      )}
    </Page>
  );
}
