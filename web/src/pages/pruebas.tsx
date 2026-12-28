import { FlaskConical, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { STRATEGIES } from "../../../shared/strategies.ts";
import { tfLabel, type BacktestInput, type BacktestResult, type Metrics, type OptimizeRow, type Strategy } from "../../../shared/types.ts";
import { post, put, useApi } from "../api.ts";
import { Equity } from "../charts.tsx";
import { dt, n, pct, side, signed, tone } from "../format.ts";
import { go, keep, remember, useRoute } from "../nav.ts";
import { InstrumentSelect, useInstruments } from "../pickers.tsx";
import { ActionButton, Banner, Card, Empty, Field, Num, Page, Segmented, Tag, useToast } from "../ui.tsx";

const FIRST: BacktestInput = { strategyId: 0, instrumentId: "", candles: 3000, model: "opcion", payout: 0.85, amount: 10, capital: 1000, slippageBps: 1, commissionBps: 0, stopAtr: 1.5, takeAtr: 2 };
const ROWS: [string, (m: Metrics) => string][] = [
  ["Operaciones", (m) => String(m.trades)],
  ["Acierto", (m) => pct(m.winRate)],
  ["Margen de error (95 %)", (m) => (m.winLow === null ? "—" : pct(m.winLow) + " a " + pct(m.winHigh))],
  ["Equilibrio", (m) => pct(m.breakeven)],
  ["Neto", (m) => signed(m.net)],
  ["Rentabilidad", (m) => signed(m.returnPct) + " %"],
  ["Expectativa por operación", (m) => signed(m.expectancy)],
  ["Factor de ganancia", (m) => n(m.profitFactor)],
  ["Caída máxima", (m) => n(m.maxDrawdown) + " (" + n(m.maxDrawdownPct, 1) + " %)"],
  ["Pérdidas seguidas", (m) => String(m.maxLossStreak)],
];

export function Pruebas() {
  const { query } = useRoute();
  const strategies = useApi<Strategy[]>("/api/estrategias", "estrategias").data ?? [];
  const instruments = useInstruments().data ?? [];
  const history = useApi<BacktestResult[]>("/api/pruebas");
  const id = Number(query.get("id")) || null;
  const saved = useApi<BacktestResult>(id ? "/api/pruebas/" + id : null);
  const [b, setB] = useState<BacktestInput>(() => ({ ...FIRST, ...remember<Partial<BacktestInput>>("prueba", {}), ...(Number(query.get("estrategia")) ? { strategyId: Number(query.get("estrategia")) } : {}) }));
  const [rows, setRows] = useState<{ list: OptimizeRow[]; s: Strategy } | null>(null);
  const toast = useToast();
  useEffect(() => keep("prueba", b), [b]);
  const s = strategies.find((x) => x.id === b.strategyId) ?? strategies[0];
  const inst = instruments.find((x) => x.id === b.instrumentId) ?? instruments.find((x) => x.open);
  const up = (p: Partial<BacktestInput>) => setB((x) => ({ ...x, ...p }));
  const input = { ...b, strategyId: s?.id ?? 0, instrumentId: inst?.id ?? "" };
  const r = id && saved.data?.id === id ? saved.data : null;
  return (
    <Page title="Pruebas históricas" note="Mide una estrategia con velas reales del pasado. La señal sale al cierre de una vela y la entrada es la apertura de la siguiente. Un buen pasado no garantiza el futuro.">
      <Card>
        <div className="form">
          <Field label="Estrategia" hint={s && "Velas de " + tfLabel(s.timeframe) + ", dura " + s.holdCandles}>
            <select value={s?.id ?? ""} onChange={(e) => up({ strategyId: Number(e.target.value) })}>
              {strategies.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} (v{x.version})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Instrumento">
            <InstrumentSelect value={input.instrumentId} onChange={(instrumentId) => up({ instrumentId })} />
          </Field>
          <Field label="Velas" hint="De 300 a 6000">
            <Num value={b.candles} min={300} max={6000} onChange={(v) => up({ candles: Math.round(v) })} />
          </Field>
          <Field label="Monto por operación">
            <Num value={b.amount} min={0.01} onChange={(amount) => up({ amount })} />
          </Field>
          <Field label="Capital">
            <Num value={b.capital} min={1} onChange={(capital) => up({ capital })} />
          </Field>
          <Field label="Deslizamiento (puntos básicos)" hint="1 = 0,01 % en contra">
            <Num value={b.slippageBps} min={0} max={100} onChange={(slippageBps) => up({ slippageBps })} />
          </Field>
          {b.model === "opcion" ? (
            <Field label="Pago (%)" hint="El que ofrezca el bróker">
              <Num value={Math.round(b.payout * 100)} min={10} max={300} onChange={(v) => up({ payout: v / 100 })} />
            </Field>
          ) : (
            <>
              <Field label="Comisión por lado (puntos básicos)">
                <Num value={b.commissionBps} min={0} max={200} onChange={(commissionBps) => up({ commissionBps })} />
              </Field>
              <Field label="Stop (veces ATR)" hint="0 = sin stop">
                <Num value={b.stopAtr} min={0} max={20} onChange={(stopAtr) => up({ stopAtr })} />
              </Field>
              <Field label="Objetivo (veces ATR)" hint="0 = sin objetivo">
                <Num value={b.takeAtr} min={0} max={40} onChange={(takeAtr) => up({ takeAtr })} />
              </Field>
            </>
          )}
        </div>
        <div className="row wrap">
          <Segmented label="Cómo se paga" value={b.model} onChange={(model) => up({ model })} options={[["opcion", "Opción: pago fijo"], ["direccional", "Compra y venta con stop"]]} />
          <span className="grow" />
          <ActionButton icon={<SlidersHorizontal />} disabled={!s || !inst} action={async () => setRows({ list: await post<OptimizeRow[]>("/api/pruebas/optimizar", input), s })}>
            Comparar parámetros
          </ActionButton>
          <ActionButton
            kind="primary"
            icon={<FlaskConical />}
            disabled={!s || !inst}
            action={async () => {
              const x = await post<BacktestResult>("/api/pruebas", input);
              history.reload();
              go("pruebas?id=" + x.id);
            }}
          >
            Probar
          </ActionButton>
        </div>
      </Card>
      {rows && (
        <Card title={"Parámetros de " + rows.s.name} note="Ordenados por el 70 % inicial. La columna fuera de muestra no influye en el orden: si allí se cae, es sobreajuste.">
          <div className="scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Parámetros</th>
                  <th className="right">Ajuste: acierto</th>
                  <th className="right">Ajuste: neto</th>
                  <th className="right">Fuera: acierto</th>
                  <th className="right">Fuera: neto</th>
                  <th className="right">Fuera: operaciones</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.list.map((x) => (
                  <tr key={JSON.stringify(x.params)}>
                    <td>{STRATEGIES[rows.s.kind].params.map((p) => p.label + " " + x.params[p.key]).join(", ")}</td>
                    <td className="num right">{pct(x.inSample.winRate)}</td>
                    <td className={"num right c-" + (tone(x.inSample.net) ?? "mute")}>{signed(x.inSample.net)}</td>
                    <td className="num right">{pct(x.outSample.winRate)}</td>
                    <td className={"num right c-" + (tone(x.outSample.net) ?? "mute")}>{signed(x.outSample.net)}</td>
                    <td className="num right">{x.outSample.trades}</td>
                    <td className="right">
                      <ActionButton
                        action={async () => {
                          const { id: sid, version: _v, activeDemo: _d, activeReal: _r, realVersion: _w, createdAt: _c, updatedAt: _u, ...data } = rows.s;
                          const next = await put<Strategy>("/api/estrategias/" + sid, { ...data, params: x.params });
                          toast("Guardado como versión " + next.version + ". REAL no cambia.");
                        }}
                      >
                        Usar estos
                      </ActionButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {id && saved.error && <Banner tone="bad">{saved.error}</Banner>}
      {r && <Result r={r} />}
      <Card title="Pruebas guardadas">
        {history.data?.length ? (
          <div className="scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Estrategia</th>
                  <th>Instrumento</th>
                  <th className="right">Operaciones</th>
                  <th className="right">Neto</th>
                  <th className="right">Fuera de muestra</th>
                  <th className="right">Equilibrio</th>
                </tr>
              </thead>
              <tbody>
                {history.data.map((x) => (
                  <tr key={x.id}>
                    <td className="num">{dt(x.createdAt)}</td>
                    <td>
                      <button type="button" className="link" onClick={() => go("pruebas?id=" + x.id)}>
                        {x.strategyName}
                      </button>{" "}
                      <span className="hint">v{x.strategyVersion}</span>
                    </td>
                    <td>
                      {x.symbol}, {tfLabel(x.timeframe)}
                    </td>
                    <td className="num right">{x.all.trades}</td>
                    <td className={"num right c-" + (tone(x.all.net) ?? "mute")}>{signed(x.all.net)}</td>
                    <td className="num right">{pct(x.outSample.winRate)}</td>
                    <td className="num right">{pct(x.outSample.breakeven)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="Sin pruebas todavía">Elige una estrategia y un instrumento, y pulsa Probar.</Empty>
        )}
      </Card>
    </Page>
  );
}

function Result({ r }: { r: BacktestResult }) {
  const cols: [string, Metrics | null][] = [["Todo", r.all], ["Ajuste (70 %)", r.inSample], ["Fuera de muestra (30 %)", r.outSample], ["Walk-forward", r.walkTotal]];
  const beats = r.outSample.trades >= 30 && r.outSample.winLow !== null && r.outSample.breakeven !== null && r.outSample.winLow > r.outSample.breakeven;
  return (
    <>
      <Card title={r.strategyName + " v" + r.strategyVersion + " en " + r.symbol} note={r.candles + " velas de " + tfLabel(r.timeframe) + ", del " + dt(r.from) + " al " + dt(r.to)} action={<Tag tone={beats ? "up" : "warn"}>{beats ? "Supera el equilibrio con margen" : "Sin evidencia suficiente"}</Tag>}>
        {r.notes.map((x) => (
          <Banner key={x} tone="warn">
            {x}
          </Banner>
        ))}
        {r.equity.length > 1 ? <Equity points={r.equity.slice(1).map((p) => ({ t: p.t, v: Math.round((p.v - r.input.capital) * 100) / 100 }))} split={r.cutAt} /> : <p className="hint">La estrategia no dio operaciones en este tramo.</p>}
        <div className="scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Medida</th>
                {cols.map(([t]) => (
                  <th key={t} className="right">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([t, f]) => (
                <tr key={t}>
                  <td>{t}</td>
                  {cols.map(([k, m]) => (
                    <td key={k} className="num right">
                      {m ? f(m) : "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="cols two">
        <Card title="Tramos del walk-forward" note="Optimiza en un tramo y mide en el siguiente, que no conocía.">
          {r.walk.length ? (
            <div className="scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Medido desde</th>
                    <th>Parámetros elegidos</th>
                    <th className="right">Ajuste</th>
                    <th className="right">Después</th>
                  </tr>
                </thead>
                <tbody>
                  {r.walk.map((w) => (
                    <tr key={w.from}>
                      <td className="num">{dt(w.from)}</td>
                      <td>{Object.values(w.params).join(", ")}</td>
                      <td className={"num right c-" + (tone(w.inSample.net) ?? "mute")}>{signed(w.inSample.net)}</td>
                      <td className={"num right c-" + (tone(w.outSample.net) ?? "mute")}>{signed(w.outSample.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="hint">Hacen falta más velas.</p>
          )}
        </Card>
        <Card title="Últimas operaciones simuladas">
          <div className="scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Entrada</th>
                  <th>Lado</th>
                  <th className="right">Precio</th>
                  <th className="right">Resultado</th>
                </tr>
              </thead>
              <tbody>
                {r.trades.slice(-12).reverse().map((t) => (
                  <tr key={t.t}>
                    <td className="num">{dt(t.t)}</td>
                    <td>
                      <Tag tone={t.direction === "alza" ? "up" : "down"}>{side(t.direction)}</Tag>
                    </td>
                    <td className="num right">{n(t.entry, t.entry > 100 ? 2 : 5)}</td>
                    <td className={"num right c-" + (tone(t.pnl) ?? "mute")}>{signed(t.pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
