/** Resultados: las mismas cuentas para pruebas históricas y para operaciones ejecutadas. */
import type { Metrics } from "./types.ts";

const round = (v: number) => Math.round(v * 100) / 100;

/** Intervalo de Wilson, al 95 % si no se pide otro: dice cuánto puede moverse el acierto con esta cantidad de operaciones. */
export function wilson(wins: number, n: number, z = 1.96): [number, number] | null {
  if (!n) return null;
  const p = wins / n;
  const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

/**
 * Fuerza (media frente a su error) que debe tener el mejor de varios intentos para que la suerte lo explique menos de 5 veces de cada 100.
 * n: días o meses medidos; con pocos se exige más.
 */
export function strengthNeeded(attempts: number, n: number): number {
  if (n < 3) return Infinity;
  const s = Math.sqrt(-2 * Math.log(0.05 / Math.max(1, attempts)));
  // Cola de la normal (Abramowitz y Stegun 26.2.23) y ajuste por muestra corta.
  const z = s - (2.515517 + 0.802853 * s + 0.010328 * s * s) / (1 + 1.432788 * s + 0.189269 * s * s + 0.001308 * s ** 3);
  return Math.ceil((z + (z ** 3 + z) / (4 * (n - 1))) * 100) / 100;
}

/** Acierto mínimo para no perder con este pago: riesgo / (riesgo + ganancia). */
export const breakevenFor = (payout: number) => 1 / (1 + payout);

export function metrics(pnls: number[], capital: number, breakeven: number | null = null): Metrics {
  let net = 0;
  let peak = 0;
  let dd = 0;
  let ddPct = 0;
  let streak = 0;
  let maxStreak = 0;
  let won = 0;
  let lost = 0;
  let wins = 0;
  let losses = 0;
  for (const p of pnls) {
    net += p;
    peak = Math.max(peak, net);
    dd = Math.max(dd, peak - net);
    if (capital + peak > 0) ddPct = Math.max(ddPct, (peak - net) / (capital + peak));
    if (p > 0) {
      wins++;
      won += p;
      streak = 0;
    } else if (p < 0) {
      losses++;
      lost -= p;
      maxStreak = Math.max(maxStreak, ++streak);
    }
  }
  const decided = wins + losses;
  const range = wilson(wins, decided);
  return {
    trades: pnls.length,
    wins,
    losses,
    ties: pnls.length - decided,
    winRate: decided ? wins / decided : null,
    winLow: range?.[0] ?? null,
    winHigh: range?.[1] ?? null,
    // Con ganancias y pérdidas desiguales, el equilibrio sale de los promedios reales.
    breakeven: breakeven ?? (wins && losses ? lost / losses / (won / wins + lost / losses) : null),
    net: round(net),
    returnPct: capital > 0 ? round((net / capital) * 100) : 0,
    expectancy: pnls.length ? round(net / pnls.length) : null,
    profitFactor: lost > 0 ? round(won / lost) : null,
    maxDrawdown: round(dd),
    maxDrawdownPct: round(ddPct * 100),
    maxLossStreak: maxStreak,
  };
}
