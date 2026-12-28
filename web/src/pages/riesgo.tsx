import { useState } from "react";
import type { Env, RiskConfig, RiskUsage, Strategy } from "../../../shared/types.ts";
import { put, useApi, useAppState } from "../api.ts";
import { envName, n } from "../format.ts";
import { useRoute } from "../nav.ts";
import { MultiPick, useInstruments } from "../pickers.tsx";
import { ActionButton, Banner, Button, Card, Field, Meter, Num, Page, Segmented, Switch, useToast, Wait } from "../ui.tsx";

type Data = { config: RiskConfig; usage: RiskUsage; reached: string | null };
const DAYS: [number, string][] = [[1, "Lun"], [2, "Mar"], [3, "Mié"], [4, "Jue"], [5, "Vie"], [6, "Sáb"], [0, "Dom"]];

export function Riesgo() {
  const s = useAppState();
  const { query } = useRoute();
  const [env, setEnv] = useState<Env>(query.get("cuenta") === "real" ? "real" : query.get("cuenta") === "demo" ? "demo" : s.env);
  const r = useApi<Data>("/api/riesgo/" + env, "estado", "ordenes");
  return (
    <Page title="Límites de riesgo" note="Reglas fijas que se revisan antes de cada orden, tuya o del robot. Nada las salta: ni el modo autónomo ni la IA." actions={<Segmented label="Cuenta" value={env} onChange={setEnv} options={[["demo", "DEMO"], ["real", "REAL"]]} />}>
      <Wait r={r} />
      {r.data && <Form key={env} env={env} d={r.data} reload={r.reload} />}
    </Page>
  );
}

