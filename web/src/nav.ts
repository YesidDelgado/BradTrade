import { Activity, Bell, Bot, BrainCircuit, CalendarClock, CandlestickChart, FlaskConical, History, LayoutDashboard, Newspaper, PlugZap, Radar, ScrollText, Settings, ShieldCheck, TrendingUp, Users, Wallet, type LucideIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

export type PageId = "panel" | "terminal" | "escaner" | "motor" | "estrategias" | "pruebas" | "rendimiento" | "cuentas" | "conector" | "riesgo" | "calendario" | "noticias" | "ia" | "agentes" | "avisos" | "historial" | "auditoria" | "configuracion";
export const NAV: [string, [PageId, string, LucideIcon][]][] = [
  ["Operar", [["panel", "Panel", LayoutDashboard], ["terminal", "Terminal", CandlestickChart], ["escaner", "Escáner", Radar], ["motor", "Robot", Activity]]],
  ["Estrategia", [["estrategias", "Estrategias", TrendingUp], ["pruebas", "Pruebas históricas", FlaskConical], ["rendimiento", "Rendimiento", ScrollText]]],
  ["Cuenta", [["cuentas", "Cuentas", Wallet], ["conector", "Conector IQ Option", PlugZap], ["riesgo", "Riesgo", ShieldCheck]]],
  ["Información", [["calendario", "Calendario", CalendarClock], ["noticias", "Noticias", Newspaper]]],
  ["Inteligencia", [["ia", "Proveedores de IA", BrainCircuit], ["agentes", "Agentes", Bot]]],
  ["Registro", [["avisos", "Avisos", Bell], ["historial", "Historial", History], ["auditoria", "Auditoría", Users], ["configuracion", "Configuración", Settings]]],
];
export const TITLES = Object.fromEntries(NAV.flatMap(([, l]) => l.map(([id, t]) => [id, t]))) as Record<PageId, string>;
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
