/** Operaciones en un archivo que Excel abre con doble clic: separado por punto y coma, con coma decimal y tildes. */
import { MODE_LABEL, type Order } from "../shared/types.ts";
import { ZONE } from "./exec/risk.ts";
import { localParts } from "./market/calendar.ts";

/** Marca al inicio del archivo: sin ella Excel daña las tildes. */
const MARK = String.fromCharCode(0xfeff);
const STATUS: Record<Order["status"], string> = { propuesta: "Por aprobar", rechazada: "Rechazada por riesgo", descartada: "Descartada", vencida: "Vencida", enviando: "Enviando", incierta: "Sin confirmar", abierta: "Abierta", cerrada: "Cerrada", fallida: "No ejecutada" };
const RESULT = { ganada: "Ganada", perdida: "Perdida", empate: "Empate" };
const when = (iso: string | null) => {
  if (!iso) return "";
  const p = localParts(Date.parse(iso), ZONE);
  return p.day + " " + p.time + ":" + String(p.seconds).padStart(2, "0");
};
const COLUMNS: [string, (o: Order) => string | number | null][] = [
  ["Número", (o) => o.id],
  ["Fecha", (o) => when(o.createdAt)],
  ["Cuenta", (o) => o.env.toUpperCase()],
  ["Instrumento", (o) => o.symbol],
  ["Modalidad", (o) => MODE_LABEL[o.mode]],
  ["Lado", (o) => (o.direction === "alza" ? "Compra" : "Venta")],
  ["Monto", (o) => o.amount],
  ["Moneda", (o) => o.currency],
  ["Pago %", (o) => (o.payout === null ? null : Math.round(o.payout * 1000) / 10)],
  ["Minutos", (o) => o.durationSec / 60],
  ["Estado", (o) => STATUS[o.status]],
  ["Resultado", (o) => (o.result ? RESULT[o.result] : null)],
  ["Ganancia", (o) => o.pnl],
  ["Precio de entrada", (o) => o.openPrice],
  ["Precio de salida", (o) => o.closePrice],
  ["Cierre", (o) => when(o.closedAt)],
  ["Origen", (o) => o.strategyName ?? (o.origin === "persona" ? "Tú" : o.origin === "ia" ? "Propuesta de la IA" : "Robot")],
  ["Motivo", (o) => o.reason],
  ["Mensaje", (o) => o.message],
];
function cell(v: string | number | null): string {
  if (v === null) return "";
  if (typeof v === "number") return String(v).replace(".", ",");
  // Un texto que empieza así, Excel lo ejecutaría como fórmula.
  const text = (/^[=+\-@\t\r]/.test(v) ? "'" : "") + v;
  return /[;"\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}
export const ordersCsv = (orders: Order[]) => MARK + [COLUMNS.map(([name]) => name), ...orders.map((o) => COLUMNS.map(([, get]) => cell(get(o))))].map((r) => r.join(";")).join("\r\n") + "\r\n";
