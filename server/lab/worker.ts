/** El estudio corre en otro hilo: son minutos de cálculo y el robot debe seguir entrando a tiempo. */
import { parentPort, workerData } from "node:worker_threads";
import { study, type Idea, type Series, type StudyResult } from "./study.ts";

export type WorkerMessage = { done: number; total: number } | { result: StudyResult };
const { series, ideas } = workerData as { series: Series[]; ideas: Idea[] };
let last = 0;
const result = study(series, ideas, (done, total) => {
  if (Date.now() - last < 500) return;
  last = Date.now();
  parentPort!.postMessage({ done, total } satisfies WorkerMessage);
});
parentPort!.postMessage({ result } satisfies WorkerMessage);
