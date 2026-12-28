import { FlaskRound, Power, Search } from "lucide-react";
import { useState } from "react";
import { breakevenFor } from "../../../shared/stats.ts";
import { STRATEGIES } from "../../../shared/strategies.ts";
import { tfLabel, type LabCandidate, type LabNote, type LabRule, type LabSegment, type LabState, type LabTrial } from "../../../shared/types.ts";
import { post, put, useApi, useAppState } from "../api.ts";
import { ago, day, dt, hm, pct, signed, tone } from "../format.ts";
import { go } from "../nav.ts";
import { ActionButton, Banner, Button, Card, Dialog, Field, Num, Page, Stat, Tag, useToast, Wait, type Tone } from "../ui.tsx";

export const useLab = () => useApi<LabState>("/api/laboratorio", "laboratorio", "ordenes", "ia");
export const ruleLine = (r: LabRule) => STRATEGIES[r.kind].params.map((p) => p.label + " " + r.params[p.key]).join(", ") + ". Velas de " + tfLabel(r.timeframe) + ", dura " + (r.timeframe * r.holdCandles) / 60 + " min";
const TRIAL: Record<LabTrial["status"], [string, Tone]> = { "en-prueba": ["En prueba", "info"], "con-evidencia": ["Con evidencia", "up"], retirada: ["Retirada", "mute"] };
const NOTE: Record<LabNote["kind"], [string, Tone]> = { estudio: ["Estudio", "mute"], prueba: ["Prueba", "info"], retiro: ["Retiro", "warn"], evidencia: ["Evidencia", "up"], ia: ["IA", "mute"], sistema: ["Sistema", "mute"] };

/** Enciende todo en un paso y avisa qué apagó. */
export function StartLab({ label = "Encender laboratorio" }: { label?: string }) {
  const toast = useToast();
  return (
    <ActionButton
      kind="primary"
      icon={<Power />}
      action={() => post<{ turnedOff: string[] }>("/api/laboratorio/encender").then((r) => void (r.turnedOff.length && toast("Se apagaron en DEMO tus estrategias: " + r.turnedOff.join(", ") + ".", "aviso", () => go("estrategias"))))}
    >
      {label}
    </ActionButton>
  );
}

