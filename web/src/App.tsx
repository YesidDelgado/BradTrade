import { Bell, ChevronDown, LogIn, Octagon, Pause, Play } from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import { AUTONOMY, type AppState, type RobotStatus } from "../../shared/types.ts";
import { listen, post, StateContext, useApi } from "./api.ts";
import { ago, envName, n, signed, tone } from "./format.ts";
import { Logo } from "./logo.tsx";
import { go, keep, MAIN, MORE, remember, TITLES, useRoute, type PageId } from "./nav.ts";
import { Agentes } from "./pages/agentes.tsx";
import { Auditoria } from "./pages/auditoria.tsx";
import { Avisos } from "./pages/avisos.tsx";
import { Calendario } from "./pages/calendario.tsx";
import { Conector } from "./pages/conector.tsx";
import { Configuracion } from "./pages/configuracion.tsx";
import { Cuentas, EnvSwitch } from "./pages/cuentas.tsx";
import { Escaner } from "./pages/escaner.tsx";
import { Estrategias } from "./pages/estrategias.tsx";
import { Historial } from "./pages/historial.tsx";
import { Ia } from "./pages/ia.tsx";
import { Laboratorio, Resume } from "./pages/laboratorio.tsx";
import { Motor } from "./pages/motor.tsx";
import { Noticias } from "./pages/noticias.tsx";
import { Panel } from "./pages/panel.tsx";
import { Pruebas } from "./pages/pruebas.tsx";
import { Rendimiento } from "./pages/rendimiento.tsx";
import { Riesgo } from "./pages/riesgo.tsx";
import { Terminal } from "./pages/terminal.tsx";
import { ActionButton, Banner, Button, Empty, Loading, Tag, useToast, type Tone } from "./ui.tsx";

const PAGES: Record<PageId, ComponentType> = { panel: Panel, laboratorio: Laboratorio, terminal: Terminal, escaner: Escaner, motor: Motor, estrategias: Estrategias, pruebas: Pruebas, rendimiento: Rendimiento, cuentas: Cuentas, conector: Conector, riesgo: Riesgo, calendario: Calendario, noticias: Noticias, ia: Ia, agentes: Agentes, avisos: Avisos, historial: Historial, auditoria: Auditoria, configuracion: Configuracion };
export const ROBOT: Record<RobotStatus, [string, Tone]> = { detenido: ["Detenido", "mute"], activo: ["Activo", "up"], pausado: ["En pausa", "warn"], emergencia: ["Parada de emergencia", "down"] };

