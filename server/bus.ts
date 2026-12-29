import { EventEmitter } from "node:events";
import type { LiveQuote, Notice } from "../shared/types.ts";

export type Topic = "estado" | "mercado" | "ordenes" | "senales" | "estrategias" | "avisos" | "ia" | "noticias" | "auditoria" | "laboratorio" | "tendencia";
/** Avisos internos que la interfaz recibe en vivo. */
export type BusEvent = { type: "cambio"; what: Topic } | { type: "aviso"; notice: Notice } | { type: "vela"; quote: LiveQuote };
export type Bus = { emit(e: BusEvent): void; changed(...what: Topic[]): void; on(fn: (e: BusEvent) => void): () => void };

export function createBus(): Bus {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(100);
  const emit = (e: BusEvent) => void emitter.emit("e", e);
  return {
    emit,
    changed: (...what) => what.forEach((w) => emit({ type: "cambio", what: w })),
    on(fn) {
      emitter.on("e", fn);
      return () => void emitter.off("e", fn);
    },
  };
}
