/** El estudio corre en otro hilo: son minutos de cálculo y el robot debe seguir entrando a tiempo. */
import { parentPort, workerData } from "node:worker_threads";
import type { LabSegment } from "../../shared/types.ts";
import { recheck, study, unpack, type Again, type Idea, type Packed, type Series, type StudyResult } from "./study.ts";

export type WorkerInput = { packed: Packed[]; ideas: Idea[]; again: Again[]; past: string[] };
export type WorkerMessage = { done: number; total: number } | { result: StudyResult; again: LabSegment[] };
const { packed, ideas, again, past } = workerData as WorkerInput;
// splice: los números ya convertidos se sueltan en vez de quedar dos veces en memoria.
const series = packed.splice(0).map((p) => unpack<Series>(p));
let last = 0;
const result = study(series, ideas, (done, total) => {
  if (Date.now() - last < 500) return;
  last = Date.now();
  parentPort!.postMessage({ done, total } satisfies WorkerMessage);
}, past);
parentPort!.postMessage({ result, again: recheck(series, again) } satisfies WorkerMessage);
