import { useState } from "react";
import type { Env, Performance } from "../../../shared/types.ts";
import { useApi, useAppState } from "../api.ts";
import { Equity, PnlBars } from "../charts.tsx";
import { envName, n, pct, signed, tone } from "../format.ts";
import { Card, Empty, Page, Segmented, Stat, Wait } from "../ui.tsx";

export function Rendimiento() {
  const s = useAppState();
  const [env, setEnv] = useState<Env>(s.env);
  const r = useApi<Performance>("/api/rendimiento?env=" + env, "ordenes");
  const p = r.data;
  const m = p?.metrics;
  return (
    <Page title="Rendimiento" note="Solo cuenta operaciones cerradas con resultado confirmado." actions={<Segmented label="Cuenta" value={env} onChange={setEnv} options={[["demo", "DEMO"], ["real", "REAL"]]} />}>
      <Wait r={r} />
      {p && !m?.trades && <Empty title={"Sin operaciones cerradas en " + envName(env)}>Aquí verás qué instrumentos, horas y estrategias suman o restan.</Empty>}
      {p && !!m?.trades && (
        <>
          <div className="stats">
            <Stat label="Neto" value={signed(m.net)} tone={tone(m.net)} />
            <Stat label="Operaciones" value={m.trades} note={m.wins + " ganadas, " + m.losses + " perdidas, " + m.ties + " empates"} />
            <Stat label="Acierto" value={pct(m.winRate)} note={m.winLow === null ? undefined : "Entre " + pct(m.winLow) + " y " + pct(m.winHigh)} />
            <Stat label="Equilibrio" value={pct(m.breakeven)} note="Acierto mínimo para no perder" />
            <Stat label="Expectativa" value={signed(m.expectancy)} note="Por operación" />
            <Stat label="Caída máxima" value={n(m.maxDrawdown)} />
            <Stat label="Pérdidas seguidas" value={m.maxLossStreak} note="La peor racha" />
          </div>
          {m.trades < 30 && <p className="hint">Con menos de 30 operaciones, estas cifras pueden ser azar.</p>}
          <Card title="Resultado acumulado">
            <Equity points={p.equity} />
          </Card>
          <div className="cols two">
            <Card title="Por estrategia">
              <PnlBars rows={p.byStrategy} />
            </Card>
            <Card title="Por instrumento">
              <PnlBars rows={p.byInstrument} />
            </Card>
            <Card title="Por sesión">
              <PnlBars rows={p.bySession} />
            </Card>
            <Card title="Por temporalidad">
              <PnlBars rows={p.byTimeframe} />
            </Card>
            <Card title="Por hora de Bogotá">
              <PnlBars rows={p.byHour} />
            </Card>
            <Card title="Condiciones presentes" note="Cuántas veces acompañó cada condición a una ganada y a una perdida.">
              {p.conditions.length ? (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Condición</th>
                      <th className="right">En ganadas</th>
                      <th className="right">En perdidas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.conditions.map((c) => (
                      <tr key={c.label}>
                        <td>{c.label}</td>
                        <td className="num right">{c.withWin}</td>
                        <td className="num right">{c.withLoss}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="hint">Solo hay datos de operaciones del robot.</p>
              )}
            </Card>
          </div>
        </>
      )}
      {!!p?.errors.length && (
        <Card title="Errores de ejecución">
          <ul className="list">
            {p.errors.map((e) => (
              <li key={e.label}>
                <span className="grow">{e.label}</span>
                <span className="num">{e.count}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}
