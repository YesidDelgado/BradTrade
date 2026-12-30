/** Mercados en tendencia: lee los pares principales, nunca OTC, y pide a la IA un resumen cada hora mientras estén abiertos. */
import { PAIRS, readMarket, type MarketReading, type MarketRow, type MarketState } from "../../shared/market.ts";
import type { Ai } from "../ai/providers.ts";
import type { Bus } from "../bus.ts";
import { now, type Db } from "../db.ts";
import { pool } from "../quant/scanner.ts";
import type { Hub } from "./hub.ts";
import type { News } from "./news.ts";

const EVERY_MS = 60_000;
const REPORT_MS = 60 * 60_000;
const CANDLES = 800;

export function createRadar(deps: { db: Db; bus: Bus; hub: Hub; news: News; ai: Ai; record(): Pick<MarketState["ai"], "enter" | "pass">; on(): boolean }) {
  const { db, bus, hub, news, ai } = deps;
  const read = new Map<string, { at: string; reading: MarketReading | null }>();
  const stop = new AbortController();
  let running: Promise<void> | null = null;
  let talking: Promise<void> | null = null;
  let at = 0;
  let asked = 0;
  // IQ Option lista cada par también como forex con margen: solo cuenta el que el robot opera.
  const pairs = () => hub.instruments().filter((i) => i.source === "iqoption" && PAIRS.test(i.symbol) && !i.otc && i.modes.some((m) => m.kind === "turbo" || m.kind === "binary")).sort((a, b) => a.symbol.localeCompare(b.symbol));

  function rows(): MarketRow[] {
    const score = (r: MarketRow) => (r.reading ? (r.reading.near === null ? 0 : 1 + r.reading.near) : -1);
    return pairs()
      .map((i): MarketRow => {
        const next = i.open ? i.nextClose : i.nextOpen;
        const pays = i.modes.filter((m) => m.kind === "binary" && m.payout !== null).map((m) => m.payout!);
        return { id: i.id, symbol: i.symbol, name: i.name, open: i.open, changesAt: next ? new Date(next * 1000).toISOString() : null, payout: pays[0] ?? null, at: read.get(i.id)?.at ?? null, reading: read.get(i.id)?.reading ?? null };
      })
      .sort((a, b) => Number(b.open) - Number(a.open) || score(b) - score(a) || a.symbol.localeCompare(b.symbol));
  }
  async function look(id: string, maxAge: number) {
    const c = await hub.candles(id, 300, CANDLES, maxAge).catch(() => null);
    if (c) read.set(id, { at: now(), reading: readMarket(c.closed) });
  }
  /** Lo que lee la IA de un par: números ya calculados, sin la serie completa. */
  function brief(id: string) {
    const r = read.get(id)?.reading;
    if (!r) return null;
    const round = (v: number | null, d = 2) => (v === null ? null : Number(v.toFixed(d)));
    return {
      tendenciaDeFondo: r.trend, porTiempo: Object.fromEntries(r.frames.map((f) => [f.minutes + "min", f.trend])), fuerzaADX: round(r.adx, 1), rsi: round(r.rsi, 1), precio: r.price, soporte: r.support, resistencia: r.resistance,
      desviacionesFueraDelCanal: round(r.stretch), canal: r.channel.to > r.channel.from ? "sube" : "baja", patrones: r.patterns.map((p) => p.name + (p.dir ? " (" + p.dir + ")" : "")), cambio24hPct: round(r.changePct),
      ultimosCierres: r.line.slice(-24),
    };
  }
  async function scan() {
    const list = pairs();
    // Cerrados: basta la última lectura; su precio no cambia.
    await pool(list.filter((i) => i.open || !read.get(i.id)?.reading), 4, async (i) => {
      await look(i.id, 45_000);
    });
    bus.changed("mercado");
  }
  async function report() {
    asked = Date.now();
    const list = rows().filter((r) => r.open && r.reading).slice(0, 12);
    if (!list.length) return;
    try {
      const soon = news.events().filter((e) => Math.abs(Date.parse(e.at) - Date.now()) < 3 * 3_600_000 && e.impact !== "bajo").slice(0, 8);
      const r = await ai.ask({
        agent: "mercado", task: "Lectura de los mercados", complexity: 2, maxSteps: 1, timeoutMs: 60_000, provider: null, model: null, effort: "auto", signal: stop.signal,
        instructions: "Eres el analista del robot de BradTrade. Con los datos entregados, di en máximo 60 palabras y sin jerga: qué divisas están en tendencia clara, cuáles están cerca de una entrada y qué evitar por noticias. Español sencillo, texto corrido, sin Markdown; nada de marcos, timeframes ni nombres de indicadores. No inventes datos ni prometas resultados.",
        prompt: JSON.stringify({ hora: now(), pares: list.map((x) => ({ par: x.symbol, ...brief(x.id), ultimosCierres: undefined })), noticiasCercanas: soon.map((e) => ({ titulo: e.title, divisa: e.currency, hora: e.at, impacto: e.impact })) }),
      });
      if (r.run.output.trim()) db.setSetting("mercados.lectura", { text: r.run.output.trim().slice(0, 900), at: now() });
      bus.changed("mercado");
    } catch {
      // Queda en el historial de IA. El robot no depende de este resumen.
    }
  }
  return {
    /** Al decidir una señal cuenta la vela que acaba de cerrar, no la lectura anterior. */
    async brief(id: string) {
      await look(id, 5_000);
      return brief(id);
    },
    state(): MarketState {
      const list = rows();
      const open = list.filter((r) => r.open).length;
      const next = list.filter((r) => !r.open && r.changesAt).map((r) => r.changesAt!).sort()[0] ?? null;
      const said = db.getSetting<{ text: string; at: string }>("mercados.lectura");
      return { rows: list, open, opensAt: open ? null : next, ai: { ready: ai.summary().ready > 0, text: said?.text ?? null, at: said?.at ?? null, enter: deps.record().enter, pass: deps.record().pass } };
    },
    tick() {
      if (hub.source() !== "iqoption") return;
      if (!running && Date.now() - at >= EVERY_MS) {
        at = Date.now();
        running = scan().catch(() => undefined).finally(() => (running = null));
      }
      if (!talking && deps.on() && read.size && ai.summary().ready && Date.now() - asked >= REPORT_MS && pairs().some((i) => i.open)) talking = report().finally(() => (talking = null));
    },
    idle: () => Promise.all([running, talking]),
    async close() {
      stop.abort();
      await Promise.all([running, talking]);
    },
  };
}
export type Radar = ReturnType<typeof createRadar>;
