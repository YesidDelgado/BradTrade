import { Activity, Bell, Bot, BrainCircuit, CalendarClock, CandlestickChart, FlaskConical, House, History, ListChecks, Newspaper, PlugZap, Radar, ScrollText, Settings, ShieldCheck, SlidersHorizontal, TrendingUp, Users, Wallet, type LucideIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

export type PageId = "panel" | "mercados" | "ajustes" | "tendencia" | "laboratorio" | "terminal" | "escaner" | "motor" | "estrategias" | "pruebas" | "rendimiento" | "cuentas" | "conector" | "riesgo" | "calendario" | "noticias" | "ia" | "agentes" | "avisos" | "historial" | "auditoria" | "configuracion";
/** Lo de todos los días: el menú completo. */
export const MAIN: [PageId, string, LucideIcon][] = [["panel", "Inicio", House], ["mercados", "Mercados", TrendingUp], ["historial", "Operaciones", History], ["ajustes", "Ajustes", Settings]];
/** Lo demás se abre desde Ajustes, con una frase que dice para qué sirve. */
export const MORE: [string, [PageId, string, LucideIcon, string][]][] = [
  ["Conexiones", [["conector", "IQ Option", PlugZap, "Iniciar o cerrar sesión"], ["ia", "Inteligencia artificial", BrainCircuit, "Conectar DeepSeek u otro proveedor"], ["cuentas", "Cuentas", Wallet, "DEMO y REAL"], ["configuracion", "Aplicación", SlidersHorizontal, "Telegram, avisos, respaldo y datos"]]],
  ["Robot", [["riesgo", "Límites de riesgo", ShieldCheck, "Cuánto puede arriesgar y perder"], ["laboratorio", "Reglas y diario", Bot, "Qué reglas usa, qué midió y por qué"], ["rendimiento", "Resultados", ScrollText, "Por hora, par y regla"], ["avisos", "Avisos", Bell, "Todo lo que te contó"]]],
  ["Información", [["calendario", "Horarios y eventos", CalendarClock, "Cuándo abre y cierra cada mercado"], ["noticias", "Noticias", Newspaper, "Titulares que mueven divisas"], ["agentes", "Preguntar a la IA", Bot, "Agentes que leen y explican"], ["auditoria", "Registro", Users, "Cada acción, con fecha"]]],
  ["Avanzado", [["terminal", "Operar a mano", CandlestickChart, "Gráfico y orden manual"], ["escaner", "Escáner", Radar, "Lectura técnica de cada par"], ["motor", "Señales y modo", Activity, "Autonomía y cada señal"], ["estrategias", "Estrategias propias", ListChecks, "Crear y activar las tuyas"], ["pruebas", "Pruebas históricas", FlaskConical, "Medir una estrategia"], ["tendencia", "Simulador de Bitcoin", TrendingUp, "Tendencias largas, sin dinero"]]],
];
export const TITLES = Object.fromEntries([...MAIN, ...MORE.flatMap(([, l]) => l)].map(([id, t]) => [id, t])) as Record<PageId, string>;
const subs = new Set<() => void>();
window.addEventListener("popstate", () => subs.forEach((f) => f()));
const read = () => location.pathname + location.search;
export function go(to: string) {
  if (to !== read().slice(1)) history.pushState(null, "", "/" + to);
  subs.forEach((f) => f());
}
export function useRoute(): { page: PageId; query: URLSearchParams } {
  const url = useSyncExternalStore((f) => {
    subs.add(f);
    return () => void subs.delete(f);
  }, read);
  const [path, search] = url.split("?");
  const id = path.slice(1) === "robot" ? "motor" : path.slice(1);
  return { page: id in TITLES ? (id as PageId) : "panel", query: new URLSearchParams(search) };
}
/** Preferencia solo de esta interfaz. */
export function remember<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem("bradtrade." + key) ?? "null") as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
export const keep = (key: string, v: unknown) => localStorage.setItem("bradtrade." + key, JSON.stringify(v));
