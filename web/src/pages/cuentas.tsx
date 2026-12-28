import { Lock, LockOpen } from "lucide-react";
import { useState } from "react";
import { MODE_LABEL, OPTION_KINDS, type Env } from "../../../shared/types.ts";
import { post, useAppState } from "../api.ts";
import { ago, dt, envName, n } from "../format.ts";
import { go } from "../nav.ts";
import { ActionButton, Banner, Button, Card, Page, PhraseDialog, Segmented, Tag, errText, useToast } from "../ui.tsx";

const PHRASE = "OPERAR EN REAL";

/** Cambio de entorno. Pasar a REAL siempre pide escribir la frase. */
export function EnvSwitch() {
  const s = useAppState();
  const [ask, setAsk] = useState(false);
  const toast = useToast();
  return (
    <div className="env-switch">
      <Segmented
        label="Cuenta activa"
        value={s.env}
        onChange={(env: Env) => {
          if (env === s.env) return;
          if (env === "real") setAsk(true);
          else void post("/api/cuenta/entorno", { env }).catch((e: unknown) => toast(errText(e), "error"));
        }}
        options={[["demo", "DEMO"], ["real", "REAL"]]}
      />
      {ask && (
        <PhraseDialog title="Cambiar a la cuenta REAL" phrase={PHRASE} onClose={() => setAsk(false)} action={(confirm) => post("/api/cuenta/entorno", { env: "real", confirm })}>
          <p>Vas a ver el saldo, los límites y las operaciones de tu dinero real. El robot de DEMO queda en pausa.</p>
          <p>La ejecución sigue bloqueada: se habilita aparte, en Cuentas.</p>
        </PhraseDialog>
      )}
    </div>
  );
}

export function Cuentas() {
  const s = useAppState();
  const [ask, setAsk] = useState(false);
  return (
    <Page title="Cuentas" note="DEMO y REAL tienen sesión, conexión, límites, robot e historial propios. BradTrade abre siempre en DEMO y con REAL bloqueada.">
      <div className="cols two">
        {(["demo", "real"] as const).map((env) => {
          const b = s.brokers[env];
          return (
            <Card key={env} title={"Cuenta " + envName(env)} className={env === s.env ? "hot" : ""} action={env === s.env ? <Tag tone={env === "real" ? "down" : "info"}>Activa</Tag> : undefined}>
              <dl className="kv">
                <dt>Conexión</dt>
                <dd>{b.state === "conectado" ? "Conectada " + ago(b.connectedAt) : (b.message ?? "Sin conectar")}</dd>
                <dt>Titular</dt>
                <dd>{b.user ? b.user.name + " " + b.user.idMask : "—"}</dd>
                <dt>Saldo</dt>
                <dd className="num">{b.balance === null ? "—" : n(b.balance) + " " + (b.currency ?? "")}</dd>
                <dt>Tipo de cuenta</dt>
                <dd>{b.accountVerified ? "Comprobado con IQ Option" : "Sin comprobar"}</dd>
              </dl>
              <div className="row">
                <Button onClick={() => go("conector?cuenta=" + env)}>Conexión</Button>
                <Button onClick={() => go("riesgo?cuenta=" + env)}>Límites de riesgo</Button>
              </div>
            </Card>
          );
        })}
      </div>
      <Card title="Ejecución REAL" note="Se vuelve a bloquear al cerrar BradTrade, al cambiar de cuenta y con la parada de emergencia.">
        {s.realArmed ? (
          <Banner
            tone="bad"
            action={
              <ActionButton icon={<Lock />} action={() => post("/api/cuenta/real/bloquear")}>
                Bloquear
              </ActionButton>
            }
          >
            Habilitada. Las órdenes que apruebes tú o el robot usan tu dinero.
          </Banner>
        ) : (
          <>
            {!!s.realBlockers.length && (
              <>
                <p>Falta para poder habilitarla:</p>
                <ul className="list">
                  {s.realBlockers.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </>
            )}
            <div>
              <Button kind="danger" icon={<LockOpen />} disabled={!!s.realBlockers.length} onClick={() => setAsk(true)}>
                Habilitar ejecución REAL
              </Button>
            </div>
          </>
        )}
      </Card>
      <Card title="Modalidades comprobadas en DEMO" note="REAL solo admite modalidades que ya abrieron y cerraron en DEMO con resultado confirmado por IQ Option.">
        <ul className="list">
          {OPTION_KINDS.map((k) => {
            const v = s.verified.find((x) => x.kind === k);
            return (
              <li key={k}>
                <span className="grow">{MODE_LABEL[k]}</span>
                {v ? <Tag tone="up">Comprobada el {dt(v.at)}</Tag> : <Tag>Sin comprobar</Tag>}
              </li>
            );
          })}
        </ul>
      </Card>
      {ask && (
        <PhraseDialog title="Habilitar la ejecución REAL" phrase={PHRASE} onClose={() => setAsk(false)} action={(confirm) => post("/api/cuenta/real/habilitar", { confirm })}>
          <p>Desde ahora, las órdenes que apruebes o que el robot decida usarán dinero real, dentro de tus límites de riesgo.</p>
          <p>Puedes perder todo lo que arriesgues en cada operación. Ninguna prueba histórica garantiza ganancias.</p>
        </PhraseDialog>
      )}
    </Page>
  );
}
