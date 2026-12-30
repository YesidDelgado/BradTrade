/** Inicio: un botón, el resultado, los mercados en tendencia, lo que decide la IA y las operaciones. */
import { LogIn, Power } from "lucide-react";
import type { ReactNode } from "react";
import { BUSY, type MarketState } from "../../../shared/market.ts";
import type { LabState, Order, Performance } from "../../../shared/types.ts";
import { post, put, useApi, useAppState } from "../api.ts";
import { ago, envName, hm, hms, n, pct, signed, tone } from "../format.ts";
import { go } from "../nav.ts";
import { OrdersTable, Proposals } from "../orders.tsx";
import { ActionButton, Banner, Button, Card, Page, Stat, Switch, useToast } from "../ui.tsx";
import { Resume, StartLab, Trials, until, useLab } from "./laboratorio.tsx";
import { AiCard, MarketTable, openText, useMarkets } from "./mercados.tsx";

export function Panel() {
  const s = useAppState();
  const lab = useLab().data;
  const markets = useMarkets().data;
  const perf = useApi<Performance>("/api/rendimiento?env=" + s.env, "ordenes").data;
  const list = useApi<Order[]>("/api/ordenes", "ordenes").data;
  const orders = list ?? [];
  const b = s.brokers[s.env];
  const live = orders.filter((o) => o.status === "abierta" || o.status === "incierta");
  const recent = [...live, ...orders.filter((o) => o.status === "cerrada").slice(0, 8)];
  const m = perf?.metrics;
  const trending = markets?.rows.filter((r) => r.reading && r.reading.trend !== "lateral").slice(0, 6) ?? [];
  return (
    <Page title="Inicio">
      <Now lab={lab} markets={markets} />
      {lab?.on && s.env === "demo" && (
        <Banner tone={lab.verdict.ready ? "info" : "warn"} action={lab.verdict.ready && <Button onClick={() => go("laboratorio")}>Ver la regla</Button>}>
          <strong>{lab.verdict.title}.</strong> {lab.verdict.text}
        </Banner>
      )}
      <div className="stats">
        <Stat label={"Saldo " + envName(s.env)} value={b.balance === null ? "—" : n(b.balance) + " " + (b.currency ?? "")} note={b.balance === null ? "Conecta IQ Option" : "Leído " + ago(b.balanceAt)} />
        <Stat label="Hoy" value={signed(s.usage.pnl)} tone={tone(s.usage.pnl)} note={(s.usage.trades === 1 ? "1 operación" : s.usage.trades + " operaciones") + (live.length ? ", " + live.length + (live.length === 1 ? " abierta" : " abiertas") : "")} />
        <Stat label="Total" value={signed(m?.net ?? 0)} tone={tone(m?.net)} note={m?.trades ? (m.trades === 1 ? "1 cerrada" : m.trades + " cerradas") : "Sin operaciones cerradas"} />
        <Stat label="Acierto" value={pct(m?.winRate)} note={m?.breakeven ? "Necesita " + pct(m.breakeven) + " para no perder" : undefined} />
      </div>
      {!!s.counts.proposals && (
        <Card title="Por aprobar" className="hot">
          <Proposals orders={orders} />
        </Card>
      )}
      <div className="cols side">
        <div className="stack">
          <Card title="Operaciones" action={<Button onClick={() => go("historial")}>Ver todas</Button>}>
            <OrdersTable orders={recent} empty={list ? "Aún no hay operaciones. Aparecen aquí apenas el robot opere." : "Leyendo…"} />
          </Card>
          {markets && !!markets.rows.length && (
            <Card title="Mercados en tendencia" note={openText(markets) + "."} action={<Button onClick={() => go("mercados")}>Ver todos</Button>}>
              {trending.length ? <MarketTable rows={trending} /> : <p className="hint">{markets.rows.some((r) => r.reading) ? "Ningún par tiene una tendencia clara ahora." : "Leyendo los precios de IQ Option."}</p>}
            </Card>
          )}
        </div>
        <div className="stack">
          {lab?.on && s.env === "demo" && <Rules lab={lab} />}
          {markets && <AiCard m={markets} />}
        </div>
      </div>
    </Page>
  );
}

