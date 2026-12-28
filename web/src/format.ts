import type { Direction, Env, OrderStatus } from "../../shared/types.ts";
import type { Tone } from "./ui.tsx";

const ZONE = "America/Bogota";
const f = (o: Intl.DateTimeFormatOptions) => {
  const x = new Intl.DateTimeFormat("es-CO", { timeZone: ZONE, hourCycle: "h23", ...o });
  return (iso: string | number | null | undefined) => (iso ? x.format(typeof iso === "number" ? iso * 1000 : new Date(iso)) : "—");
};
export const hm = f({ hour: "2-digit", minute: "2-digit" });
export const hms = f({ hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const dt = f({ day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
export const day = f({ weekday: "short", day: "numeric", month: "short" });
export const n = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString("es-CO", { minimumFractionDigits: d, maximumFractionDigits: d }));
export const signed = (v: number | null | undefined, d = 2) => (v !== null && v !== undefined && v > 0 ? "+" : "") + n(v, d);
export const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? "—" : n(v * 100, d) + " %");
/** Precio con decimales según su tamaño. */
export const px = (v: number | null | undefined) => (v === null || v === undefined ? "—" : n(v, v >= 1000 ? 2 : v >= 10 ? 3 : v >= 0.1 ? 5 : 8));
export const tone = (v: number | null | undefined): Tone | undefined => (!v ? undefined : v > 0 ? "up" : "down");
export const ago = (iso: string | null | undefined) => {
  if (!iso) return "nunca";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? "hace " + Math.floor(s) + " s" : s < 3600 ? "hace " + Math.floor(s / 60) + " min" : s < 86400 ? "hace " + Math.floor(s / 3600) + " h" : "hace " + Math.floor(s / 86400) + " d";
};
export const envName = (e: Env) => (e === "real" ? "REAL" : "DEMO");
export const side = (d: Direction | null) => (d === "alza" ? "Compra" : d === "baja" ? "Venta" : "—");
export const STATUS: Record<OrderStatus, [string, Tone]> = {
  propuesta: ["Por aprobar", "warn"],
  rechazada: ["Rechazada por riesgo", "mute"],
  descartada: ["Descartada", "mute"],
  vencida: ["Vencida", "mute"],
  enviando: ["Enviando", "info"],
  incierta: ["Sin confirmar", "warn"],
  abierta: ["Abierta", "info"],
  cerrada: ["Cerrada", "mute"],
  fallida: ["No ejecutada", "down"],
};
