import { Activity, Bell, Bot, BrainCircuit, CalendarClock, CandlestickChart, FlaskConical, FlaskRound, House, History, Newspaper, PlugZap, Radar, ScrollText, Settings, ShieldCheck, TrendingUp, Users, Wallet, type LucideIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

export type PageId = "panel" | "laboratorio" | "terminal" | "escaner" | "motor" | "estrategias" | "pruebas" | "rendimiento" | "cuentas" | "conector" | "riesgo" | "calendario" | "noticias" | "ia" | "agentes" | "avisos" | "historial" | "auditoria" | "configuracion";
type Group = [string, [PageId, string, LucideIcon][]];
/** Lo de todos los días. */
export const MAIN: Group = ["", [["panel", "Inicio", House], ["laboratorio", "Laboratorio", FlaskRound], ["historial", "Operaciones", History], ["rendimiento", "Resultados", ScrollText], ["riesgo", "Límites de riesgo", ShieldCheck], ["avisos", "Avisos", Bell]]];
/** Lo que se usa de vez en cuando o a mano: plegado hasta que se pida. */
export const MORE: Group[] = [
  ["A mano", [["terminal", "Terminal", CandlestickChart], ["escaner", "Escáner", Radar], ["motor", "Robot", Activity], ["estrategias", "Estrategias", TrendingUp], ["pruebas", "Pruebas históricas", FlaskConical]]],
  ["Información", [["calendario", "Calendario", CalendarClock], ["noticias", "Noticias", Newspaper], ["agentes", "Agentes de IA", Bot]]],
  ["Ajustes", [["cuentas", "Cuentas", Wallet], ["conector", "Conector IQ Option", PlugZap], ["ia", "Proveedores de IA", BrainCircuit], ["auditoria", "Auditoría", Users], ["configuracion", "Configuración", Settings]]],
];
export const TITLES = Object.fromEntries([MAIN, ...MORE].flatMap(([, l]) => l.map(([id, t]) => [id, t]))) as Record<PageId, string>;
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
