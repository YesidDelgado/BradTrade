import { useEffect, useMemo, useState } from "react";
import { MODE_LABEL, TIMEFRAMES, type Candle, type Direction, type Instrument, type OptionKind, type Order, type RiskCheck, type Timeframe } from "../../../shared/types.ts";
import { api, post, useApi, useAppState } from "../api.ts";
import { Candles, OVERLAYS, PANES, type ChartData, type ChartKind, type Layer } from "../candles.tsx";
import { envName, n, pct, px } from "../format.ts";
import { keep, remember, useRoute } from "../nav.ts";
import { OrdersTable } from "../orders.tsx";
import { InstrumentSelect, useInstruments } from "../pickers.tsx";
import { ActionButton, Banner, Card, CheckList, Dialog, errText, Field, Num, Page, Segmented, Tag, useToast } from "../ui.tsx";
import { Fav } from "./escaner.tsx";

type PaneState = { id: string; tf: Timeframe; kind: ChartKind };
const FIRST: PaneState = { id: "", tf: 300, kind: "velas" };

export function Terminal() {
  const { query } = useRoute();
  const asked = query.get("id");
  const list = useInstruments().data ?? [];
  const orders = useApi<Order[]>("/api/ordenes", "ordenes").data ?? [];
  const [count, setCount] = useState<"1" | "2" | "4">(() => remember("ventanas", "1"));
  const [layers, setLayers] = useState<Layer[]>(() => remember("capas", ["ema", "niveles", "operaciones", "volumen", "rsi"]));
  const [panes, setPanes] = useState<PaneState[]>(() => {
    const p = [0, 1, 2, 3].map((i) => ({ ...FIRST, ...remember<PaneState[]>("graficos", [])[i] }));
    if (asked) p[0] = { ...p[0], id: asked };
    return p;
  });
  const [active, setActive] = useState(0);
  useEffect(() => keep("graficos", panes), [panes]);
  useEffect(() => {
    if (asked) setPanes((p) => p.map((x, i) => (i === 0 ? { ...x, id: asked } : x)));
  }, [asked]);
  // Sin elección previa, o si lo elegido ya no existe en la fuente, se muestra el primero abierto.
  const ids = panes.map((p, i) => (list.some((x) => x.id === p.id) ? p.id : (list.filter((x) => x.open)[i]?.id ?? "")));
  const toggle = (l: Layer) => {
    const next = layers.includes(l) ? layers.filter((x) => x !== l) : [...layers, l];
    setLayers(next);
    keep("capas", next);
  };
  const total = Number(count);
  const focus = Math.min(active, total - 1);
  const inst = list.find((x) => x.id === ids[focus]);
  return (
    <Page
      title="Operar a mano"
      actions={
        <Segmented
          label="Ventanas"
          value={count}
          onChange={(v) => {
            setCount(v);
            keep("ventanas", v);
          }}
          options={[["1", "1 gráfico"], ["2", "2 gráficos"], ["4", "4 gráficos"]]}
        />
      }
    >
      <div className="chips" role="group" aria-label="Indicadores">
        {[...OVERLAYS, ...PANES].map(([k, t]) => (
          <button key={k} type="button" className="chip" aria-pressed={layers.includes(k)} onClick={() => toggle(k)}>
            {t}
          </button>
        ))}
      </div>
      <div className="cols side">
        <div className="stack">
          <div className={"charts n" + count}>
            {panes.slice(0, total).map((p, i) => (
              <Pane key={i} state={{ ...p, id: ids[i] }} inst={list.find((x) => x.id === ids[i])} on={total > 1 && i === focus} layers={layers} orders={orders} height={(total === 1 ? 440 : 280) + layers.filter((l) => PANES.some(([k]) => k === l)).length * (total === 1 ? 80 : 50)} onFocus={() => setActive(i)} onChange={(x) => setPanes((l) => l.map((y, j) => (j === i ? { ...y, id: ids[i], ...x } : y)))} />
            ))}
          </div>
          <Card title="Últimas operaciones">
            <OrdersTable orders={orders.slice(0, 12)} />
          </Card>
        </div>
        {inst && <Ticket key={inst.id} inst={inst} />}
      </div>
    </Page>
  );
}