/** Cada regla con sus propios resultados, para ver cuál sirve. */
function Rules({ lab }: { lab: LabState }) {
  const toast = useToast();
  const list = lab.trials.filter((t) => t.status !== "retirada");
  return (
    <Card title="Cómo va cada regla" note="Ganancia, operaciones y acierto frente al que necesita para no perder.">
      {list.length ? <Trials list={list} needed={lab.needed} /> : <p className="hint">Preparando las reglas.</p>}
      <Switch checked={lab.practice} onChange={(on) => void put("/api/laboratorio/practica", { on }).catch((e: Error) => toast(e.message, "error"))} label="Operar seguido (práctica)" hint="Varias operaciones por hora para ver resultados ya. En el historial pierde un poco: solo en DEMO." />
    </Card>
  );
}
/** Las opciones de 15 minutos o más vencen en cuartos de hora: solo ahí puede entrar. Las cortas, cada 5 minutos. */
const next = (lab: LabState) => {
  const step = lab.trials.some((t) => t.status !== "retirada" && t.rule.mode === "turbo") ? 300_000 : 900_000;
  return new Date((Math.floor(Date.now() / step) + 1) * step).toISOString();
};
const quiet = () => {
  const h = new Date().getUTCHours();
  return h < BUSY.from || h >= BUSY.to;
};
/** Qué pasa ahora y el único botón que hace falta. */
function Now({ lab, markets }: { lab: LabState | undefined; markets: MarketState | undefined }) {
  const s = useAppState();
  const b = s.brokers[s.env];
  const [title, text, action, on] = ((): [string, string, ReactNode, boolean?] => {
    if (s.robot.status === "emergencia") return ["Todo está detenido", "Usaste Parar todo. No se envía ninguna orden hasta que lo rearmes.", <Resume key="a" />];
    if (b.state === "conectando" || b.state === "reconectando") return ["Conectando con IQ Option", b.message ?? "Tarda unos segundos.", null];
    if (b.state !== "conectado") return [b.state === "vencida" ? "Tu sesión de IQ Option venció" : "Conecta tu cuenta de IQ Option", "Se abre una ventana para que inicies sesión. BradTrade no ve tu contraseña.", <Button key="a" kind="primary" icon={<LogIn />} onClick={() => go("conector?cuenta=" + s.env)}>Conectar</Button>];
    if (s.env === "real") return ["Estás en la cuenta REAL", "El robot autónomo solo opera en DEMO.", <Button key="a" onClick={() => go("cuentas")}>Ver cuentas</Button>];
    if (!lab) return ["Un momento", "Leyendo el robot.", null];
    if (!lab.on) return ["El robot está apagado", "Enciéndelo y él hace todo: analiza los mercados, espera la entrada, consulta a la IA y opera en DEMO.", <StartLab key="a" />];
    if (s.robot.status !== "activo") return ["El robot está en pausa", "No abre operaciones.", <Resume key="a" />];
    const off = (
      <ActionButton key="a" icon={<Power />} action={() => post("/api/laboratorio/apagar")}>
        Apagar robot
      </ActionButton>
    );
    const a = lab.activity;
    if (a.state === "detenido") return ["Hoy ya no opera", a.text, off];
    if (a.state === "esperando") return [a.until ? "Esperando a que abran los mercados" : "Preparándose", (lab.working && !a.until ? lab.working.text + (lab.working.total ? ": " + lab.working.done + " de " + lab.working.total : "") + "." : a.text) + until(a), off, true];
    const best = markets?.rows.filter((r) => r.open && (r.reading?.near ?? 0) >= 0.5).sort((x, y) => y.reading!.near! - x.reading!.near!)[0];
    return ["Vigilando " + (markets?.open || "los") + " mercados", "Próximo momento de entrada: " + hm(next(lab)) + ". " + (best ? "El más cerca para la regla principal es " + best.symbol + ", al " + pct(best.reading!.near, 0) + "." : "Ningún par está cerca para la regla principal" + (quiet() ? ": casi todas sus entradas llegan entre 1 a. m. y 11 a. m." : ".")) + (lab.practice ? " La práctica opera varias veces por hora." : "") + (s.robot.lastCycleAt ? " Última revisión: " + hms(s.robot.lastCycleAt) + "." : ""), off, true];
  })();
  return (
    <section className="card now">
      <div className="now-main">
        <i className={"pulse" + (on ? " pulse-on" : "")} aria-hidden />
        <div className="grow">
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
        {action}
      </div>
    </section>
  );
}
