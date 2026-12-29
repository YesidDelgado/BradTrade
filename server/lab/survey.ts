/**
 * Estudio de otros mercados: junta precios y costos de IQ Option y mide las mismas reglas donde no hay pago fijo. Solo lee.
 * BradTrade no envía órdenes con margen: lo que pase el examen queda como candidata y nada más.
 */
import { Worker } from "node:worker_threads";
import { GROUP_LABEL, type LabState, type MarketCost, type MarketGroup, type MarketRule, type MarketStudy } from "../../shared/types.ts";
import type { IqConnector } from "../broker/iqoption/connector.ts";
import type { Bus } from "../bus.ts";
import { now, type Db } from "../db.ts";
import { AppError, errorText } from "../errors.ts";
import type { Hub } from "../market/hub.ts";
import type { Notices } from "../notices.ts";
import { pool } from "../quant/scanner.ts";
import type { MarketInput, MarketMessage } from "./markets-worker.ts";
import { BASE, marketRules, marketSignature, type MarketResult, type MarketSeries } from "./markets.ts";
import { STUDY_MEMORY, pack, type PackedOf } from "./study.ts";

/** Los más negociados de cada grupo, elegidos antes de medir. Siempre los mismos, para que dos estudios se puedan comparar. */
const MARKETS: Record<MarketGroup, string[]> = {
  forex: "EURUSD GBPUSD USDJPY USDCHF USDCAD AUDUSD EURGBP EURJPY EURCHF EURCAD EURAUD GBPJPY GBPCHF GBPCAD GBPAUD CHFJPY CADJPY AUDJPY AUDCAD AUDCHF CADCHF".split(" "),
  cripto: "BTCUSD ETHUSD XRPUSD LTCUSD BCHUSD ADAUSD SOLUSD AVAXUSD TRXUSD ETCUSD".split(" "),
  acciones: "AMAZON APPLE GOOGLE FACEBOOK MSFT TESLA INTEL CISCO JPM COKE MCDON NIKE GS CITI AMD NVDA:US NFLX:US DIS:US WMT:US XOM:US V:US BA:US".split(" "),
  indices: "USSPX500:N USNDAQ100:N US30:N US2000:N UK100:N GERMANY30:N FRANCE40:N EURO50:N JAPAN225:N HONGKONG33:N AUS200:N".split(" "),
  materias: "XAUUSD XAGUSD:N XPTUSD USOUSD UKOUSD XNGUSD:N HG1:N C1:N W1:N S1:N".split(" "),
};
/** Entre 5 y 13 años de velas de 4 horas, según el mercado. */
const CANDLES = 12_000;
const MIN_CANDLES = 1_500;
const EVERY_MS = 7 * 86_400_000;
const RETRY_MS = 30 * 60_000;

