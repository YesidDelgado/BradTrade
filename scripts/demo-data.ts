/** Datos inventados de la demostración: precios al azar repetibles, operaciones de ejemplo y cierre de las que se abran. */
import type { BradTrade } from "../server/app.ts";
import type { Fake } from "../tests/fake.ts";
import type { Candle, StrategyKind } from "../shared/types.ts";
import { defaults, STRATEGIES } from "../shared/strategies.ts";

const PAIRS: [id: number, name: string, base: number][] = [
  [1, "EURUSD", 1.09], [21, "GBPUSD", 1.27], [22, "USDJPY", 151], [23, "EURGBP", 0.86], [24, "AUDUSD", 0.66], [25, "USDCAD", 1.36], [26, "USDCHF", 0.9], [27, "EURJPY", 164], [28, "GBPJPY", 191], [29, "AUDCAD", 0.9],
];
const OTHERS: [id: number, name: string, base: number, kind: "crypto" | "cfd", cost: number, yearly: number][] = [
  [41, "BTCUSD", 64_000, "crypto", 0.0004, 0.09], [42, "ETHUSD", 3_300, "crypto", 0.0015, 0.14], [43, "SOLUSD", 150, "crypto", 0.003, 0.25], [44, "LTCUSD", 82, "crypto", 0.003, 0.2],
  [51, "APPLE", 190, "cfd", 0.0007, 0.12], [52, "MSFT", 420, "cfd", 0.0007, 0.12], [53, "AMAZON", 180, "cfd", 0.0008, 0.16], [54, "TESLA", 210, "cfd", 0.001, 0.16],
];
const BASE = new Map<number, number>([...PAIRS, ...OTHERS].map(([id, , base]) => [id, base]));

const hash = (a: number, b: number, c: number) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c + 1, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 2147483648 - 1;
};
/** Camino al azar que se puede leer en cualquier momento sin recorrerlo: suma de ruidos, cada uno el doble de lento y más amplio. */
function level(id: number, t: number): number {
  let v = 0;
  for (let k = 0; k < 20; k++) {
    const x = t / (30 * 2 ** k);
    const i = Math.floor(x);
    v += 2 ** (k / 2) * (hash(id, k, i) * (1 - (x - i)) + hash(id, k, i + 1) * (x - i));
  }
  return v * (id > 40 ? 0.00012 : 0.00005);
}
export function demoPrice(id: number, t: number, size: number): Candle {
  const base = BASE.get(id) ?? 1.1;
  const at = [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => Number((base * Math.exp(level(id, t + f * size))).toPrecision(6)));
  return { t, o: at[0], c: at[5], h: Math.max(...at), l: Math.min(...at), v: Math.round(100 + 80 * Math.abs(hash(id, 99, Math.floor(t / size)))) };
}

const EXAMPLES: StrategyKind[] = ["rsi", "bollinger", "tendencia"];

export async function prepareDemo(brad: BradTrade, fake: Fake, o: { lab?: boolean } = {}) {
  const s = fake.state;
  s.price = demoPrice;
  s.more = Object.fromEntries(PAIRS.slice(1).map(([id, name]) => [id, name]));
  s.margin = [...PAIRS.map(([id, name, base]) => ({ id, name, kind: "forex" as const, markup: base * 0.00003, yearly: 0.015, spread: 0.00004 })), ...OTHERS.map(([id, name, base, kind, cost, yearly]) => ({ id, name, kind, markup: (base * cost) / 4, yearly, spread: cost / 2 }))];
  s.balances = [{ id: 9001, type: 4, amount: 10_000, currency: "USD" }];
  const { db, strategies } = brad;
  db.setSetting("ajustes", { ...db.settings(), publicData: false });

  // Operaciones de ejemplo de los últimos días, con aciertos al azar: ni buenas ni malas.
  const own = EXAMPLES.map((kind) => strategies.add({ name: "Ejemplo · " + STRATEGIES[kind].name, kind, params: defaults(kind), timeframe: 300, instruments: [], direction: "ambas", minConfirm: 1, holdCandles: 3, mode: "binary" }));
  const day = 86_400_000;
  for (let i = 0; i < 48; i++) {
    const [id, symbol] = PAIRS[Math.floor(Math.abs(hash(i, 1, 1)) * PAIRS.length)];
    const start = Date.now() - 12 * day + (i / 48) * 11.8 * day;
    const up = hash(i, 2, 2) > 0;
    const open = demoPrice(id, start / 1000, 1).c;
    const close = demoPrice(id, start / 1000 + 900, 1).c;
    const won = close > open === up;
    const strategy = own[i % own.length];
    const iso = (ms: number) => new Date(ms).toISOString();
    db.run(
      "INSERT INTO orders(key,env,origin,status,instrument_id,symbol,mode,direction,amount,currency,payout,duration,strategy_id,tf,reason,risk,broker_id,balance_id,open_price,close_price,result,pnl,created_at,sent_at,opened_at,expiry_at,closed_at) VALUES(?,'demo','robot','cerrada',?,?,'binary',?,1,'USD',0.85,900,?,300,'Operación de ejemplo','[]',?,'9001',?,?,?,?,?,?,?,?,?)",
      "ejemplo-" + i, "iq:" + id, symbol, up ? "alza" : "baja", strategy.id, String(1000 + i), open, close, won ? "ganada" : "perdida", won ? 0.85 : -1, iso(start), iso(start), iso(start), iso(start + 900_000), iso(start + 900_000),
    );
  }

  const call = async (url: string, body: object = {}) => {
    const r = await brad.app.inject({ method: "POST", url, headers: { cookie: brad.cookie + "=" + brad.key, "x-bradtrade": "1" }, payload: body });
    if (r.statusCode !== 200) throw new Error(r.body);
  };
  await call("/api/iq/demo/pegar", { text: "sesion-de-prueba-demo-0001" });
  await brad.hub.refresh(true);
  if (o.lab !== false) await call("/api/laboratorio/encender");

  /** Vencimiento de una orden aceptada, en segundos. */
  const expiry = (id: number): number => {
    const x = s.orders[id - 5001];
    const m = /A(\d{4})(\d\d)(\d\d)D(\d\d)(\d\d)(\d\d)T/.exec(String(x?.instrument_id ?? ""));
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 : Number(x?.expired ?? 0);
  };
  function settle(now = Date.now()) {
    for (const row of [...s.open]) {
      const at = expiry(row.id);
      if (!at || at * 1000 > now) continue;
      const x = s.orders[row.id - 5001];
      const up = x.digital ? /M(?=C)/.test(String(x.instrument_id)) : x.direction === "call";
      const close = demoPrice(Number(x.active_id ?? x.asset_id), at, 1).o;
      fake.finish(row.id, close > row.open === up, true, close);
    }
  }
  const timer = setInterval(settle, 500);
  timer.unref();
  return { settle, stop: () => clearInterval(timer) };
}