/** Cuánto falta para poder concluir algo y cómo va frente al equilibrio. */
export function Trials({ list, needed }: { list: LabTrial[]; needed: number }) {
  return (
    <ul className="list trials">
      {list.map((t) => {
        const need = t.live.breakeven ?? t.study.final.breakeven ?? breakevenFor(0.87);
        return (
          <li key={t.id}>
            <div className="grow">
              <div className="row wrap">
                <strong>{t.name}</strong>
                <Tag tone={TRIAL[t.status][1]}>{TRIAL[t.status][0]}</Tag>
                {t.origin === "ia" && <Tag title="La propuso la IA; la medición decidió">Idea de la IA</Tag>}
              </div>
              <p className="hint">{t.status === "retirada" ? t.reason + (t.endedAt ? " Retirada " + ago(t.endedAt) + "." : "") : ruleLine(t.rule)}</p>
              {t.status === "en-prueba" && <progress value={Math.min(1, t.live.trades / needed)} max={1} aria-label={t.live.trades + " de " + needed + " operaciones"} />}
            </div>
            <div className="trial-num num">
              <span className={"c-" + (tone(t.live.net) ?? "mute")}>{signed(t.live.net)}</span>
              <span className="hint">
                {t.live.trades}
                {t.status === "en-prueba" && " de " + needed} op.
              </span>
              <span className="hint">
                {pct(t.live.winRate, 0)} / {pct(need, 0)}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function Laboratorio() {
  const s = useAppState();
  const r = useLab();
  const lab = r.data;
  const [seen, setSeen] = useState<LabCandidate | null>(null);
  const [perDay, setPerDay] = useState<number | null>(null);
  if (!lab) return <Wait r={r} />;
  const active = lab.trials.filter((t) => t.status !== "retirada");
  const gone = lab.trials.filter((t) => t.status === "retirada");
  const st = lab.study;
  return (
    <Page
      title="Laboratorio"
      note="Mide reglas con meses de precios de IQ Option, pone a operar en DEMO las que pasan y retira las que fallan. Trabaja solo y nunca usa la cuenta REAL."
      actions={
        <>
          <ActionButton icon={<Search />} disabled={!!lab.working} action={() => post("/api/laboratorio/estudiar")}>
            Estudiar ahora
          </ActionButton>
          {lab.on ? (
            <ActionButton icon={<Power />} action={() => post("/api/laboratorio/apagar")}>
              Apagar
            </ActionButton>
          ) : (
            <StartLab />
          )}
        </>
      }
    >
      {s.env === "real" && <Banner tone="warn">Estás viendo REAL. El laboratorio espera a que vuelvas a DEMO.</Banner>}
      {lab.message && <Banner tone="warn">{lab.message}</Banner>}
      {lab.working && (
        <Card className="hot">
          <div className="row">
            <FlaskRound />
            <span className="grow">{lab.working.text}</span>
            {!!lab.working.total && (
              <span className="num">
                {lab.working.done} de {lab.working.total}
              </span>
            )}
          </div>
          <progress value={lab.working.total ? lab.working.done / lab.working.total : undefined} max={1} aria-label="Avance del estudio" />
        </Card>
      )}
      <div className="stats">
        <Stat label="Estado" value={lab.on ? "Encendido" : "Apagado"} tone={lab.on ? "up" : undefined} note={lab.on && !lab.working && lab.nextStudyAt ? "Próximo estudio " + hm(lab.nextStudyAt) : undefined} />
        <Stat label="Reglas medidas" value={lab.totals.tested.toLocaleString("es-CO")} note={lab.totals.studies === 1 ? "En 1 estudio" : "En " + lab.totals.studies + " estudios"} />
        <Stat label="Pasaron a DEMO" value={lab.totals.trials} />
        <Stat label="Retiradas" value={lab.totals.retired} />
        <Stat label="Consultas a la IA" value={lab.ai.today + " de " + lab.ai.perDay} note={lab.ai.ready ? "En 24 horas" : "Sin IA conectada: estudia igual"} />
      </div>
      <div className="cols side">
        <div className="stack">
          <Card title="A prueba en DEMO" note={"Se decide con " + lab.needed + " operaciones. A la derecha: ganancia, operaciones y acierto frente al que necesita para no perder."}>
            {active.length ? <Trials list={active} needed={lab.needed} /> : <p className="hint">{lab.on ? "Ninguna regla ha pasado el estudio todavía. Mientras tanto no se opera: eso también cuida tu saldo." : "Enciende el laboratorio para empezar."}</p>}
          </Card>
          {st && (
            <Card title="Último estudio" note={st.tested + " reglas en " + st.instruments.length + " mercados, del " + day(st.from) + " al " + day(st.to) + ". Medido " + ago(st.at) + "."}>
              {st.best.length ? (
                <div className="scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Regla</th>
                        <th className="right">Ajuste</th>
                        <th className="right">Comprobación</th>
                        <th className="right">Final</th>
                        <th className="right">Necesita</th>
                        <th>Decisión</th>
                      </tr>
                    </thead>
                    <tbody>
                      {st.best.map((c, i) => (
                        <tr key={i}>
                          <td>
                            <button type="button" className="link" onClick={() => setSeen(c)}>
                              {STRATEGIES[c.rule.kind].name}
                            </button>
                            <p className="hint">{(c.rule.timeframe * c.rule.holdCandles) / 60} min</p>
                          </td>
                          <Cell s={c.fit} />
                          <Cell s={c.check} />
                          <Cell s={c.final} />
                          <td className="num right">{pct(c.fit.breakeven)}</td>
                          <td>{c.passed ? <Tag tone="up">Pasó</Tag> : <Tag>Descartada</Tag>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="hint">Ninguna regla ganó siquiera en el tramo de ajuste.</p>
              )}
            </Card>
          )}
          {!!gone.length && (
            <Card title="Retiradas">
              <Trials list={gone.slice(0, 15)} needed={lab.needed} />
            </Card>
          )}
        </div>
        <div className="stack">
          <Card title="Diario">
            {lab.notes.length ? (
              <ul className="list diary">
                {lab.notes.slice(0, 25).map((x) => (
                  <li key={x.id}>
                    <div className="grow">
                      <div className="row between">
                        <Tag tone={NOTE[x.kind][1]}>{NOTE[x.kind][0]}</Tag>
                        <span className="hint">{dt(x.at)}</span>
                      </div>
                      <p>{x.title}</p>
                      {x.body && <p className="hint pre">{x.body}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">Aquí queda escrito todo lo que hace y por qué.</p>
            )}
          </Card>
          <Card title="Gasto de IA">
            <Field label="Consultas al día" hint="Con 0 no usa IA. Los límites de dinero están en Límites de riesgo.">
              <Num value={perDay ?? lab.ai.perDay} min={0} max={100} onChange={(v) => setPerDay(Math.round(v))} />
            </Field>
            <div className="row end">
              <Button onClick={() => go("riesgo")}>Límites de riesgo</Button>
              <ActionButton disabled={perDay === null || perDay === lab.ai.perDay} action={() => put("/api/laboratorio", { aiPerDay: perDay }).then(() => setPerDay(null))}>
                Guardar
              </ActionButton>
            </div>
          </Card>
        </div>
      </div>
      {seen && (
        <Dialog title={STRATEGIES[seen.rule.kind].name} onClose={() => setSeen(null)}>
          <div className="stack pad">
            <p>{STRATEGIES[seen.rule.kind].about}</p>
            <p className="hint">{ruleLine(seen.rule)}.</p>
            <p>{seen.verdict}</p>
          </div>
        </Dialog>
      )}
    </Page>
  );
}
const Cell = ({ s }: { s: LabSegment }) => (
  <td className="right">
    <span className={"num c-" + (tone(s.net) ?? "mute")}>{pct(s.winRate)}</span>
    <p className="hint num">{s.trades} op.</p>
  </td>
);
