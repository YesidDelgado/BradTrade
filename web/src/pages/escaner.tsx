import { RefreshCw, Star } from "lucide-react";
import { useMemo, useState } from "react";
import { TIMEFRAMES, tfLabel, type Category, type ScanRow, type Timeframe } from "../../../shared/types.ts";
import { post, put, useApi, useAppState } from "../api.ts";
import { ago, n, pct, px, side, signed, tone } from "../format.ts";
import { go, keep, remember } from "../nav.ts";
import { CATEGORY } from "../pickers.tsx";
import { ActionButton, Button, CheckList, Dialog, Empty, Page, Switch, Tag, useToast, errText, Wait } from "../ui.tsx";

export const Dots = ({ r }: { r: ScanRow }) => (
  <span className={"dots " + (r.direction === "alza" ? "up" : "down")} role="img" aria-label={r.met + " de " + r.checks.length + " condiciones"} title={r.met + " de " + r.checks.length + " condiciones"}>
    {r.checks.map((c, i) => (
      <i key={c.label} className={i < r.met ? "on" : ""} />
    ))}
  </span>
);
export function Fav({ id, on, name }: { id: string; on: boolean; name: string }) {
  const toast = useToast();
  return (
    <button type="button" className="star" aria-pressed={on} aria-label={"Favorito: " + name} onClick={() => void post("/api/mercado/favorito", { id, on: !on }).catch((e: unknown) => toast(errText(e), "error"))}>
      <Star />
    </button>
  );
}

const desc = (f: (r: ScanRow) => number | null) => (a: ScanRow, b: ScanRow) => (f(b) ?? -1) - (f(a) ?? -1);
const SORT: Record<string, [string, (a: ScanRow, b: ScanRow) => number]> = {
  calidad: ["Calidad de señal", desc((r) => (r.direction ? r.met : -1))],
  tendencia: ["Mejor tendencia", desc((r) => (r.trend === "lateral" ? 0 : r.adx))],
  volatilidad: ["Mayor volatilidad", desc((r) => r.atrPct)],
  momentum: ["Mayor impulso", desc((r) => (r.momentum === null ? null : Math.abs(r.momentum)))],
  disponible: ["Disponibilidad", desc((r) => Number(r.open))],
  favoritos: ["Favoritos primero", desc((r) => Number(r.favorite))],
};