function Pane({ state, inst, on, layers, orders, height, onChange, onFocus }: { state: PaneState; inst?: Instrument; on: boolean; layers: Layer[]; orders: Order[]; height: number; onChange(p: Partial<PaneState>): void; onFocus(): void }) {
  const [read, setRead] = useState<{ d: ChartData; last: Candle | null } | null>(null);
  return (
    <section className={"pane" + (on ? " on" : "")} onPointerDown={onFocus} onFocus={onFocus} aria-label={inst?.name ?? "Gráfico"}>
      <div className="row wrap">
        {inst && <Fav id={inst.id} on={inst.favorite} name={inst.name} />}
        <InstrumentSelect value={state.id} onChange={(id) => onChange({ id })} />
        <select aria-label="Temporalidad" value={state.tf} onChange={(e) => onChange({ tf: Number(e.target.value) as Timeframe })}>
          {TIMEFRAMES.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        <select aria-label="Tipo de gráfico" value={state.kind} onChange={(e) => onChange({ kind: e.target.value as ChartKind })}>
          <option value="velas">Velas</option>
          <option value="linea">Línea</option>
          <option value="area">Área</option>
        </select>
        <span className="grow" />
        {read?.d.structure && <Tag tone={read.d.structure === "alcista" ? "up" : read.d.structure === "bajista" ? "down" : "mute"}>Estructura {read.d.structure}</Tag>}
        {inst?.otc && <Tag tone="info">OTC</Tag>}
        {inst && !inst.open && <Tag>Cerrado</Tag>}
        <span className="price">{px(read?.last?.c)}</span>
      </div>
      {state.id && <Candles id={state.id} tf={state.tf} kind={state.kind} layers={layers} orders={orders} height={height} onData={(d, last) => setRead({ d, last })} />}
    </section>
  );
}

type Review = { ok: boolean; checks: RiskCheck[]; gate: string | null; payout: number | null; breakeven: number | null; win: number | null; lose: number };
function Ticket({ inst }: { inst: Instrument }) {
  const s = useAppState();
  const durations = useApi<Record<OptionKind, number[]>>("/api/ordenes/duraciones").data;
  const modes = inst.modes.filter((m) => m.executable);
  const [mode, setMode] = useState<OptionKind>((modes.find((m) => m.open) ?? modes[0])?.kind as OptionKind);
  const [minutes, setMinutes] = useState(5);
  const [amount, setAmount] = useState(s.risk.amount);
  const [review, setReview] = useState<{ r: Review; direction: Direction; key: string } | null>(null);
  const toast = useToast();
  const allowed = durations?.[mode] ?? [];
  const mins = allowed.includes(minutes) ? minutes : (allowed[0] ?? 1);
  const m = inst.modes.find((x) => x.kind === mode);
  const currency = s.brokers[s.env].currency ?? "";
  const body = useMemo(() => ({ env: s.env, instrumentId: inst.id, mode, minutes: mins, amount }), [s.env, inst.id, mode, mins, amount]);
  if (!modes.length)
    return (
      <Card title="Operar">
        <p>{inst.source === "publico" ? "Este instrumento viene de datos públicos: sirve para analizar y probar estrategias. Para operar, conecta IQ Option y elige uno de sus instrumentos." : "BradTrade analiza este instrumento, pero no ejecuta su modalidad (" + inst.modes.map((x) => MODE_LABEL[x.kind]).join(", ") + ") porque no está verificada."}</p>
      </Card>
    );
  const ask = async (direction: Direction) => setReview({ r: await api<Review>("POST", "/api/ordenes/revisar", { ...body, direction }), direction, key: crypto.randomUUID() });
  return (
    <Card title={"Operar en " + envName(s.env)} note="Pasa por las mismas reglas de riesgo que el robot.">
      <Field label="Modalidad">
        <select value={mode} onChange={(e) => setMode(e.target.value as OptionKind)}>
          {modes.map((x) => (
            <option key={x.kind} value={x.kind}>
              {MODE_LABEL[x.kind] + (x.open ? "" : " (cerrada)")}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Duración">
        <select value={mins} onChange={(e) => setMinutes(Number(e.target.value))}>
          {allowed.map((x) => (
            <option key={x} value={x}>
              {x} min
            </option>
          ))}
        </select>
      </Field>
      <Field label={"Monto en " + (currency || "la moneda de la cuenta")} hint={m?.payout ? "Paga " + pct(m.payout, 0) + " si aciertas" : "El pago se lee al revisar"}>
        <Num value={amount} onChange={setAmount} min={0} />
      </Field>
      <div className="row">
        <ActionButton className="btn-buy grow" action={() => ask("alza")}>
          Compra
        </ActionButton>
        <ActionButton className="btn-sell grow" action={() => ask("baja")}>
          Venta
        </ActionButton>
      </div>
      <p className="hint">Primero ves la revisión. Nada se envía hasta que confirmes.</p>
      {review && (
        <Dialog title={(review.direction === "alza" ? "Compra" : "Venta") + " de " + inst.name + " en " + envName(s.env)} onClose={() => setReview(null)}>
          <div className="stack pad">
            {s.env === "real" && <Banner tone="bad">Esta orden usa dinero real.</Banner>}
            {review.r.gate && <Banner tone="warn">{review.r.gate}</Banner>}
            <dl className="kv">
              <dt>Arriesgas</dt>
              <dd className="num">{n(review.r.lose) + " " + currency}</dd>
              <dt>Ganas si aciertas</dt>
              <dd className="num">{review.r.win === null ? "Pago desconocido" : n(review.r.win) + " " + currency}</dd>
              <dt>Acierto necesario para no perder</dt>
              <dd className="num">{pct(review.r.breakeven)}</dd>
            </dl>
            <CheckList items={[...review.r.checks].sort((a, b) => Number(a.ok) - Number(b.ok))} />
            <div className="row end">
              <ActionButton
                kind="primary"
                disabled={!review.r.ok || review.r.gate !== null}
                action={async () => {
                  try {
                    const o = await post<Order>("/api/ordenes", { ...body, direction: review.direction, key: review.key });
                    toast(o.status === "abierta" ? "IQ Option confirmó la operación." : (o.message ?? "La operación quedó como " + o.status + "."), o.status === "abierta" ? "ok" : "aviso");
                  } catch (e) {
                    toast(errText(e), "error");
                  }
                  setReview(null);
                }}
              >
                Enviar {n(amount)} {currency} en {envName(s.env)}
              </ActionButton>
            </div>
          </div>
        </Dialog>
      )}
    </Card>
  );
}
