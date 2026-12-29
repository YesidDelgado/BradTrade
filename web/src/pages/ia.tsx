import { useState } from "react";
import { EFFORTS, type AiConfig, type AiRun, type AiState, type Effort, type ModelRef, type ProviderInfo } from "../../../shared/types.ts";
import { api, post, put, useApi } from "../api.ts";
import { dt, n } from "../format.ts";
import { ActionButton, Banner, Button, Card, Dialog, Field, Loading, Markdown, Num, Out, Page, Segmented, Tag, useToast, Wait } from "../ui.tsx";

const cost = (v: number | null) => (v === null ? "Sin precio" : "USD " + n(v, v < 1 ? 4 : 2));

export function Ia() {
  const r = useApi<AiState>("/api/ia", "ia");
  const runs = useApi<AiRun[]>("/api/ia/historial", "ia").data ?? [];
  const [id, setId] = useState<string | null>(null);
  const [run, setRun] = useState<AiRun | null>(null);
  const d = r.data;
  const open = d?.providers.find((p) => p.id === id);
  return (
    <Page title="Inteligencia artificial" note="La IA opina, resume y puede vetar. No calcula indicadores ni envía órdenes: sin ella, el robot sigue igual. Tus claves quedan cifradas en este equipo.">
      <Wait r={r} />
      {d && (
        <>
          <Routing key={JSON.stringify(d.config)} d={d} />
          <Card title="Proveedores">
            <div className="scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Proveedor</th>
                    <th>Modelo ágil</th>
                    <th>Modelo potente</th>
                    <th>Razonamiento</th>
                    <th className="right">Demora</th>
                    <th>Estado</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {d.providers.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.name}</strong> <span className="hint">{p.hint}</span>
                      </td>
                      <td>{p.fast ?? "—"}</td>
                      <td>{p.strong ?? "—"}</td>
                      <td>{EFFORTS.find(([k]) => k === p.effort)![1]}</td>
                      <td className="num right">{p.latencyMs === null ? "—" : n(p.latencyMs / 1000, 1) + " s"}</td>
                      <td>{p.lastError ? <Tag tone="down" title={p.lastError}>Falló</Tag> : p.ready ? <Tag tone="up">Listo</Tag> : p.hasKey ? <Tag tone="warn">Falta el modelo</Tag> : <Tag>Sin conectar</Tag>}</td>
                      <td>
                        <div className="row end">
                          {p.ready && <TestButton id={p.id} />}
                          <Button onClick={() => setId(p.id)}>{p.ready || p.hasKey ? "Configurar" : "Conectar"}</Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <div className="cols two">
            <Card title="Consumo" note="Últimos 14 días. El costo sale del precio que escribas en cada proveedor.">
              {d.usage.length ? (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Día</th>
                      <th className="right">Solicitudes</th>
                      <th className="right">Tokens de entrada</th>
                      <th className="right">De salida</th>
                      <th className="right">Costo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.usage.map((u) => (
                      <tr key={u.day}>
                        <td className="num">{u.day}</td>
                        <td className="num right">{u.requests}</td>
                        <td className="num right">{n(u.tokensIn, 0)}</td>
                        <td className="num right">{n(u.tokensOut, 0)}</td>
                        <td className="num right">{cost(u.cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="hint">Sin consumo todavía.</p>
              )}
            </Card>
            <Card title="Historial de solicitudes">
              {runs.length ? (
                <ul className="list">
                  {runs.slice(0, 12).map((x) => (
                    <li key={x.id}>
                      <span className="num c-mute nowrap">{dt(x.at)}</span>
                      <button type="button" className="link grow" onClick={() => setRun(x)}>
                        {x.task}
                      </button>
                      <span className="hint">{x.model}</span>
                      {x.ok ? <Tag tone="up">Bien</Tag> : <Tag tone="down">Falló</Tag>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hint">Aquí verás qué se pidió, a qué modelo y por qué se eligió.</p>
              )}
            </Card>
          </div>
        </>
      )}
      {open && <Provider p={open} onClose={() => setId(null)} />}
      {run && <RunDialog r={run} onClose={() => setRun(null)} />}
    </Page>
  );
}

function TestButton({ id }: { id: string }) {
  const toast = useToast();
  return (
    <ActionButton
      action={async () => {
        const t = await post<{ ok: boolean; tools: boolean; message: string }>("/api/ia/" + id + "/probar");
        toast(t.message, !t.ok ? "error" : t.tools ? "ok" : "aviso");
      }}
    >
      Probar
    </ActionButton>
  );
}

export function RunDialog({ r, onClose }: { r: AiRun; onClose(): void }) {
  return (
    <Dialog title={r.task} wide onClose={onClose}>
      <div className="stack pad">
        <p className="hint">
          {r.provider}, {r.model}. {r.why}. Razonamiento {(EFFORTS.find(([k]) => k === r.effort)?.[1] ?? r.effort).toLowerCase()}. {n(r.ms / 1000, 1)} s, {n(r.tokensIn, 0)} tokens de entrada y {n(r.tokensOut, 0)} de salida. {cost(r.cost)}.
        </p>
        {r.error ? <Banner tone="bad">{r.error}</Banner> : r.output ? <Markdown text={r.output} /> : <p className="hint">Respondió solo con una decisión, sin texto.</p>}
      </div>
    </Dialog>
  );
}

function Routing({ d }: { d: AiState }) {
  const [c, setC] = useState<AiConfig>(d.config);
  const toast = useToast();
  const ready = d.providers.filter((p) => p.ready);
  const options = ready.flatMap((p) => [...new Set([p.fast, p.strong])].filter((m) => m !== null).map((m) => ({ v: p.id + "|" + m, t: p.name + ": " + m })));
  const pick = (key: "primary" | "fallback", label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <select
        value={c[key] ? c[key].provider + "|" + c[key].model : ""}
        onChange={(e) => {
          const [provider, ...m] = e.target.value.split("|");
          setC({ ...c, [key]: provider ? ({ provider, model: m.join("|") } satisfies ModelRef) : null });
        }}
      >
        <option value="">Ninguno</option>
        {options.map((o) => (
          <option key={o.v} value={o.v}>
            {o.t}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <Card title="Quién responde" note={c.routing === "automatico" ? "Elige por dificultad de la tarea, fallas recientes, demora y precio. Las tareas cortas van al modelo ágil y los análisis al potente." : "Usa siempre el principal. El alternativo entra solo si falla."}>
      <div className="row wrap">
        <Segmented label="Enrutamiento" value={c.routing} onChange={(routing) => setC({ ...c, routing })} options={[["automatico", "Automático"], ["manual", "Manual"]]} />
      </div>
      <div className="form">
        {c.routing === "manual" && pick("primary", "Modelo principal", "Obligatorio en manual")}
        {pick("fallback", "Modelo alternativo", c.routing === "manual" ? "Si el principal falla" : "Si falla el que asignaste a un agente")}
      </div>
      <div>
        <ActionButton disabled={JSON.stringify(c) === JSON.stringify(d.config)} action={() => put("/api/ia/config", c).then(() => toast("Enrutamiento guardado."))}>
          Guardar
        </ActionButton>
      </div>
    </Card>
  );
}

function Provider({ p, onClose }: { p: ProviderInfo; onClose(): void }) {
  const [key, setKey] = useState("");
  const [f, setF] = useState({ fast: p.fast ?? "", strong: p.strong ?? "", url: p.baseUrl ?? "", effort: p.effort, maxTokens: p.maxTokens, priceIn: p.priceIn === null ? "" : String(p.priceIn), priceOut: p.priceOut === null ? "" : String(p.priceOut) });
  const can = !p.needsKey || p.hasKey;
  const models = useApi<string[]>(can && (!p.needsUrl || p.baseUrl) ? "/api/ia/" + p.id + "/modelos" : null, "ia");
  const toast = useToast();
  const up = (x: Partial<typeof f>) => setF({ ...f, ...x });
  const price = (v: string) => {
    const x = Number(v.replace(",", "."));
    return v.trim() && Number.isFinite(x) ? x : null;
  };
  const save = () => put("/api/ia/" + p.id, { ...(key.trim() ? { key } : {}), ...(p.needsUrl || p.local ? { url: f.url } : {}), fast: f.fast || null, strong: f.strong || null, effort: f.effort, maxTokens: f.maxTokens, priceIn: price(f.priceIn), priceOut: price(f.priceOut) });
  return (
    <Dialog title={p.name} wide onClose={onClose}>
      <div className="stack pad">
        {p.lastError && <Banner tone="bad">{p.lastError}</Banner>}
        <div className="form">
          {(p.needsUrl || p.local) && (
            <Field label="Dirección del servicio" hint="Termina en /v1 en la mayoría">
              <input value={f.url} placeholder="https://" onChange={(e) => up({ url: e.target.value })} />
            </Field>
          )}
          {!p.local && (
            <Field label="Clave" hint={p.hasKey ? "Ya hay una guardada. Escribe otra para cambiarla." : p.keyUrl ? <Out href={p.keyUrl}>Obtener una clave</Out> : "Si el servicio la pide"}>
              <input type="password" autoComplete="off" spellCheck={false} value={key} placeholder={p.hasKey ? "••••••••" : ""} onChange={(e) => setKey(e.target.value)} />
            </Field>
          )}
        </div>
        {!can ? (
          <p className="hint">Guarda la clave para ver los modelos de tu cuenta.</p>
        ) : (
          <>
            {models.error && <Banner tone="warn">{models.error} Puedes escribir el nombre del modelo a mano.</Banner>}
            {models.loading && !models.data && !models.error && can && (!p.needsUrl || p.baseUrl) && <Loading label="Leyendo los modelos de tu cuenta" />}
            <datalist id="modelos">
              {models.data?.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <div className="form">
              <Field label="Modelo ágil" hint="Tareas cortas: elegir agente, vetar">
                <input list="modelos" value={f.fast} onChange={(e) => up({ fast: e.target.value })} />
              </Field>
              <Field label="Modelo potente" hint="Análisis y evaluación">
                <input list="modelos" value={f.strong} onChange={(e) => up({ strong: e.target.value })} />
              </Field>
              <Field label="Razonamiento" hint="Automático lo ajusta a la tarea">
                <select value={f.effort} onChange={(e) => up({ effort: e.target.value as Effort })}>
                  {EFFORTS.map(([k, t]) => (
                    <option key={k} value={k}>
                      {t}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Máximo de tokens por respuesta">
                <Num value={f.maxTokens} min={200} max={64000} onChange={(v) => up({ maxTokens: Math.round(v) })} />
              </Field>
              <Field label="Precio de entrada" hint="USD por millón de tokens. Opcional">
                <input inputMode="decimal" value={f.priceIn} onChange={(e) => up({ priceIn: e.target.value })} />
              </Field>
              <Field label="Precio de salida" hint="USD por millón de tokens. Opcional">
                <input inputMode="decimal" value={f.priceOut} onChange={(e) => up({ priceOut: e.target.value })} />
              </Field>
            </div>
          </>
        )}
        <div className="row end">
          {(p.hasKey || p.ready) && (
            <ActionButton kind="danger" action={() => api("DELETE", "/api/ia/" + p.id).then(onClose)}>
              Quitar
            </ActionButton>
          )}
          <span className="grow" />
          <ActionButton
            kind="primary"
            action={async () => {
              await save();
              setKey("");
              toast(p.name + " guardado.");
              if (can) onClose();
            }}
          >
            {can ? "Guardar" : "Guardar clave"}
          </ActionButton>
        </div>
      </div>
    </Dialog>
  );
}
