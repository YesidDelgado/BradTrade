import { Copy, History, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { defaults, KINDS, STRATEGIES } from "../../../shared/strategies.ts";
import { MODE_LABEL, OPTION_KINDS, tfLabel, TIMEFRAMES, type BacktestResult, type OptionKind, type Performance, type Strategy, type StrategyInput, type StrategyKind, type StrategyVersion, type Timeframe } from "../../../shared/types.ts";
import { api, post, put, useApi, useAppState } from "../api.ts";
import { dt, pct, signed, tone } from "../format.ts";
import { go } from "../nav.ts";
import { MultiPick, useInstruments } from "../pickers.tsx";
import { ActionButton, Banner, Button, Dialog, errText, Field, Num, Page, Switch, Tag, useToast, Wait } from "../ui.tsx";

const BLANK = (): StrategyInput => ({ name: "", kind: "medias", params: defaults("medias"), timeframe: 300, instruments: [], direction: "ambas", minConfirm: 2, holdCandles: 3, mode: "binary" });
export const paramText = (s: Pick<StrategyInput, "kind" | "params">) => STRATEGIES[s.kind].params.map((p) => p.label + " " + s.params[p.key]).join(", ");

export function Estrategias() {
  const app = useAppState();
  const r = useApi<Strategy[]>("/api/estrategias", "estrategias");
  const tests = useApi<BacktestResult[]>("/api/pruebas").data ?? [];
  const demo = useApi<Performance>("/api/rendimiento?env=demo", "ordenes").data;
  const [editing, setEditing] = useState<{ id: number | null; data: StrategyInput; realVersion: number | null } | null>(null);
  const [versions, setVersions] = useState<Strategy | null>(null);
  const [removing, setRemoving] = useState<Strategy | null>(null);
  const toast = useToast();
  const set = (s: Strategy, env: "demo" | "real", on: boolean) => void post("/api/estrategias/" + s.id + "/activar", { env, on }).catch((e: unknown) => toast(errText(e), "error"));
  return (
    <Page
      title="Estrategias"
      note="La misma regla sirve para la prueba histórica y para operar. Cada edición crea una versión; REAL solo usa la que tú autorices. Ninguna ha demostrado ganar."
      actions={
        <Button kind="primary" icon={<Plus />} onClick={() => setEditing({ id: null, data: BLANK(), realVersion: null })}>
          Nueva estrategia
        </Button>
      }
    >
      <Wait r={r} />
      {app.lab.on && <Banner tone="info">El laboratorio está encendido y maneja el robot en DEMO. Si activas aquí una estrategia tuya, operará al mismo tiempo.</Banner>}
      <div className="card">
        <div className="scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Estrategia</th>
                <th>Velas y duración</th>
                <th>Modalidad</th>
                <th className="right" title="Última prueba histórica, en el tramo que no se usó para ajustar">
                  Fuera de muestra
                </th>
                <th className="right">En DEMO</th>
                <th>DEMO</th>
                <th>REAL</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {r.data?.map((s) => {
                const t = tests.find((x) => x.strategyId === s.id && x.strategyVersion === s.version);
                const d = demo?.byStrategy.find((x) => x.label === s.name)?.metrics;
                return (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.name}</strong> <span className="hint">v{s.version}</span> {s.origin === "laboratorio" && <Tag title="La maneja el laboratorio. Si la editas o la apagas, deja de medirla.">Laboratorio</Tag>}
                      <p className="hint">{paramText(s)}</p>
                    </td>
                    <td className="nowrap">
                      {tfLabel(s.timeframe)}, {(s.timeframe * s.holdCandles) / 60} min
                    </td>
                    <td>{MODE_LABEL[s.mode]}</td>
                    <td className="right">
                      {t ? (
                        <button type="button" className="link num" onClick={() => go("pruebas?id=" + t.id)}>
                          {pct(t.outSample.winRate)} de {t.outSample.trades}
                        </button>
                      ) : (
                        <button type="button" className="link" onClick={() => go("pruebas?estrategia=" + s.id)}>
                          Probar
                        </button>
                      )}
                    </td>
                    <td className={"num right c-" + (tone(d?.net) ?? "mute")}>{d ? signed(d.net) + " en " + d.trades : "—"}</td>
                    <td>
                      <Switch checked={s.activeDemo} onChange={(on) => set(s, "demo", on)} label="" name={"Activar " + s.name + " en DEMO"} />
                    </td>
                    <td>{s.realVersion ? <Switch checked={s.activeReal} onChange={(on) => set(s, "real", on)} label={"v" + s.realVersion} name={"Activar " + s.name + " en REAL"} /> : <span className="hint">Sin autorizar</span>}</td>
                    <td>
                      <div className="row end">
                        <Button kind="ghost" icon={<Pencil />} aria-label={"Editar " + s.name} title="Editar" onClick={() => setEditing({ id: s.id, data: s, realVersion: s.realVersion })} />
                        <Button kind="ghost" icon={<History />} aria-label={"Versiones de " + s.name} title="Versiones y REAL" onClick={() => setVersions(s)} />
                        <ActionButton kind="ghost" icon={<Copy />} aria-label={"Duplicar " + s.name} title="Duplicar" action={() => post("/api/estrategias/" + s.id + "/duplicar")} />
                        <Button kind="ghost" icon={<Trash2 />} aria-label={"Eliminar " + s.name} title="Eliminar" onClick={() => setRemoving(s)} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {r.data?.length === 0 && <p className="hint pad">{app.lab.on ? "No tienes estrategias. El laboratorio agregará aquí las que pasen su examen." : "No tienes estrategias. Crea una o enciende el laboratorio."}</p>}
        </div>
      </div>
      {editing && <Editor {...editing} onClose={() => setEditing(null)} />}
      {versions && <Versions s={r.data?.find((x) => x.id === versions.id) ?? versions} onClose={() => setVersions(null)} />}
      {removing && (
        <Dialog title={"Eliminar " + removing.name} onClose={() => setRemoving(null)}>
          <div className="stack pad">
            <p>Deja de aparecer y de operar. Su historial de operaciones y pruebas se conserva.</p>
            <div className="row end">
              <Button onClick={() => setRemoving(null)}>Cancelar</Button>
              <ActionButton kind="danger" action={() => api("DELETE", "/api/estrategias/" + removing.id).then(() => setRemoving(null))}>
                Eliminar
              </ActionButton>
            </div>
          </div>
        </Dialog>
      )}
    </Page>
  );
}

function Editor({ id, data, realVersion, onClose }: { id: number | null; data: StrategyInput; realVersion: number | null; onClose(): void }) {
  const [s, setS] = useState<StrategyInput>(() => ({ name: data.name, kind: data.kind, params: { ...data.params }, timeframe: data.timeframe, instruments: data.instruments, direction: data.direction, minConfirm: data.minConfirm, holdCandles: data.holdCandles, mode: data.mode }));
  const instruments = useInstruments().data ?? [];
  const durations = useApi<Record<OptionKind, number[]>>("/api/ordenes/duraciones").data?.[s.mode] ?? [];
  const minutes = (s.timeframe * s.holdCandles) / 60;
  const up = (p: Partial<StrategyInput>) => setS((x) => ({ ...x, ...p }));
  const def = STRATEGIES[s.kind];
  const extra = s.instruments.filter((x) => !instruments.some((i) => i.id === x)).map((x) => ({ id: x, label: x }));
  return (
    <Dialog title={id ? "Editar " + data.name : "Nueva estrategia"} wide onClose={onClose}>
      <div className="stack pad">
        {realVersion && <Banner>REAL sigue con la versión {realVersion} hasta que autorices otra.</Banner>}
        <div className="form">
          <Field label="Nombre">
            <input value={s.name} maxLength={80} onChange={(e) => up({ name: e.target.value })} />
          </Field>
          <Field label="Regla de entrada" hint={def.about}>
            <select value={s.kind} disabled={id !== null} onChange={(e) => up({ kind: e.target.value as StrategyKind, params: defaults(e.target.value as StrategyKind) })}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {STRATEGIES[k].name}
                </option>
              ))}
            </select>
          </Field>
          {def.params.map((p) => (
            <Field key={s.kind + p.key} label={p.label} hint={"De " + p.min + " a " + p.max}>
              <Num value={s.params[p.key]} min={p.min} max={p.max} step={p.step} onChange={(v) => up({ params: { ...s.params, [p.key]: v } })} />
            </Field>
          ))}
        </div>
        <div className="form">
          <Field label="Temporalidad">
            <select value={s.timeframe} onChange={(e) => up({ timeframe: Number(e.target.value) as Timeframe })}>
              {TIMEFRAMES.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Modalidad">
            <select value={s.mode} onChange={(e) => up({ mode: e.target.value as OptionKind })}>
              {OPTION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {MODE_LABEL[k]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Salida: velas que dura" hint={<span className={durations.length && !durations.includes(minutes) ? "c-warn" : ""}>{minutes} min. Admite {durations.join(", ")} min</span>}>
            <Num value={s.holdCandles} min={1} max={60} onChange={(v) => up({ holdCandles: Math.round(v) })} />
          </Field>
          <Field label="Dirección">
            <select value={s.direction} onChange={(e) => up({ direction: e.target.value as StrategyInput["direction"] })}>
              <option value="ambas">Compra y venta</option>
              <option value="alza">Solo compra</option>
              <option value="baja">Solo venta</option>
            </select>
          </Field>
          <Field label="Confirmaciones mínimas" hint="De las 3 condiciones extra de la regla">
            <select value={s.minConfirm} onChange={(e) => up({ minConfirm: Number(e.target.value) })}>
              {[0, 1, 2, 3].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="field">
          <span className="field-label">Instrumentos</span>
          <MultiPick items={[...extra, ...instruments.map((i) => ({ id: i.id, label: i.name }))]} value={s.instruments} onChange={(v) => up({ instruments: v })} empty="Todos los abiertos" />
        </div>
        <div className="row end">
          <Button onClick={onClose}>Cancelar</Button>
          <ActionButton kind="primary" disabled={s.name.trim().length < 2} action={() => (id ? put("/api/estrategias/" + id, s) : post("/api/estrategias", s)).then(onClose)}>
            {id ? "Guardar versión nueva" : "Crear"}
          </ActionButton>
        </div>
      </div>
    </Dialog>
  );
}

function Versions({ s, onClose }: { s: Strategy; onClose(): void }) {
  const list = useApi<StrategyVersion[]>("/api/estrategias/" + s.id + "/versiones", "estrategias").data ?? [];
  return (
    <Dialog title={"Versiones de " + s.name} wide onClose={onClose}>
      <div className="stack pad">
        <p className="hint">Autorizar una versión no la activa: solo permite usarla en REAL.</p>
        <ul className="list">
          {list.map((v) => (
            <li key={v.version}>
              <span className="num">v{v.version}</span>
              <div className="grow">
                {v.note} <span className="hint">{dt(v.createdAt)}</span>
                <p className="hint">{paramText(v.data) + ". Velas de " + tfLabel(v.data.timeframe) + ", dura " + v.data.holdCandles}</p>
              </div>
              {s.realVersion === v.version ? (
                <Tag tone="down">Autorizada en REAL</Tag>
              ) : (
                <ActionButton action={() => post("/api/estrategias/" + s.id + "/autorizar", { version: v.version })}>Autorizar para REAL</ActionButton>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
