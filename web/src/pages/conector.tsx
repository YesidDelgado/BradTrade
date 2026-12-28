import { ExternalLink, RefreshCw, Stethoscope, Unplug } from "lucide-react";
import { useState } from "react";
import type { BrokerState, Env } from "../../../shared/types.ts";
import { post, useApi, useAppState } from "../api.ts";
import { ago, dt, envName, n } from "../format.ts";
import { useRoute } from "../nav.ts";
import { ActionButton, Banner, Button, Card, CheckList, Dialog, Field, Loading, Page, Segmented, Tag, type Tone } from "../ui.tsx";

const STATE: Record<BrokerState, [string, Tone]> = { "sin-conectar": ["Sin conectar", "mute"], conectando: ["Conectando", "warn"], conectado: ["Conectado", "up"], reconectando: ["Reconectando", "warn"], vencida: ["Sesión vencida", "down"], error: ["Error", "down"] };
const EVENT: Record<string, string> = { conectado: "Conectado", caida: "Se cayó la conexión", vencida: "Sesión vencida", identidad: "Otra cuenta" };

export function Conector() {
  const s = useAppState();
  const { query } = useRoute();
  const [env, setEnv] = useState<Env>(query.get("cuenta") === "real" ? "real" : query.get("cuenta") === "demo" ? "demo" : s.env);
  const b = s.brokers[env];
  const sessions = useApi<{ event: string; detail: string; at: string }[]>("/api/iq/" + env + "/sesiones", "estado").data ?? [];
  const [diag, setDiag] = useState<{ env: Env; list: { label: string; ok: boolean; detail: string; ms: number }[] } | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const [leave, setLeave] = useState(false);
  const base = "/api/iq/" + env;
  return (
    <Page title="Conector IQ Option" note="Usa tu propia sesión de IQ Option. BradTrade no ve ni guarda tu contraseña, y la sesión queda cifrada en este equipo." actions={<Segmented label="Cuenta" value={env} onChange={setEnv} options={[["demo", "DEMO"], ["real", "REAL"]]} />}>
      <div className="cols two">
        <Card title={"Conexión " + envName(env)} action={<Tag tone={STATE[b.state][1]}>{STATE[b.state][0]}</Tag>}>
          {b.message && <Banner tone="warn">{b.message}</Banner>}
          {b.login.running ? (
            <>
              <Loading label="Esperando tu inicio de sesión" />
              <p>{b.login.message}</p>
              <div>
                <ActionButton action={() => post(base + "/ventana/cancelar")}>Cancelar</ActionButton>
              </div>
            </>
          ) : (
            <>
              {b.login.message && <Banner tone="bad">{b.login.message}</Banner>}
              {b.savedAt && (
                <dl className="kv">
                  <dt>Titular</dt>
                  <dd>{b.user ? b.user.name + " " + b.user.idMask : "—"}</dd>
                  <dt>Saldo</dt>
                  <dd className="num">{b.balance === null ? "—" : n(b.balance) + " " + (b.currency ?? "")}</dd>
                  <dt>Tipo de cuenta</dt>
                  <dd>{b.accountVerified ? envName(env) + " comprobado" : "Sin comprobar"}</dd>
                  <dt>Latencia</dt>
                  <dd className="num">{b.latencyMs === null ? "—" : b.latencyMs + " ms"}</dd>
                  <dt>Sesión guardada</dt>
                  <dd>{ago(b.savedAt)}</dd>
                  <dt>Reconexiones</dt>
                  <dd className="num">{b.reconnects}</dd>
                </dl>
              )}
              <div className="row wrap">
                <ActionButton kind={b.state === "conectado" ? "plain" : "primary"} icon={<ExternalLink />} action={() => post(base + "/ventana")}>
                  {b.savedAt ? "Iniciar sesión de nuevo" : "Iniciar sesión"}
                </ActionButton>
                <Button onClick={() => setPaste("")}>Pegar sesión</Button>
                {b.savedAt && (
                  <>
                    <ActionButton icon={<RefreshCw />} action={() => post(base + "/reconectar")}>
                      Reconectar
                    </ActionButton>
                    <Button kind="danger" icon={<Unplug />} onClick={() => setLeave(true)}>
                      Desconectar
                    </Button>
                  </>
                )}
              </div>
              <p className="hint">Se abre una ventana de Chrome o Edge con un perfil aparte. Si Google no te deja entrar allí, usa correo y contraseña o pega la sesión.</p>
            </>
          )}
        </Card>
        <Card title="Comprobar la conexión" note="Prueba en vivo cada lectura que usa BradTrade. No envía órdenes." action={<ActionButton icon={<Stethoscope />} disabled={b.state !== "conectado"} action={async () => setDiag({ env, list: await post(base + "/diagnostico") })}>Comprobar</ActionButton>}>
          {diag?.env === env ? <CheckList items={diag.list.map((x) => ({ ...x, detail: x.detail + " (" + x.ms + " ms)" }))} /> : <p className="hint">{b.state === "conectado" ? "Hazlo al menos una vez antes de operar: IQ Option puede cambiar sus mensajes sin aviso." : "Conecta la cuenta para poder comprobarla."}</p>}
        </Card>
      </div>
      <div className="cols two">
        <Card title="Antes de conectar">
          <ul className="list">
            <li>IQ Option no ofrece una API pública. BradTrade usa la misma conexión que su página web, y puede dejar de funcionar si la cambian.</li>
            <li>Sus términos (cláusula 4.7) dicen que un robot externo se usa bajo tu propio riesgo. También sancionan el abuso de la plataforma y operar con VPN o desde otro país.</li>
            <li>Tu cuenta es tu responsabilidad. Empieza en DEMO y revisa los términos vigentes en su sitio.</li>
          </ul>
        </Card>
        <Card title="Registro de la sesión">
          {sessions.length ? (
            <ul className="list">
              {sessions.slice(0, 10).map((x, i) => (
                <li key={i}>
                  <span className="num c-mute">{dt(x.at)}</span>
                  <span>{EVENT[x.event] ?? x.event}</span>
                  <span className="hint grow">{x.detail}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">Sin conexiones todavía.</p>
          )}
        </Card>
      </div>
      {paste !== null && (
        <Dialog title={"Pegar sesión " + envName(env)} onClose={() => setPaste(null)}>
          <div className="stack pad">
            <p>Pega el valor de la cookie ssid de tu propia sesión en iqoption.com, o la cabecera Cookie completa. BradTrade guarda solo ssid, cifrado.</p>
            <Field label="Sesión" hint="Quien tenga este valor entra a tu cuenta. No lo compartas.">
              <input type="password" autoComplete="off" spellCheck={false} value={paste} onChange={(e) => setPaste(e.target.value)} />
            </Field>
            <div className="row end">
              <ActionButton kind="primary" disabled={!paste.trim()} action={() => post(base + "/pegar", { text: paste }).then(() => setPaste(null))}>
                Comprobar y guardar
              </ActionButton>
            </div>
          </div>
        </Dialog>
      )}
      {leave && (
        <Dialog title={"Desconectar " + envName(env)} onClose={() => setLeave(false)}>
          <div className="stack pad">
            <p>Se borran de este equipo la sesión y el perfil del navegador. Tu historial se conserva.</p>
            <div className="row end">
              <Button onClick={() => setLeave(false)}>Cancelar</Button>
              <ActionButton kind="danger" action={() => post(base + "/desconectar").then(() => setLeave(false))}>
                Desconectar
              </ActionButton>
            </div>
          </div>
        </Dialog>
      )}
    </Page>
  );
}
