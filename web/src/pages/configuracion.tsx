import { Save } from "lucide-react";
import { useState } from "react";
import { TIMEFRAMES, type Settings, type Timeframe } from "../../../shared/types.ts";
import { post, put, useApi, useAppState } from "../api.ts";
import { n } from "../format.ts";
import { ActionButton, Banner, Card, Field, Num, Out, Page, Switch, useToast } from "../ui.tsx";

export function Configuracion() {
  const s = useAppState();
  const [draft, setDraft] = useState<Settings | null>(null);
  const c = draft ?? s.settings;
  const up = (p: Partial<Settings>) => setDraft({ ...c, ...p });
  const backups = useApi<{ folder: string; error: string | null; list: { name: string; bytes: number }[] }>("/api/respaldos");
  const toast = useToast();
  return (
    <Page title="Aplicación">
      <div className="cols two">
        <Card title="Escáner y datos">
          <div className="form">
            <Field label="Temporalidad del escáner">
              <select value={c.scanTimeframe} onChange={(e) => up({ scanTimeframe: Number(e.target.value) as Timeframe })}>
                {TIMEFRAMES.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Leer cada (segundos)" hint="De 10 a 600">
              <Num value={c.scanSeconds} min={10} max={600} onChange={(v) => up({ scanSeconds: Math.round(v) })} />
            </Field>
            <Field label="Instrumentos por lectura" hint="Los demás van por turnos">
              <Num value={c.scanMax} min={5} max={300} onChange={(v) => up({ scanMax: Math.round(v) })} />
            </Field>
          </div>
          <Switch checked={c.publicData} onChange={(publicData) => up({ publicData })} label="Datos públicos de criptomonedas" hint="Precios reales de Binance, solo de consulta. Sirven para analizar y probar sin conectar IQ Option." />
          <Switch checked={c.news} onChange={(news) => up({ news })} label="Actualizar noticias y calendario económico" hint="Si lo apagas, la regla de noticias de Riesgo bloqueará órdenes cuando el calendario quede viejo." />
          <Switch checked={c.aiVeto} onChange={(aiVeto) => up({ aiVeto })} label="La IA revisa también tus estrategias" hint="Las señales del robot las revisa siempre. Solo puede frenar una orden, nunca crearla." />
          <div>
            <ActionButton
              kind="primary"
              disabled={!draft}
              action={() =>
                put("/api/ajustes", c).then(() => {
                  setDraft(null);
                  toast("Configuración guardada.");
                })
              }
            >
              Guardar
            </ActionButton>
          </div>
        </Card>
        <Card
          title="Copias de seguridad"
          note="Una al día, y se guardan las 14 más recientes. Las claves y sesiones van cifradas y solo abren en este usuario de Windows."
          action={
            <ActionButton icon={<Save />} action={() => post("/api/respaldos").then(backups.reload)}>
              Crear copia
            </ActionButton>
          }
        >
          {backups.data?.error && <Banner tone="bad">{backups.data.error}</Banner>}
          <p className="hint num">{backups.data?.folder}</p>
          <ul className="list">
            {backups.data?.list.map((b) => (
              <li key={b.name}>
                <span className="grow num">{b.name}</span>
                <span className="num c-mute">{n(b.bytes / 1_048_576, 1)} MB</span>
              </li>
            ))}
            {backups.data && !backups.data.list.length && <li className="hint">Aún no hay copias.</li>}
          </ul>
        </Card>
      </div>
      <Card title={"BradTrade " + s.version}>
        <p>Programa local: funciona en este equipo y solo acepta conexiones de este equipo. Sigue trabajando aunque cierres el navegador, mientras su ventana esté abierta y el equipo encendido.</p>
        <p className="hint">
          Gráficos de precios con <Out href="https://www.tradingview.com/">Lightweight Charts™ de TradingView</Out>. BradTrade no es un producto de IQ Option ni de TradingView, y no da asesoría financiera.
        </p>
      </Card>
    </Page>
  );
}
