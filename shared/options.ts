/** Opciones: duraciones y vencimientos. Las mismas cuentas sirven para operar y para las pruebas históricas. */
import type { OptionKind } from "./types.ts";

/** Duraciones que admite cada modalidad, en minutos. */
export const DURATIONS: Record<OptionKind, number[]> = { turbo: [1, 2, 3, 4, 5], binary: [15, 30, 45, 60, 120, 180, 240], digital: [1, 5, 15] };

/**
 * Vencimiento en segundos UTC. Turbo: minuto en punto con más de 30 s de margen. Binaria: cuartos de hora con más de 5 min.
 * Digital: múltiplos de su duración con más de 30 s.
 */
export function expiryFor(kind: OptionKind, nowSec: number, durationSec: number): number {
  const minutes = Math.round(durationSec / 60);
  const first = (step: number, margin: number) => (Math.floor((nowSec + margin) / step) + 1) * step;
  if (kind === "turbo") return first(60, 30) + (minutes - 1) * 60;
  if (kind === "binary") {
    const base = first(900, 300);
    return base + Math.max(0, Math.round((nowSec + durationSec - base) / 900)) * 900;
  }
  return first(minutes * 60, 30);
}
/** ¿Una orden enviada ahora duraría lo que la estrategia espera? Se tolera un 10 %, con 15 s como mínimo. */
export const lastsAsPlanned = (kind: OptionKind, nowSec: number, durationSec: number) => Math.abs(expiryFor(kind, nowSec, durationSec) - nowSec - durationSec) <= Math.max(15, durationSec * 0.1);
/** ¿La vela que cierra en este segundo permite entrar con la duración exacta? Las que no, no se operan ni cuentan en las pruebas. */
export const aligned = (kind: OptionKind, closeSec: number, durationSec: number) => expiryFor(kind, closeSec + 3, durationSec) === closeSec + durationSec;

/**
 * Horas del día en que el bróker abre esta modalidad, según sus franjas. Exige que siga abierta una hora después, porque el
 * cambio de horario de verano mueve los cierres. Sin franjas no se filtra.
 */
export function openHours(schedule: [number, number][]): ((sec: number) => boolean) | undefined {
  if (!schedule.length) return undefined;
  const slots = new Set<number>();
  for (const [from, to] of schedule) for (let t = Math.floor(from / 900) * 900, n = 0; t < to && n < 96; t += 900, n++) slots.add((t % 86_400) / 900);
  if (slots.size === 96) return undefined;
  return (sec) => {
    const s = Math.floor((sec % 86_400) / 900);
    return slots.has(s) && slots.has((s + 4) % 96);
  };
}