export function Escaner() {
  const s = useAppState();
  const r = useApi<ScanRow[]>("/api/mercado/escaner", "mercado");
  const [sort, setSort] = useState(() => remember("orden", "calidad"));
  const [cat, setCat] = useState<Category | "">("");
  const [q, setQ] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [id, setId] = useState<string | null>(null);
  const toast = useToast();
  const rows = useMemo(() => (r.data ?? []).filter((x) => (!cat || x.category === cat) && (!onlyOpen || x.open) && (x.name + x.symbol).toLowerCase().includes(q.toLowerCase())).sort((a, b) => (SORT[sort] ?? SORT.calidad)[1](a, b) || a.symbol.localeCompare(b.symbol)), [r.data, cat, onlyOpen, q, sort]);
  const detail = r.data?.find((x) => x.id === id);
  const cats = [...new Set((r.data ?? []).map((x) => x.category))];
  return (
    <Page
      title="Escáner de mercados"
      note={"Lee " + s.data.open + " instrumentos abiertos cada " + s.settings.scanSeconds + " s, " + (s.data.source === "iqoption" ? "según IQ Option" : "con datos públicos de Binance") + ". Última lectura " + ago(s.data.lastScanAt) + "."}
      actions={
        <ActionButton icon={<RefreshCw />} action={() => post("/api/mercado/escanear")}>
          Leer ahora
        </ActionButton>
      }
    >
      <div className="row wrap">
        <input className="auto" type="search" placeholder="Buscar instrumento" aria-label="Buscar instrumento" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="auto" aria-label="Categoría" value={cat} onChange={(e) => setCat(e.target.value as Category | "")}>
          <option value="">Todas las categorías</option>
          {cats.map((c) => (
            <option key={c} value={c}>
              {CATEGORY[c]}
            </option>
          ))}
        </select>
        <select className="auto" aria-label="Ordenar" value={sort} onChange={(e) => (setSort(e.target.value), keep("orden", e.target.value))}>
          {Object.entries(SORT).map(([k, [t]]) => (
            <option key={k} value={k}>
              {t}
            </option>
          ))}
        </select>
        <select className="auto" aria-label="Temporalidad" value={s.settings.scanTimeframe} onChange={(e) => void put("/api/ajustes", { ...s.settings, scanTimeframe: Number(e.target.value) as Timeframe }).then(() => post("/api/mercado/escanear")).catch((x: unknown) => toast(errText(x), "error"))}>
          {TIMEFRAMES.map(([v, t]) => (
            <option key={v} value={v}>
              Velas de {t}
            </option>
          ))}
        </select>
        <Switch checked={onlyOpen} onChange={setOnlyOpen} label="Solo abiertos" />
      </div>
      <Wait r={r} />
      {r.data && !rows.length && <Empty title="Sin instrumentos">{s.data.message ?? "Ninguno coincide con el filtro."}</Empty>}
      {!!rows.length && (
        <div className="card">
          <div className="scroll">
            <table className="table">
              <thead>
                <tr>
                  <th />
                  <th>Instrumento</th>
                  <th className="right">Precio</th>
                  <th className="right">Variación</th>
                  <th>Tendencia</th>
                  <th className="right" title="Fuerza de la tendencia">
                    ADX
                  </th>
                  <th className="right">RSI</th>
                  <th className="right" title="ATR como parte del precio">
                    Volatilidad
                  </th>
                  <th className="right">Pago</th>
                  <th>Condiciones</th>
                  <th>Lectura</th>
                  <th>Estado</th>
                  <th className="right">Leído</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <Fav id={x.id} on={x.favorite} name={x.name} />
                    </td>
                    <td className="nowrap">
                      <button type="button" className="link" onClick={() => setId(x.id)}>
                        {x.name}
                      </button>{" "}
                      {x.otc && <Tag tone="info">OTC</Tag>}
                    </td>
                    <td className="num right">{px(x.price)}</td>
                    <td className={"num right c-" + (tone(x.changePct) ?? "mute")} title={x.changeHours ? "En " + n(x.changeHours, 0) + " h" : ""}>
                      {x.changePct === null ? "—" : signed(x.changePct) + " %"}
                    </td>
                    <td>{x.trend ? <Tag tone={x.trend === "alcista" ? "up" : x.trend === "bajista" ? "down" : "mute"}>{x.trend}</Tag> : "—"}</td>
                    <td className="num right">{n(x.adx, 0)}</td>
                    <td className="num right">{n(x.rsi, 0)}</td>
                    <td className="num right">{x.atrPct === null ? "—" : n(x.atrPct, 3) + " %"}</td>
                    <td className="num right">{pct(x.payout, 0)}</td>
                    <td>{x.direction ? <Dots r={x} /> : "—"}</td>
                    <td>{x.error ? <span className="hint">{x.error}</span> : x.direction ? <Tag tone={x.direction === "alza" ? "up" : "down"}>{side(x.direction)}</Tag> : <span className="hint">Sin dirección</span>}</td>
                    <td>{x.open ? "Abierto" : <span className="c-mute">Cerrado</span>}</td>
                    <td className="hint right nowrap">{x.at ? ago(x.at) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {detail && (
        <Dialog title={detail.name} wide onClose={() => setId(null)}>
          <div className="stack pad">
            <p>
              {detail.direction ? "Lectura de " + side(detail.direction).toLowerCase() + " con " + detail.met + " de " + detail.checks.length + " condiciones en velas de " + tfLabel(detail.timeframe) + "." : "Sin una dirección dominante."} <span className="hint">Es una lectura técnica, no una probabilidad de ganar.</span>
            </p>
            <div className="cols two">
              <CheckList items={detail.checks} />
              <div className="stack">
                <h3>Patrones</h3>
                {detail.patterns.length ? (
                  <ul className="list">
                    {detail.patterns.map((p) => (
                      <li key={p.name + p.t}>
                        <Tag tone={p.dir === "alza" ? "up" : p.dir === "baja" ? "down" : "mute"}>{p.name}</Tag>
                        <span className="hint">{p.note}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="hint">Ninguno en las últimas velas.</p>
                )}
              </div>
            </div>
            <div className="row end">
              <Button kind="primary" onClick={() => go("terminal?id=" + detail.id)}>
                Abrir en Terminal
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </Page>
  );
}