function Form({ env, d, reload }: { env: Env; d: Data; reload(): void }) {
  const [draft, setDraft] = useState<RiskConfig | null>(null);
  const c = draft ?? d.config;
  const u = d.usage;
  const up = (p: Partial<RiskConfig>) => setDraft({ ...c, ...p });
  const instruments = useInstruments().data ?? [];
  const strategies = useApi<Strategy[]>("/api/estrategias", "estrategias").data ?? [];
  const toast = useToast();
  const items = instruments.filter((i) => i.modes.some((m) => m.executable)).map((i) => ({ id: i.id, label: i.name }));
  const gone = c.instruments.filter((x) => !items.some((i) => i.id === x)).map((x) => ({ id: x, label: x }));
  const num = (k: keyof RiskConfig, label: string, hint?: string, min = 0, max?: number, whole = false) => (
    <Field label={label} hint={hint}>
      <Num value={c[k] as number} min={min} max={max} onChange={(v) => up({ [k]: whole ? Math.round(v) : v })} />
    </Field>
  );
  return (
    <>
      {!d.config.confirmed && <Banner tone="warn">Estos límites son una propuesta. {envName(env)} no opera hasta que los revises y los guardes.</Banner>}
      {d.reached && <Banner tone="bad">{d.reached}: no se envían más órdenes hoy en {envName(env)}.</Banner>}
      <Card title="Usado hoy" note={"Día " + u.day + " en hora de Bogotá"}>
        <div className="form">
          <Meter label="Pérdida diaria" used={-u.pnl} max={d.config.maxDailyLoss} text={n(Math.max(0, -u.pnl)) + " de " + n(d.config.maxDailyLoss)} />
          <Meter label="Operaciones" used={u.trades} max={d.config.maxTradesPerDay} text={u.trades + " de " + d.config.maxTradesPerDay} />
          <Meter label="Abiertas" used={u.open} max={d.config.maxOpen} text={u.open + " de " + d.config.maxOpen} />
          <Meter label="Exposición" used={u.exposure} max={d.config.maxExposure} text={n(u.exposure) + " de " + n(d.config.maxExposure)} />
          <Meter label="Pérdidas seguidas" used={u.streak} max={d.config.maxLossStreak} text={u.streak + " de " + d.config.maxLossStreak} />
        </div>
      </Card>
      <div className="cols two">
        <Card title="Dinero" note="En la moneda de la cuenta. El monto nunca sube después de perder.">
          <Segmented label="Cómo se calcula el monto" value={c.sizing} onChange={(sizing) => up({ sizing })} options={[["fijo", "Monto fijo"], ["porcentaje", "Porcentaje del capital"]]} />
          <div className="form">
            {c.sizing === "fijo" ? num("amount", "Monto por operación", undefined, 0.01) : num("percent", "Porcentaje por operación", "Del saldo o del capital máximo, el menor", 0.1, 10)}
            {num("maxCapital", "Capital máximo", "Lo más que puede estar en uso o perdido en el día", 1)}
            {num("maxDailyLoss", "Pérdida diaria máxima", undefined, 0.01)}
            {num("dailyTarget", "Objetivo diario", "Al llegar, deja de operar. 0 = sin objetivo")}
            {num("maxExposure", "Exposición máxima", "Suma de operaciones abiertas", 0.01)}
            {num("minPayout", "Pago mínimo", "0,8 = 80 % de ganancia", 0, 2)}
          </div>
        </Card>
        <Card title="Cantidad y pausas">
          <div className="form">
            {num("maxTradesPerDay", "Operaciones por día", undefined, 1, 500, true)}
            {num("maxOpen", "Abiertas a la vez", undefined, 1, 20, true)}
            {num("maxLossStreak", "Pérdidas seguidas", "Al llegar, para hasta mañana", 1, 20, true)}
            {num("cooldownMin", "Pausa tras una pérdida (min)", undefined, 0, 1440, true)}
            {num("newsMin", "Lejos de noticias fuertes (min)", "Antes y después. 0 = no aplica", 0, 240, true)}
            {num("maxDataAgeSec", "Edad máxima del precio (s)", undefined, 2, 120, true)}
            {num("maxLatencyMs", "Latencia máxima (ms)", undefined, 100, 10000, true)}
          </div>
          <Switch checked={c.requireBacktest} onChange={(requireBacktest) => up({ requireBacktest })} label="Exigir prueba histórica al robot" hint="La versión debe superar el equilibrio fuera de muestra en ese instrumento, con 30 operaciones o más." />
        </Card>
        <Card title="Horario" note="Hora de Bogotá.">
          <div className="chips" role="group" aria-label="Días">
            {DAYS.map(([v, t]) => (
              <button key={v} type="button" className="chip" aria-pressed={c.days.includes(v)} onClick={() => up({ days: c.days.includes(v) ? c.days.filter((x) => x !== v) : [...c.days, v] })}>
                {t}
              </button>
            ))}
          </div>
          <div className="form">
            <Field label="Desde">
              <input type="time" value={c.from} onChange={(e) => up({ from: e.target.value })} />
            </Field>
            <Field label="Hasta">
              <input type="time" value={c.to} onChange={(e) => up({ to: e.target.value })} />
            </Field>
          </div>
        </Card>
        <Card title="Estrategias autorizadas" note="El modo semiautónomo exige elegirlas.">
          <MultiPick items={strategies.map((x) => ({ id: String(x.id), label: x.name }))} value={c.strategies.map(String)} onChange={(v) => up({ strategies: v.map(Number) })} empty="Todas las activas" />
        </Card>
      </div>
      <Card title="Instrumentos permitidos" note="El modo semiautónomo exige elegirlos.">
        {items.length || gone.length ? <MultiPick items={[...gone, ...items]} value={c.instruments} onChange={(v) => up({ instruments: v })} empty="Todos los ejecutables" /> : <p className="hint">Conecta IQ Option para ver los instrumentos que se pueden operar.</p>}
      </Card>
      <div className="row end">
        {draft && <Button onClick={() => setDraft(null)}>Deshacer cambios</Button>}
        <ActionButton
          kind="primary"
          disabled={!draft && d.config.confirmed}
          action={async () => {
            await put("/api/riesgo/" + env, c);
            setDraft(null);
            reload();
            toast("Límites de " + envName(env) + " guardados.");
          }}
        >
          Guardar límites de {envName(env)}
        </ActionButton>
      </div>
    </>
  );
}
