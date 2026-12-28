/** El estudio de otros mercados corre en su propio hilo, como el de opciones. */
import { parentPort, workerData } from "node:worker_threads";
import type { MarketRule } from "../../shared/types.ts";
import { marketStudy, type MarketResult, type MarketSeries } from "./markets.ts";
import { unpack, type PackedOf } from "./study.ts";

export type MarketInput = { packed: PackedOf<MarketSeries>[]; rules: MarketRule[]; past: string[] };
export type MarketMessage = { done: number; total: number } | { result: MarketResult };
const { packed, rules, past } = workerData as MarketInput;
let last = 0;
const result = marketStudy(packed.map((p) => unpack<MarketSeries>(p)), rules, past, (done, total) => {
  if (Date.now() - last < 500) return;
  last = Date.now();
  parentPort!.postMessage({ done, total } satisfies MarketMessage);
});
parentPort!.postMessage({ result } satisfies MarketMessage);