export function createSurvey(deps: { db: Db; bus: Bus; hub: Hub; notices: Notices; broker: IqConnector; /** El laboratorio está encendido y en DEMO. */ on(): boolean; candles?: number }) {
  const { db, bus, hub, notices, broker } = deps;
  let working: LabState["markets"]["working"] = null;
  let running: Promise<void> | null = null;
  let worker: Worker | null = null;
  let message: string | null = null;
  let retryAt = 0;
  let closed = false;

  const changed = () => bus.changed("laboratorio");
  const step = (text: string, done = 0, total = 0) => {
    const jump = working?.text !== text || Math.floor((done / total) * 20) !== Math.floor((working.done / total) * 20);
    working = { text, done, total };
    if (jump) changed();
  };
  const last = (): MarketStudy | null => {
    const r = db.get("SELECT id, at, data FROM market_studies ORDER BY id DESC LIMIT 1");
    return r ? { ...(JSON.parse(String(r.data)) as MarketStudy), id: Number(r.id), at: String(r.at) } : null;
  };
  const nextAt = () => Math.max(retryAt, Date.parse(String(db.get("SELECT max(at) a FROM market_studies")?.a ?? "1970-01-01")) + EVERY_MS);

  /** De noche algunos mercados cierran y su margen no es el normal: vale el último visto con el mercado abierto. */
  function settle(costs: Map<string, MarketCost & { live: boolean }>): Map<string, MarketCost> {
    const out = new Map<string, MarketCost>();
    for (const [id, { live, ...c }] of costs) {
      if (live) db.run("INSERT INTO market_spreads(instrument_id,spread,at) VALUES(?,?,?) ON CONFLICT(instrument_id) DO UPDATE SET spread=excluded.spread, at=excluded.at", id, c.spread, now());
      const known = live ? null : db.get("SELECT spread s FROM market_spreads WHERE instrument_id=?", id);
      out.set(id, known ? { ...c, spread: Number(known.s) } : c);
    }
    return out;
  }

  async function load(): Promise<PackedOf<MarketSeries>[]> {
    step("Leyendo los costos de otros mercados");
    const all = hub.instruments().filter((i) => i.source === "iqoption" && !i.otc && i.modes.some((m) => m.kind === "forex" || m.kind === "crypto" || m.kind === "cfd"));
    const list = (Object.keys(MARKETS) as MarketGroup[]).flatMap((group) => MARKETS[group].flatMap((symbol) => all.filter((i) => i.symbol === symbol).slice(0, 1).map((i) => ({ i, group }))));
    const costs = settle(await broker.costs(list.map((x) => x.i.id)));
    const priced = list.filter((x) => costs.has(x.i.id));
    const out: PackedOf<MarketSeries>[] = [];
    let done = 0;
    await pool(priced, 3, async ({ i, group }) => {
      if (closed) return;
      const candles = await hub.history(i.id, BASE, deps.candles ?? CANDLES).catch(() => []);
      step("Leyendo años de precios de otros mercados", ++done, priced.length);
      if (candles.length >= MIN_CANDLES) out.push(pack({ id: i.id, symbol: i.symbol, group, cost: costs.get(i.id)!, candles }));
    });
    // Las lecturas terminan en cualquier orden; el estudio debe dar siempre lo mismo.
    return out.sort((a, b) => a.group.localeCompare(b.group) || a.symbol.localeCompare(b.symbol));
  }
  const measure = (packed: PackedOf<MarketSeries>[], rules: MarketRule[], past: string[]) =>
    new Promise<MarketResult | null>((resolve, reject) => {
      const w = (worker = new Worker(new URL("./markets-worker.ts", import.meta.url), { workerData: { packed, rules, past } satisfies MarketInput, transferList: packed.map((p) => p.data.buffer), resourceLimits: STUDY_MEMORY }));
      w.on("message", (m: MarketMessage) => ("result" in m ? resolve(m.result) : step("Midiendo reglas en otros mercados", m.done, m.total)));
      w.on("error", reject);
      w.on("exit", () => {
        worker = null;
        resolve(null); // sin efecto si ya había resultado
      });
    });

  async function work() {
    const started = Date.now();
    const packed = await load();
    if (closed) return;
    const counts = new Map<string, number>();
    for (const p of packed) counts.set(p.group, (counts.get(p.group) ?? 0) + 1);
    if (![...counts.values()].some((c) => c >= 3)) throw new AppError("IQ Option no entregó costos o historial suficientes de otros mercados. Se reintenta más tarde.");
    const before = db.all("SELECT data FROM market_studies").flatMap((r) => (JSON.parse(String(r.data)) as MarketStudy).best.map((b) => marketSignature(b.group, b.rule)));
    const seed = Number(db.get("SELECT count(*) n FROM market_studies")!.n) + 1;
    const r = await measure(packed, marketRules(seed), before);
    if (!r || closed) return;
    db.run("INSERT INTO market_studies(at,tested,passed,data) VALUES(?,?,?,?)", now(), r.tested, r.passed, JSON.stringify({ ...r, ms: Date.now() - started }));
    const names = [...new Set(r.best.filter((b) => b.passed).map((b) => GROUP_LABEL[b.group]))].join(", ");
    db.run("INSERT INTO lab_notes(at,kind,title,body) VALUES(?,'estudio',?,?)", now(), "Midió " + r.tested + " combinaciones en otros mercados", (r.passed ? "Pasaron el examen: " + r.passed + " (" + names + ")." : "Ninguna pasó el examen después de costos.") + " Es solo un estudio: no se opera.");
    if (r.passed) notices.add({ kind: "ia", level: "aviso", title: "Una regla pasó el examen en " + names, body: "Es solo un estudio con precios pasados. BradTrade no opera esos mercados.", link: "laboratorio" });
    message = null;
    retryAt = 0;
  }
  function begin() {
    if (!broker.ready()) throw new AppError("Conecta IQ Option DEMO para estudiar con sus precios.", 409);
    return (running ??= work()
      .catch((e: unknown) => {
        message = errorText(e);
        retryAt = Date.now() + RETRY_MS;
      })
      .finally(() => {
        running = null;
        working = null;
        if (!closed) changed();
      }));
  }

  return {
    state: (): LabState["markets"] => ({ working, message, nextAt: deps.on() ? new Date(Math.max(Date.now(), nextAt())).toISOString() : null, study: last() }),
    studyNow() {
      if (running) throw new AppError("Ya hay un estudio de otros mercados en curso.", 409);
      void begin();
    },
    tick() {
      if (!closed && !running && deps.on() && broker.ready() && Date.now() >= nextAt()) void begin();
    },
    idle: () => running ?? Promise.resolve(),
    async close() {
      closed = true;
      await worker?.terminate();
      await running;
    },
  };
}
export type Survey = ReturnType<typeof createSurvey>;
