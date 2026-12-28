import { useEffect, useState } from "react";
import type { Category, EconomicEvent, SessionInfo, Source } from "../../../shared/types.ts";
import { useApi } from "../api.ts";
import { day, dt, hm } from "../format.ts";
import { CATEGORY } from "../pickers.tsx";
import { Banner, Card, Page, Switch, Tag, Wait } from "../ui.tsx";
import { Fav } from "./escaner.tsx";

type Item = { id: string; name: string; category: Category; otc: boolean; open: boolean; nextOpen: number | null; nextClose: number | null; favorite: boolean; source: Source };
type Data = { sessions: SessionInfo[]; events: EconomicEvent[]; eventsFresh: boolean; instruments: Item[] };
/** Parte del día en Bogotá, de 0 a 1. */
const part = (iso: string | number) => {
  const [h, m] = hm(typeof iso === "number" ? new Date(iso).toISOString() : iso).split(":").map(Number);
  return (h * 60 + m) / 1440;
};
const box = (a: number, b: number) => ({ left: a * 100 + "%", width: (b - a) * 100 + "%" });

export function Calendario() {
  const r = useApi<Data>("/api/calendario", "mercado", "noticias");
  const [now, setNow] = useState(Date.now());
  const [onlyFav, setOnlyFav] = useState(false);
  const [low, setLow] = useState(false);
  useEffect(() => {
    const t = setInterval(() => (setNow(Date.now()), r.reload()), 60_000);
    return () => clearInterval(t);
  }, []);
  const d = r.data;
  const events = (d?.events ?? []).filter((e) => Date.parse(e.at) > now - 3_600_000 && (low || e.impact !== "bajo"));
  const list = (d?.instruments ?? []).filter((i) => !onlyFav || i.favorite).sort((a, b) => Number(b.favorite) - Number(a.favorite) || Number(b.open) - Number(a.open) || a.name.localeCompare(b.name));
  return (
    <Page title="Calendario de mercados" note="Todo en hora de Bogotá. Las sesiones son una guía general: si un instrumento está abierto o no, lo dice su fuente.">
      <Wait r={r} />
      {d && (
        <>
          <Card title="Sesiones">
            <div className="day">
              <span />
              <div className="hours" aria-hidden>
                {[0, 4, 8, 12, 16, 20, 24].map((h) => (
                  <span key={h} style={{ left: (h / 24) * 100 + "%" }}>
                    {h}
                  </span>
                ))}
              </div>
              {d.sessions.map((s) => {
                const a = part(s.opensAt);
                const b = part(s.closesAt);
                return (
                  <div key={s.id} style={{ display: "contents" }}>
                    <span>
                      {s.name}
                      <span className="hint" style={{ display: "block" }}>
                        {s.open ? "Cierra " + hm(s.closesAt) : "Abre " + day(s.opensAt) + " " + hm(s.opensAt)}
                      </span>
                      {s.note && <Tag tone="warn">{s.note}</Tag>}
                    </span>
                    <div className={"lane" + (s.open ? " open" : "")} role="img" aria-label={s.name + ": de " + hm(s.opensAt) + " a " + hm(s.closesAt)}>
                      {a < b ? <i style={box(a, b)} /> : [<i key="1" style={box(0, b)} />, <i key="2" style={box(a, 1)} />]}
                      <b style={{ left: part(now) * 100 + "%" }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
          <div className="cols two">
            <Card title="Eventos económicos" note="Los de alto impacto pueden frenar al robot, según Riesgo." action={<Switch checked={low} onChange={setLow} label="Ver los de bajo impacto" />}>
              {!d.eventsFresh && <Banner tone="warn">El calendario económico no está al día. Mientras tanto, la regla de noticias bloquea las órdenes.</Banner>}
              {events.length ? (
                <div className="scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Hora</th>
                        <th>Divisa</th>
                        <th>Evento</th>
                        <th>Impacto</th>
                        <th className="right">Esperado</th>
                        <th className="right">Anterior</th>
                      </tr>
                    </thead>
                    <tbody>
                      {events.map((e, i) => (
                        <tr key={i}>
                          <td className="num">{dt(e.at)}</td>
                          <td>{e.currency}</td>
                          <td>{e.title}</td>
                          <td>
                            <Tag tone={e.impact === "alto" ? "down" : e.impact === "medio" ? "warn" : "mute"}>{e.impact}</Tag>
                          </td>
                          <td className="num right">{e.forecast || "—"}</td>
                          <td className="num right">{e.previous || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="hint">Sin eventos próximos en el calendario de esta semana.</p>
              )}
            </Card>
            <Card title="Instrumentos" note="Marca favoritos para recibir avisos de apertura y cierre." action={<Switch checked={onlyFav} onChange={setOnlyFav} label="Solo favoritos" />}>
              <div className="scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th />
                      <th>Instrumento</th>
                      <th>Tipo</th>
                      <th>Estado</th>
                      <th>Próximo cambio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.slice(0, 150).map((i) => (
                      <tr key={i.id}>
                        <td>
                          <Fav id={i.id} on={i.favorite} name={i.name} />
                        </td>
                        <td className="nowrap">
                          {i.name} {i.otc && <Tag tone="info">OTC</Tag>}
                        </td>
                        <td>{CATEGORY[i.category]}</td>
                        <td>{i.open ? <Tag tone="up">Abierto</Tag> : <Tag>Cerrado</Tag>}</td>
                        <td className="num">{i.source === "publico" ? "Abierto siempre" : i.open ? (i.nextClose ? "Cierra " + dt(i.nextClose) : "—") : i.nextOpen ? "Abre " + dt(i.nextOpen) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </>
      )}
    </Page>
  );
}
