import { Bot, Play, Power, Search } from "lucide-react";
import { useState } from "react";
import { breakevenFor } from "../../../shared/stats.ts";
import { STRATEGIES } from "../../../shared/strategies.ts";
import { GROUP_LABEL, tfLabel, type LabActivity, type LabCandidate, type LabNote, type LabRule, type LabSegment, type LabState, type LabTrial, type MarketCandidate, type MarketRule, type MarketSegment } from "../../../shared/types.ts";
import { post, put, useApi, useAppState } from "../api.ts";
import { ago, day, dt, n, pct, signed, tone } from "../format.ts";
import { go } from "../nav.ts";
import { ActionButton, Banner, Button, Card, Dialog, Field, Num, Page, Stat, Tag, useToast, Wait, type Tone } from "../ui.tsx";

export const useLab = () => useApi<LabState>("/api/laboratorio", "laboratorio", "estado", "ordenes", "ia");
export const ruleLine = (r: LabRule) => STRATEGIES[r.kind].params.map((p) => p.label + " " + r.params[p.key]).join(", ") + ". Velas de " + tfLabel(r.timeframe) + ", dura " + (r.timeframe * r.holdCandles) / 60 + " min";
const TRIAL: Record<LabTrial["status"], [string, Tone]> = { "en-prueba": ["En prueba", "info"], "con-evidencia": ["Con evidencia", "up"], retirada: ["Retirada", "mute"] };
const NOTE: Record<LabNote["kind"], [string, Tone]> = { estudio: ["Estudio", "mute"], prueba: ["Prueba", "info"], retiro: ["Retiro", "warn"], evidencia: ["Evidencia", "up"], ia: ["IA", "mute"], sistema: ["Sistema", "mute"] };

const ACTIVITY: Record<LabActivity["state"], [string, Tone | undefined]> = { operando: ["Operando", "up"], esperando: ["En espera", undefined], detenido: ["Detenido", "warn"], apagado: ["Apagado", undefined] };
export const until = (a: LabActivity) => (a.until ? " Abren: " + dt(a.until) + "." : "");

/** Vuelve a poner en marcha el robot, venga de una pausa o de Parar todo. */
export function Resume() {
  const s = useAppState();
  const stopped = s.robot.status === "emergencia";
  const go = s.lab.on && s.env === "demo";
  return (
    <ActionButton kind="primary" icon={<Play />} action={async () => (stopped && (await post("/api/robot/rearmar")), (go || !stopped) && (await post("/api/robot/iniciar")))}>
      {stopped ? (go ? "Rearmar y seguir" : "Rearmar") : "Reanudar"}
    </ActionButton>
  );
}

