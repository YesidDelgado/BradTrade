import { Play, Send, Settings2 } from "lucide-react";
import { useState } from "react";
import { EFFORTS, type AgentConfig, type AgentInfo, type AiRun, type AiState, type Effort, type ToolId } from "../../../shared/types.ts";
import { post, put, useApi, useAppState } from "../api.ts";
import { ago, n } from "../format.ts";
import { go } from "../nav.ts";
import { ActionButton, Banner, Button, Card, Dialog, Field, Markdown, Num, Page, Switch, Tag, useToast, Wait } from "../ui.tsx";
import { RunDialog } from "./ia.tsx";

const TOOL: Record<ToolId, string> = { escaner: "Leer el escáner", instrumento: "Leer un instrumento", noticias: "Leer noticias", calendario: "Leer el calendario", estrategias: "Leer estrategias", pruebas: "Leer pruebas históricas", riesgo: "Leer límites y uso", operaciones: "Leer operaciones", rendimiento: "Leer rendimiento", proponer: "Proponer una operación (siempre la apruebas tú)" };

export function Agentes() {
  const s = useAppState();
  const r = useApi<AgentInfo[]>("/api/agentes", "ia");
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<{ agent: string; how: string; run: AiRun } | null>(null);
  const [editing, setEditing] = useState<AgentInfo | null>(null);
  const [run, setRun] = useState<AiRun | null>(null);
  const name = (id: string) => r.data?.find((a) => a.id === id)?.name ?? id;
  return (
    <Page title="Preguntar a la IA" note="Leen datos ya calculados por BradTrade y los explican. Ninguno ve tus claves, cambia límites ni envía órdenes.">
      {!s.ai.ready && <Banner action={<Button onClick={() => go("ia")}>Conectar una IA</Button>}>Los agentes necesitan un proveedor de IA. El robot funciona sin ellos.</Banner>}
      <Card title="Preguntar" note="El supervisor elige qué agente responde.">
        <textarea aria-label="Pregunta" placeholder="Por ejemplo: ¿qué instrumentos tienen la tendencia más clara ahora?" value={q} maxLength={2000} onChange={(e) => setQ(e.target.value)} />
        <div className="row end">
          <ActionButton kind="primary" icon={<Send />} disabled={q.trim().length < 3 || !s.ai.ready} action={async () => setAnswer(await post("/api/agentes/preguntar", { question: q }))}>
            Preguntar
          </ActionButton>
        </div>
        {answer && (
          <div className="stack">
            <p className="hint">
              Respondió {name(answer.agent)}, {answer.how}. {answer.run.model}, {n(answer.run.ms / 1000, 1)} s.
            </p>
            <Markdown text={answer.run.output} />
          </div>
        )}
      </Card>
      <Wait r={r} />
      <div className="card">
        <div className="scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Agente</th>
                <th>Modelo</th>
                <th>Frecuencia</th>
                <th className="right">Prioridad</th>
                <th>Última respuesta</th>
                <th className="right">Tokens</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {r.data?.map((a) => (
                <tr key={a.id}>
                  <td>
                    <strong>{a.name}</strong> {a.running ? <Tag tone="info">Trabajando</Tag> : !a.config.enabled ? <Tag>Apagado</Tag> : null}
                    <p className="hint">{a.role}</p>
                  </td>
                  <td>{a.config.model ?? (a.config.provider ? "Asignado: " + a.config.provider : "Automático")}</td>
                  <td>{a.id === "supervisor" ? "Al preguntar" : a.config.everyMinutes ? "Cada " + a.config.everyMinutes + " min" : "Solo cuando lo pides"}</td>
                  <td className="num right">{a.config.priority}</td>
                  <td>
                    {a.lastRun ? (
                      <button type="button" className="link" onClick={() => setRun(a.lastRun)}>
                        {a.lastRun.ok ? "Ver" : "Falló"}, {ago(a.lastRun.at)}
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="num right">{a.lastRun ? n(a.lastRun.tokensIn + a.lastRun.tokensOut, 0) : "—"}</td>
                  <td>
                    <div className="row end">
                      {a.id !== "supervisor" && (
                        <ActionButton icon={<Play />} disabled={!a.config.enabled || !s.ai.ready || a.running} action={async () => setRun(await post<AiRun>("/api/agentes/" + a.id + "/ejecutar"))}>
                          Pedir informe
                        </ActionButton>
                      )}
                      <Button kind="ghost" icon={<Settings2 />} aria-label={"Configurar " + a.name} title="Configurar" onClick={() => setEditing(a)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {editing && <Config a={editing} onClose={() => setEditing(null)} />}
      {run && <RunDialog r={run} onClose={() => setRun(null)} />}
    </Page>
  );
}

function Config({ a, onClose }: { a: AgentInfo; onClose(): void }) {
  const [c, setC] = useState<AgentConfig>(a.config);
  const ai = useApi<AiState>("/api/ia", "ia").data;
  const toast = useToast();
  const up = (p: Partial<AgentConfig>) => setC({ ...c, ...p });
  const p = ai?.providers.find((x) => x.id === c.provider);
  return (
    <Dialog title={a.name} onClose={onClose}>
      <div className="stack pad">
        <Switch checked={c.enabled} onChange={(enabled) => up({ enabled })} label="Encendido" hint={a.role} />
        <div className="form">
          <Field label="Proveedor">
            <select value={c.provider ?? ""} onChange={(e) => up({ provider: e.target.value || null, model: null })}>
              <option value="">Automático</option>
              {ai?.providers.filter((x) => x.ready || x.id === c.provider).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
          {c.provider && (
            <Field label="Modelo" hint="Vacío: BradTrade elige entre los dos del proveedor">
              <input list="modelos-agente" value={c.model ?? ""} onChange={(e) => up({ model: e.target.value || null })} />
              <datalist id="modelos-agente">
                {[p?.fast, p?.strong].filter((x) => !!x).map((x) => (
                  <option key={x} value={x!} />
                ))}
              </datalist>
            </Field>
          )}
          <Field label="Razonamiento">
            <select value={c.effort} onChange={(e) => up({ effort: e.target.value as Effort })}>
              {EFFORTS.map(([k, t]) => (
                <option key={k} value={k}>
                  {t}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Prioridad" hint="De 1 a 10. Atiende primero la más alta">
            <Num value={c.priority} min={1} max={10} onChange={(v) => up({ priority: Math.round(v) })} />
          </Field>
          {a.id !== "supervisor" && (
            <Field label="Informe automático cada (min)" hint="0 = nunca. Cada informe consume tokens">
              <Num value={c.everyMinutes} min={0} max={1440} onChange={(v) => up({ everyMinutes: Math.round(v) })} />
            </Field>
          )}
        </div>
        {!!a.allowed.length && (
          <div className="field">
            <span className="field-label">Herramientas permitidas</span>
            {a.allowed.map((t) => (
              <label key={t} className="row">
                <input type="checkbox" checked={c.tools.includes(t)} onChange={(e) => up({ tools: e.target.checked ? [...c.tools, t] : c.tools.filter((x) => x !== t) })} />
                {TOOL[t]}
              </label>
            ))}
          </div>
        )}
        <div className="row end">
          <Button onClick={onClose}>Cancelar</Button>
          <ActionButton
            kind="primary"
            action={() =>
              put("/api/agentes/" + a.id, c).then(() => {
                toast(a.name + " guardado.");
                onClose();
              })
            }
          >
            Guardar
          </ActionButton>
        </div>
      </div>
    </Dialog>
  );
}
