import { CheckCheck } from "lucide-react";
import { useState } from "react";
import { NOTICE_LABEL, type ChannelId, type ChannelState, type Notice, type NoticeKind, type SummaryConfig } from "../../../shared/types.ts";
import { api, post, put, useApi, useAppState } from "../api.ts";
import { ago, dt } from "../format.ts";
import { go } from "../nav.ts";
import { ActionButton, Banner, Button, Card, Dialog, Field, Page, Switch, Tag, useToast, Wait } from "../ui.tsx";

const KINDS = Object.keys(NOTICE_LABEL) as NoticeKind[];
const FIELD: Record<string, [string, string]> = { chatId: ["ID del chat", "Escríbele a tu bot y búscalo en getUpdates"], servidor: ["Servidor SMTP", "smtp.gmail.com, por ejemplo"], puerto: ["Puerto", "465 o 587"], usuario: ["Usuario", "Tu dirección de correo"], para: ["Enviar a", "A quién le llegan"] };
const SECRET: Record<ChannelId, [string, string]> = { telegram: ["Token del bot", "Te lo da @BotFather"], gchat: ["Webhook del espacio", "En el espacio: Aplicaciones e integraciones, Webhooks"], correo: ["Contraseña", "En Gmail, una contraseña de aplicación"] };