/** Enciende todo en un paso y avisa qué apagó. */
export function StartLab({ label = "Encender robot" }: { label?: string }) {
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
                {t.status === "en-prueba" && t.study.practice && <Tag tone="warn" title="Opera seguido para ver resultados; en el historial pierde un poco">Práctica</Tag>}
                {t.status === "en-prueba" && !t.study.practice && (t.study.passed ? <Tag tone="up" title="Ganó en los tres tramos del historial">Pasó el examen</Tag> : <Tag title="Ganó en los tres tramos del historial, aunque la suerte podría explicarlo">Ganó en el historial</Tag>)}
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
      title="Reglas y diario"
      note="Solo opera reglas que ganaron en el historial, y cambia la que falla. Siempre en DEMO."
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
      {s.env === "real" && <Banner tone="warn">Estás viendo REAL. El robot autónomo espera a que vuelvas a DEMO.</Banner>}
      {s.env === "demo" && lab.activity.state === "detenido" && s.robot.status !== "emergencia" && (
        <Banner tone="warn" action={s.robot.status === "pausado" || s.robot.status === "detenido" ? <Resume /> : undefined}>
          {lab.activity.text}
        </Banner>
      )}
      {lab.message && <Banner tone="warn">{lab.message}</Banner>}
      {lab.working && (
        <Card className="hot">
          <div className="row">
            <Bot />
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
        <Stat label="Ahora" value={ACTIVITY[lab.activity.state][0]} tone={ACTIVITY[lab.activity.state][1]} note={lab.activity.text + until(lab.activity)} />
        <Stat label="Reglas medidas" value={lab.totals.tested.toLocaleString("es-CO")} note={(lab.totals.studies === 1 ? "En 1 estudio" : "En " + lab.totals.studies + " estudios") + (lab.on && !lab.working && lab.nextStudyAt ? ". Próximo: " + (Date.parse(lab.nextStudyAt) <= Date.now() + 60_000 ? "en un momento" : dt(lab.nextStudyAt)) : "")} />
        <Stat label="Reglas probadas en DEMO" value={lab.totals.trials} />
        <Stat label="Retiradas" value={lab.totals.retired} />
        <Stat label="Consultas a la IA" value={lab.ai.today + " de " + lab.ai.perDay} note={lab.ai.ready ? "En 24 horas" : "Sin IA conectada: estudia igual"} />
      </div>
      <div className="cols side">
        <div className="stack">
          <Card title="Su equipo" note={"Las reglas que operan ahora en DEMO. Cada una se decide con " + lab.needed + " operaciones; la que falla se cambia por otra. A la derecha: ganancia, operaciones y acierto frente al que necesita para no perder."}>
            {active.length ? <Trials list={active} needed={lab.needed} /> : <p className="hint">{lab.on ? "Ninguna regla opera todavía: el robot sigue midiendo." : "Enciende el robot para empezar."}</p>}
          </Card>
          {st && (
            <Card title="Último estudio" note={st.tested + " reglas en " + st.instruments.length + " mercados, del " + day(st.from) + " al " + day(st.to) + ". Medido " + ago(st.at) + "." + (st.exams ? " Reglas examinadas hasta hoy: " + st.exams + "; a más intentos, más se exige." : "")}>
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
          <Markets m={lab.markets} />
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
            {seen.need !== undefined && <Strength got={seen.strength ?? 0} need={seen.need} />}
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
const Strength = ({ got, need }: { got: number; need: number }) => (
  <p className="hint">
    Fuerza del resultado en precios que no se usaron para elegir: {n(got)}. Se le exige {n(need)}.
  </p>
);

// ---------- otros mercados ----------
const lasts = (r: MarketRule) => {
  const h = (r.timeframe * r.holdCandles) / 3600;
  return h % 24 ? h + " h" : h === 24 ? "1 día" : h / 24 + " días";
};
const plus = (v: number, d = 2) => (v > 0 ? "+" : "") + pct(v, d);
function Markets({ m }: { m: LabState["markets"] }) {
  const [seen, setSeen] = useState<MarketCandidate | null>(null);
  const st = m.study;
  return (
    <Card
      title="Otros mercados"
      note="Forex, cripto, acciones, índices y materias primas, con operaciones de un día a un mes. Solo estudio: BradTrade no opera aquí."
      action={
        <ActionButton icon={<Search />} disabled={!!m.working} action={() => post("/api/laboratorio/mercados")}>
          Estudiar
        </ActionButton>
      }
    >
      {m.message && <Banner tone="warn">{m.message}</Banner>}
      {m.working && (
        <div className="stack">
          <div className="row between">
            <span>{m.working.text}</span>
            {!!m.working.total && (
              <span className="num">
                {m.working.done} de {m.working.total}
              </span>
            )}
          </div>
          <progress value={m.working.total ? m.working.done / m.working.total : undefined} max={1} aria-label="Avance del estudio de otros mercados" />
        </div>
      )}
      {!st ? (
        !m.working && <p className="hint">{m.nextAt ? "Se estudia solo, después de las opciones, y se repite cada semana." : "Aún no se ha medido. Pulsa Estudiar; tarda varios minutos."}</p>
      ) : (
        <>
          <p>
            <strong>{st.passed ? (st.passed === 1 ? "Una regla pasó el examen." : st.passed + " reglas pasaron el examen.") : "Ninguna regla pasó el examen después de costos."}</strong> Se midieron {st.tested.toLocaleString("es-CO")} combinaciones. Medido {ago(st.at)}.{m.nextAt && !m.working ? " Próximo: " + dt(m.nextAt) + "." : ""}
          </p>
          <div className="scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Grupo</th>
                  <th>Desde</th>
                  <th className="right">Entrar y salir</th>
                  <th className="right">Mantener un año</th>
                  <th className="right">Antes de costos</th>
                  <th className="right">Después</th>
                </tr>
              </thead>
              <tbody>
                {st.groups.map((g) => (
                  <tr key={g.group}>
                    <td title={g.markets.join(", ")}>
                      {GROUP_LABEL[g.group]}
                      <p className="hint">{g.markets.length} mercados</p>
                    </td>
                    <td className="num">{new Date(g.from * 1000).getFullYear()}</td>
                    <td className="num right">{pct(g.spread, 3)}</td>
                    <td className="num right">{pct(g.yearly)}</td>
                    <td className={"num right c-" + (tone(g.gross) ?? "mute")}>{plus(g.gross, 3)}</td>
                    <td className={"num right c-" + (tone(g.net) ?? "mute")}>{plus(g.net, 3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint">Las dos últimas columnas son la media por operación de todas las reglas, sobre lo invertido y sin apalancamiento.</p>
          {!!st.best.length && (
            <div className="scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Mejores reglas</th>
                    <th className="right">Ajuste</th>
                    <th className="right">Comprobación</th>
                    <th className="right">Final</th>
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
                        <p className="hint">
                          {GROUP_LABEL[c.group]}, hasta {lasts(c.rule)}
                        </p>
                      </td>
                      <Part s={c.fit} />
                      <Part s={c.check} />
                      <Part s={c.final} />
                      <td>{c.passed ? <Tag tone="up">Pasó</Tag> : <Tag>Descartada</Tag>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="hint">Usa los costos de hoy también para el pasado, no cuenta dividendos y mide las acciones que hoy existen: el resultado real sería algo peor.</p>
        </>
      )}
      {seen && (
        <Dialog title={STRATEGIES[seen.rule.kind].name + " en " + GROUP_LABEL[seen.group]} onClose={() => setSeen(null)}>
          <div className="stack pad">
            <p>{STRATEGIES[seen.rule.kind].about}</p>
            <p className="hint">
              {STRATEGIES[seen.rule.kind].params.map((p) => p.label + " " + seen.rule.params[p.key]).join(", ")}. Velas de {tfLabel(seen.rule.timeframe)}, dura hasta {lasts(seen.rule)} o hasta tocar su salida de protección.
            </p>
            <p>{seen.verdict}</p>
            <Strength got={seen.strength} need={seen.need} />
          </div>
        </Dialog>
      )}
    </Card>
  );
}
const Part = ({ s }: { s: MarketSegment }) => (
  <td className="right nowrap">
    <span className={"num c-" + (tone(s.perTrade) ?? "mute")}>{plus(s.perTrade)}</span>
    <p className="hint num">{s.trades} op.</p>
  </td>
);
