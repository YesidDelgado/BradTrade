import { Pause, Play, RotateCcw } from "lucide-react";
import { useState } from "react";
import type { Coin, TrendState } from "../../../shared/trend.ts";
import { post, useApi } from "../api.ts";
import { Equity } from "../charts.tsx";
import { dt, n, pct, px, signed, tone } from "../format.ts";
import { ActionButton, Banner, Button, Card, Dialog, Field, Num, Page, Stat, Tag, Wait } from "../ui.tsx";

const NAME: Record<Coin, string> = { BTC: "Bitcoin", ETH: "Ethereum" };
const useTrend = () => useApi<TrendState>("/api/tendencia", "tendencia");
const gain = (v: number | null, start: number) => (v === null || !start ? null : v / start - 1);
const plus = (v: number | null | undefined, d = 1) => (v !== null && v !== undefined && v > 0 ? "+" : "") + pct(v, d);
/** Qué está haciendo, en una frase. */
function what(t: TrendState): string {
  if (!t.startedAt) return "Compra Bitcoin y Ethereum cuando suben y se pasa a dólares cuando caen. Decide solo, una vez al día.";
  const has = t.coins.filter((c) => c.units > 0).map((c) => NAME[c.coin]);
  return (has.length ? "Ahora tiene " + has.join(" y ") + "." : "Ahora está todo en dólares: la tendencia es de bajada.") + (t.on ? " Vuelve a decidir el " + dt(t.nextAt) + "." : " En pausa: conserva lo que tiene y no decide.");
}
function Start({ t, amount = 1000 }: { t: TrendState; amount?: number }) {
  return (
    <ActionButton kind="primary" icon={<Play />} action={() => post("/api/tendencia/encender", { amount })}>
      {t.startedAt ? "Reanudar" : "Encender con " + n(amount, 0) + " USD simulados"}
    </ActionButton>
  );
}

export function Tendencia() {
  const r = useTrend();
  const t = r.data;
  const [amount, setAmount] = useState(1000);
  const [ask, setAsk] = useState(false);
  const g = t ? gain(t.value, t.start) : null;
  const p = t?.past;
  return (
    <Page
      title="Simulador de Bitcoin"
      note="Precios reales de Binance y dinero simulado. No puede tocar tu dinero ni tu cuenta de IQ Option."
      actions={
        t?.startedAt && (
          <>
            {t.on ? (
              <ActionButton icon={<Pause />} action={() => post("/api/tendencia/pausar")}>
                Pausar
              </ActionButton>
            ) : (
              <Start t={t} />
            )}
            <Button icon={<RotateCcw />} onClick={() => setAsk(true)}>
              Empezar de nuevo
            </Button>
          </>
        )
      }
    >
      <Wait r={r} />
      {t?.message && <Banner tone="warn">{t.message}</Banner>}
      {t && !t.startedAt && (
        <Card title="Encender" note={what(t)}>
          <Field label="Dinero simulado para empezar (USD)">
            <Num value={amount} onChange={setAmount} min={50} max={1_000_000} step={100} label="Dinero simulado" />
          </Field>
          <Start t={t} amount={amount} />
        </Card>
      )}
      {t?.startedAt && (
        <>
          <div className="stats">
            <Stat label="Vale ahora" value={n(t.value) + " USD"} note={"Empezó con " + n(t.start) + " el " + dt(t.startedAt)} />
            <Stat label="Resultado" value={signed(t.value === null ? null : t.value - t.start)} tone={tone(g)} note={plus(g, 2)} />
            <Stat label="Comprar y no hacer nada" value={plus(gain(t.hold, t.start), 2)} tone={tone(gain(t.hold, t.start))} note="Mitad Bitcoin, mitad Ethereum" />
            <Stat label="En dólares" value={n(t.cash)} note="Sin invertir" />
          </div>
          <Card title="Qué tiene ahora" note={what(t)}>
            <ul className="list">
              {t.coins.map((c) => (
                <li key={c.coin}>
                  <span className="grow">
                    <strong>{NAME[c.coin]}</strong> {c.strength !== null && <Tag tone={c.strength >= 0.75 ? "up" : c.strength <= 0.25 ? "down" : "mute"}>{c.strength >= 0.75 ? "Sube" : c.strength <= 0.25 ? "Baja" : "Sin rumbo claro"}</Tag>}
                    <span className="hint"> Precio {px(c.price)}. Por encima de {c.strength === null ? "—" : c.strength * 4} de sus 4 promedios.</span>
                  </span>
                  <span className="num nowrap">{n(c.value)} USD</span>
                </li>
              ))}
            </ul>
          </Card>
          {t.days.length > 1 && (
            <Card title="Resultado día por día">
              <Equity points={t.days.map((d) => ({ t: d.t, v: d.v - t.start }))} />
            </Card>
          )}
          <Card title="Movimientos" note="Cada uno incluye 0,15 % de costo.">
            {t.trades.length ? (
              <div className="scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Movimiento</th>
                      <th className="right">Precio</th>
                      <th className="right">Monto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.trades.map((x) => (
                      <tr key={x.id}>
                        <td>{dt(x.at)}</td>
                        <td>{(x.side === "compra" ? "Compró " : "Vendió ") + NAME[x.coin]}</td>
                        <td className="right num">{px(x.price)}</td>
                        <td className="right num">{n(x.value)} USD</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="hint">Todavía ninguno: espera a que haya tendencia de subida.</p>
            )}
          </Card>
        </>
      )}
      {t && (
        <Card title="Qué habría pasado antes" note="La misma regla con los precios reales de cada día y sus costos. El pasado no asegura el futuro.">
          {p ? (
            <>
              <div className="stats">
                <Stat label="Últimos 5 años, por año" value={plus(p.recent.trend.annual)} tone={tone(p.recent.trend.annual)} note={"Sin hacer nada: " + plus(p.recent.hold.annual)} />
                <Stat label="Todo el historial, por año" value={plus(p.all.trend.annual)} tone={tone(p.all.trend.annual)} note={"Sin hacer nada: " + plus(p.all.hold.annual)} />
                <Stat label="Peor caída" value={pct(p.all.trend.worst)} tone="down" note={"Sin hacer nada: " + pct(p.all.hold.worst)} />
              </div>
              <div className="scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Año</th>
                      <th className="right">Robot</th>
                      <th className="right">Sin hacer nada</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...p.years].reverse().map((y) => (
                      <tr key={y.year}>
                        <td>{y.year}</td>
                        <td className={"right num " + (y.trend < 0 ? "down" : "up")}>{plus(y.trend)}</td>
                        <td className={"right num " + (y.hold < 0 ? "down" : "up")}>{plus(y.hold)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="hint">Ha tenido años de pérdida y caídas grandes. Bitcoin y Ethereum se eligieron sabiendo que sobrevivieron: con otras monedas dio peor resultado.</p>
            </>
          ) : (
            <p className="hint">Leyendo los precios desde 2017. Si no aparece en un minuto, revisa tu conexión.</p>
          )}
        </Card>
      )}
      {ask && (
        <Dialog title="Empezar de nuevo" onClose={() => setAsk(false)}>
          <p>Se borra esta simulación, con sus movimientos. No afecta a IQ Option ni a ningún dinero real.</p>
          <ActionButton kind="danger" action={() => post("/api/tendencia/reiniciar").then(() => setAsk(false))}>
            Borrar la simulación
          </ActionButton>
        </Dialog>
      )}
    </Page>
  );
}