export function Avisos() {
  const s = useAppState();
  const r = useApi<Notice[]>("/api/avisos", "avisos");
  const channels = useApi<ChannelState[]>("/api/canales", "avisos");
  const [kind, setKind] = useState<NoticeKind | "">("");
  const [editing, setEditing] = useState<ChannelState | null>(null);
  const toast = useToast();
  const list = (r.data ?? []).filter((x) => !kind || x.kind === kind);
  return (
    <Page
      title="Avisos"
      actions={
        <ActionButton icon={<CheckCheck />} disabled={!s.counts.unread} action={() => post("/api/avisos/leidos")}>
          Marcar todo como leído
        </ActionButton>
      }
    >
      <Card title="Enviar también a" note="Los avisos siempre quedan aquí. Estos canales son opcionales y no reciben claves ni datos de tu sesión.">
        <ul className="list">
          {channels.data?.map((c) => (
            <li key={c.id}>
              <span className="grow">
                <strong>{c.name}</strong> <span className="hint">{c.lastError ?? c.commandsError ?? (c.lastOkAt ? "Último envío " + ago(c.lastOkAt) : c.ready ? c.kinds.length + " tipos de aviso" : "Sin configurar")}</span>
              </span>
              {c.lastError ? <Tag tone="down">Falló</Tag> : c.enabled && c.ready && c.commandsError ? <Tag tone="warn">Solo envía</Tag> : c.enabled && c.ready ? <Tag tone="up">Activo</Tag> : c.ready ? <Tag>Apagado</Tag> : null}
              {c.ready && (
                <ActionButton
                  action={() =>
                    post("/api/canales/" + c.id + "/probar")
                      .then(() => toast("Mensaje de prueba enviado a " + c.name + "."))
                      .finally(channels.reload)
                  }
                >
                  Probar
                </ActionButton>
              )}
              <Button onClick={() => setEditing(c)}>Configurar</Button>
            </li>
          ))}
        </ul>
      </Card>
      <Daily />
      <Wait r={r} />
      <div className="row"><select className="auto" aria-label="Tipo de aviso" value={kind} onChange={(e) => setKind(e.target.value as NoticeKind | "")}>
        <option value="">Todos los avisos</option>
        {KINDS.map((k) => (
          <option key={k} value={k}>
            {NOTICE_LABEL[k]}
          </option>
        ))}
      </select></div>
      <Card>
        {list.length ? (
          <table className="table">
            <tbody>
              {list.map((x) => (
                <tr key={x.id} className={x.read ? "" : "unread"}>
                  <td className="num" style={{ paddingLeft: 12 }}>
                    {dt(x.createdAt)}
                  </td>
                  <td>
                    {x.link ? (
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          if (!x.read) void post("/api/avisos/leidos", { id: x.id }).catch(() => undefined);
                          go(x.link!);
                        }}
                      >
                        {x.title}
                      </button>
                    ) : (
                      <strong>{x.title}</strong>
                    )}
                    {x.body && <p className="hint">{x.body}</p>}
                  </td>
                  <td className="right">{x.level !== "info" && <Tag tone={x.level === "critico" ? "down" : "warn"}>{x.level === "critico" ? "Crítico" : "Atención"}</Tag>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="hint">Sin avisos.</p>
        )}
      </Card>
      {editing && (
        <Channel
          c={editing}
          onClose={() => {
            setEditing(null);
            channels.reload();
          }}
        />
      )}
    </Page>
  );
}

function Daily() {
  const r = useApi<SummaryConfig>("/api/resumen");
  const [draft, setDraft] = useState<{ on: boolean; at: string } | null>(null);
  const toast = useToast();
  if (!r.data) return <Wait r={r} />;
  const c = draft ?? r.data;
  return (
    <Card
      title="Resumen diario"
      note="Qué estudió, si operó, cuánto ganó o perdió y, si no hizo nada, por qué. Llega aquí y a los canales que lo tengan marcado."
      action={<ActionButton action={() => post("/api/resumen/enviar").then(() => toast("Resumen enviado."))}>Enviar ahora</ActionButton>}
    >
      <div className="row wrap">
        <Switch checked={c.on} onChange={(on) => setDraft({ on, at: c.at })} label="Enviarlo cada día" />
        <input className="auto" type="time" aria-label="Hora del resumen" disabled={!c.on} value={c.at} onChange={(e) => e.target.value && setDraft({ on: c.on, at: e.target.value })} />
        <ActionButton
          disabled={!draft}
          action={() =>
            put("/api/resumen", { on: c.on, at: c.at }).then(() => {
              setDraft(null);
              r.reload();
              toast("Guardado.");
            })
          }
        >
          Guardar
        </ActionButton>
      </div>
    </Card>
  );
}

function Channel({ c, onClose }: { c: ChannelState; onClose(): void }) {
  const fields = { telegram: ["chatId"], gchat: [], correo: ["servidor", "puerto", "usuario", "para"] }[c.id];
  const [pub, setPub] = useState<Record<string, string>>(c.public);
  const [secret, setSecret] = useState("");
  const [enabled, setEnabled] = useState(c.enabled || !c.ready);
  const [kinds, setKinds] = useState(c.kinds);
  const [commands, setCommands] = useState(c.ready ? c.commands : true);
  return (
    <Dialog title={c.name} onClose={onClose}>
      <div className="stack pad">
        {c.lastError && <Banner tone="bad">{c.lastError}</Banner>}
        <Switch checked={enabled} onChange={setEnabled} label="Enviar avisos a este canal" />
        {c.id === "telegram" && <Switch checked={commands} onChange={setCommands} label="Atender lo que escribas al bot" hint="/estado, /resumen y /parar, solo desde tu chat privado. No puede operar ni rearmar." />}
        {c.commandsError && <Banner tone="warn">{c.commandsError}</Banner>}
        <Field label={SECRET[c.id][0]} hint={c.ready ? "Ya está guardado y cifrado. Escribe otro para cambiarlo." : SECRET[c.id][1]}>
          <input type="password" autoComplete="off" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
        <div className="form">
          {fields.map((f) => (
            <Field key={f} label={FIELD[f][0]} hint={FIELD[f][1]}>
              <input value={pub[f] ?? ""} onChange={(e) => setPub({ ...pub, [f]: e.target.value })} />
            </Field>
          ))}
        </div>
        <div className="field">
          <span className="field-label">Qué enviar</span>
          {KINDS.map((k) => (
            <label key={k} className="row">
              <input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setKinds(e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k))} />
              {NOTICE_LABEL[k]}
            </label>
          ))}
        </div>
        <div className="row">
          {c.ready && (
            <ActionButton kind="danger" action={() => api("DELETE", "/api/canales/" + c.id).then(onClose)}>
              Quitar
            </ActionButton>
          )}
          <span className="grow" />
          <Button onClick={onClose}>Cancelar</Button>
          <ActionButton kind="primary" action={() => put("/api/canales/" + c.id, { enabled, kinds, commands, public: Object.fromEntries(fields.map((f) => [f, pub[f] ?? ""])), ...(secret.trim() ? { secret } : {}) }).then(onClose)}>
            Guardar
          </ActionButton>
        </div>
      </div>
    </Dialog>
  );
}