export function App() {
  const { page } = useRoute();
  const state = useApi<AppState>("/api/estado", "estado", "ordenes", "avisos", "ia", "laboratorio");
  const [line, setLine] = useState(true);
  const [more, setMore] = useState(() => remember("menu", false));
  const toast = useToast();
  useEffect(() => listen((notice) => notice.level !== "info" && toast(notice.title, notice.level === "critico" ? "error" : "aviso", () => go(notice.link ?? "avisos")), setLine), [toast]);
  useEffect(() => {
    document.title = TITLES[page] + " · BradTrade";
    document.querySelector("main")?.scrollTo(0, 0);
  }, [page]);
  const s = state.data;
  if (!s) return <div className="center">{state.error ? <Empty title="No se pudo abrir BradTrade">{state.error}</Empty> : <Loading label="Abriendo BradTrade" />}</div>;
  const Page = PAGES[page];
  const broker = s.brokers[s.env];
  const [robotText, robotTone] = ROBOT[s.robot.status];
  const badge: Partial<Record<PageId, number>> = { motor: s.counts.proposals, avisos: s.counts.unread, historial: s.counts.uncertain };
  const group = ([name, items]: typeof MAIN) => (
    <div key={name} className="nav-group">
      {name && <h2>{name}</h2>}
      {items.map(([id, label, Icon]) => (
        <a key={id} href={"/" + id} aria-current={id === page ? "page" : undefined} title={label} onClick={(e) => (e.preventDefault(), go(id))}>
          <Icon />
          <span className="grow">{label}</span>
          {badge[id] ? <span className="badge">{badge[id]}</span> : null}
        </a>
      ))}
    </div>
  );
  const inMore = MORE.some(([, l]) => l.some(([id]) => id === page));
  const open = more || inMore;
  return (
    <StateContext value={s}>
      <div className={"shell env-" + s.env}>
        <nav className="side-nav" aria-label="Módulos">
          <a className="brand" href="/panel" onClick={(e) => (e.preventDefault(), go("panel"))}>
            <Logo />
          </a>
          {group(MAIN)}
          <button
            type="button"
            className="nav-more"
            aria-expanded={open}
            title="Más herramientas"
            disabled={inMore}
            onClick={() => {
              setMore(!more);
              keep("menu", !more);
            }}
          >
            <span className="grow">Más herramientas</span>
            {!open && s.counts.proposals ? <span className="badge">{s.counts.proposals}</span> : null}
            <ChevronDown />
          </button>
          {open && MORE.map(group)}
        </nav>
        <header className="topbar">
          <EnvSwitch />
          <div className="top-stat" title={broker.balanceAt ? "Leído de IQ Option " + ago(broker.balanceAt) : undefined}>
            <span>Saldo {envName(s.env)}</span>
            <strong className="num">{broker.balance === null ? "—" : n(broker.balance) + " " + (broker.currency ?? "")}</strong>
          </div>
          <div className="top-stat">
            <span>Hoy</span>
            <strong className={"num c-" + (tone(s.usage.pnl) ?? "text")}>{signed(s.usage.pnl)}</strong>
          </div>
          <div className="top-stat hide-s">
            <span>IQ Option</span>
            <strong>{broker.state === "conectado" ? <Tag tone="up">Conectado{broker.latencyMs !== null && " · " + broker.latencyMs + " ms"}</Tag> : broker.state === "conectando" || broker.state === "reconectando" ? <Tag tone="warn">Conectando</Tag> : <Tag>Sin conexión</Tag>}</strong>
          </div>
          <div className="top-stat hide-s">
            <span>Robot · {AUTONOMY.find(([k]) => k === s.robot.mode)![1]}</span>
            <strong>
              <Tag tone={robotTone}>{robotText}</Tag>
            </strong>
          </div>
          <div className="grow" />
          {broker.state === "sin-conectar" && page !== "conector" && (
            <Button className="hide-s" icon={<LogIn />} onClick={() => go("conector")}>
              Conectar
            </Button>
          )}
          {s.robot.status === "activo" ? (
            <ActionButton icon={<Pause />} action={() => post("/api/robot/pausar")}>
              Pausar
            </ActionButton>
          ) : s.robot.status === "pausado" || (s.robot.status === "detenido" && s.lab.on) ? (
            <ActionButton icon={<Play />} action={() => post("/api/robot/iniciar")}>
              {s.robot.status === "pausado" ? "Reanudar" : "Iniciar"}
            </ActionButton>
          ) : null}
          <Button kind="ghost" icon={<Bell />} aria-label={"Avisos sin leer: " + s.counts.unread} onClick={() => go("avisos")} />
          {/* Rearmar va en el aviso y no aquí: en el mismo sitio, un doble clic volvía a parar todo. */}
          <ActionButton kind="danger" urgent icon={<Octagon />} disabled={s.robot.status === "emergencia"} title="Corta en el acto toda orden nueva" action={() => post("/api/robot/emergencia")}>
            {s.robot.status === "emergencia" ? "Todo parado" : "Parar todo"}
          </ActionButton>
        </header>
        <main>
          {s.showcase && <Banner tone="warn">Demostración: precios, saldo y operaciones son inventados y se borran al cerrar. No dicen nada de lo que ganarías.</Banner>}
          {!line && <Banner tone="bad">Se perdió el contacto con BradTrade. Lo que ves puede estar desactualizado.</Banner>}
          {s.robot.status === "emergencia" && (
            <Banner tone="bad" action={<Resume />}>
              Parada de emergencia activa: no se envía ninguna orden. {s.counts.openOrders ? "Las " + s.counts.openOrders + " operaciones ya aceptadas por IQ Option no se pueden cancelar; se vigilan hasta su cierre." : ""}
            </Banner>
          )}
          {s.env === "real" && <Banner tone={s.realArmed ? "bad" : "warn"}>{s.realArmed ? "Cuenta REAL con ejecución habilitada: las órdenes usan tu dinero." : "Entorno REAL con la ejecución bloqueada. Se habilita en Cuentas."}</Banner>}
          {broker.state === "vencida" && (
            <Banner tone="warn" action={<Button onClick={() => go("conector")}>Iniciar sesión</Button>}>
              Tu sesión de IQ Option {envName(s.env)} venció.
            </Banner>
          )}
          <Page key={page} />
        </main>
      </div>
    </StateContext>
  );
}
