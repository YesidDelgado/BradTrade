/** Escáner: recorre los instrumentos abiertos, los mide y guarda la última lectura de cada uno. No usa IA. */
import type { Instrument, ScanRow, Settings } from "../../shared/types.ts";
import type { Bus } from "../bus.ts";
import { now, type Db } from "../db.ts";
import { errorText } from "../errors.ts";
import type { Hub } from "../market/hub.ts";
import type { Notices } from "../notices.ts";
import { analyze } from "./analyze.ts";

const CANDLES = 320;
const WORKERS = 4;

/** Reparte el trabajo entre pocos turnos. */
export async function pool<T>(items: T[], workers: number, work: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(workers, items.length) }, async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await work(x);
  }));
}

export function createScanner(deps: { db: Db; bus: Bus; hub: Hub; notices: Notices; settings(): Settings }) {
  const { db, bus, hub, notices } = deps;
  const rows = new Map<string, ScanRow>();
  for (const r of db.all("SELECT data FROM scans")) {
    const s = JSON.parse(String(r.data)) as ScanRow;
    rows.set(s.id, s);
  }
  let running: Promise<void> | null = null;
  let lastAt: string | null = null;
  let startedAt = 0;

  async function scan() {
    const { scanTimeframe: tf, scanMax } = deps.settings();
    const open = hub.instruments().filter((i) => i.open);
    // Favoritos siempre; del resto, primero lo que lleva más tiempo sin leerse.
    const order = (i: Instrument) => (i.favorite ? "0" : "1" + (rows.get(i.id)?.at ?? ""));
    const turn = open.sort((a, b) => order(a).localeCompare(order(b))).slice(0, scanMax);
    await pool(turn, WORKERS, async (i) => {
      let row: ScanRow;
      try {
        const c = await hub.candles(i.id, tf, CANDLES, 10_000);
        row = analyze(i, c.closed, tf, c.live);
      } catch (e) {
        row = { ...analyze(i, [], tf, null), error: errorText(e) };
      }
      rows.set(i.id, row);
      db.run("INSERT INTO scans(instrument_id,tf,data,at) VALUES(?,?,?,?) ON CONFLICT(instrument_id) DO UPDATE SET tf=excluded.tf, data=excluded.data, at=excluded.at", i.id, tf, JSON.stringify(row), row.at);
      if (i.favorite && row.met >= 6) {
        notices.add({ kind: "oportunidad", title: "Oportunidad en " + i.name, body: row.met + " de " + row.checks.length + " condiciones a favor de " + (row.direction === "alza" ? "compra" : "venta") + ". Es una lectura técnica, no una garantía.", link: "escaner", dedupe: "oportunidad-" + i.id + "-" + row.direction + "-" + now().slice(0, 13) });
      }
    });
    lastAt = now();
    bus.changed("mercado");
  }
  return {
    tick() {
      if (running || Date.now() - startedAt < deps.settings().scanSeconds * 1000) return;
      startedAt = Date.now();
      running = scan().catch(() => undefined).finally(() => (running = null));
    },
    run: () => (running ??= scan().finally(() => (running = null))),
    /** Lecturas de lo que existe hoy en la fuente, con su estado actual. */
    rows(): ScanRow[] {
      return hub.instruments().map((i) => {
        const r = rows.get(i.id);
        return r ? { ...r, open: i.open, favorite: i.favorite } : { ...analyze(i, [], deps.settings().scanTimeframe, null), error: i.open ? "En turno" : null, at: "" };
      });
    },
    row: (id: string) => rows.get(id) ?? null,
    lastAt: () => lastAt,
    idle: () => running ?? Promise.resolve(),
  };
}
export type Scanner = ReturnType<typeof createScanner>;
