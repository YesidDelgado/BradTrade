/**
 * Conexión WebSocket con IQ Option. No es una API pública documentada: los mensajes son los de su propia web. Por eso cada
 * respuesta se valida y lo que no se reconoce se trata como error, nunca como éxito.
 */
import { BrokerError } from "../types.ts";

export type Message = { name: string; request_id?: string; status?: number; msg?: unknown; microserviceName?: string };
type Waiting = { accept: string[]; resolve(m: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout; sent: number };
export type Json = Record<string, unknown>;
export const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

const textOf = (m: Message) => {
  const v = m.msg;
  const raw = isObj(v) ? (v.message ?? v.reason ?? v.error) : v;
  return typeof raw === "string" ? raw.slice(0, 200) : "";
};

export type Socket = ReturnType<typeof createSocket>;
export function createSocket(o: { url: string; origin: string; onEvent(m: Message): void; onClose(reason: string): void }) {
  // Las cabeceras son de Node: el tipo del DOM no las conoce.
  const Ctor = WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocket;
  const ws = new Ctor(o.url, { headers: { origin: o.origin } });
  const waiting = new Map<string, Waiting>();
  let seq = 0;
  let closed = false;
  let last = Date.now();
  let offset = 0;
  let syncAt = 0;

  const end = (reason: string) => {
    if (closed) return;
    closed = true;
    for (const w of waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new BrokerError("red", reason));
    }
    waiting.clear();
    o.onClose(reason);
  };
  const opened = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new BrokerError("red", "IQ Option no respondió a tiempo."));
      end("IQ Option no respondió a tiempo.");
      ws.close();
    }, 15_000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    });
    const fail = () => {
      clearTimeout(timer);
      reject(new BrokerError("red", "No se pudo abrir la conexión con IQ Option."));
      end("Se perdió la conexión con IQ Option.");
    };
    ws.addEventListener("error", fail);
    ws.addEventListener("close", fail);
  });
  opened.catch(() => undefined);

  ws.addEventListener("message", (e: MessageEvent) => {
    last = Date.now();
    let m: Message;
    try {
      m = JSON.parse(String(e.data)) as Message;
    } catch {
      return;
    }
    if (!isObj(m) || typeof m.name !== "string") return;
    if (m.name === "timeSync" && typeof m.msg === "number") {
      offset = m.msg - Date.now();
      syncAt = Date.now();
      return;
    }
    if (m.name === "heartbeat") {
      raw({ name: "heartbeat", request_id: "", msg: { heartbeatTime: Number(m.msg), userTime: Date.now() + offset } });
      return;
    }
    const w = m.request_id ? waiting.get(m.request_id) : undefined;
    if (w) {
      const settle = (work: () => void) => {
        waiting.delete(m.request_id!);
        clearTimeout(w.timer);
        work();
      };
      const bad = (typeof m.status === "number" && m.status >= 4000) || (m.name === "result" && isObj(m.msg) && m.msg.success === false);
      if (bad) return settle(() => w.reject(new BrokerError("rechazo", textOf(m) || "IQ Option rechazó la solicitud.")));
      if (w.accept.includes(m.name)) return settle(() => w.resolve(m.msg));
      return; // acuse intermedio: "result" llega antes de la respuesta
    }
    o.onEvent(m);
  });

  function raw(m: object) {
    if (closed || ws.readyState !== WebSocket.OPEN) throw new BrokerError("red", "Sin conexión con IQ Option.");
    ws.send(JSON.stringify(m));
  }
  /** Envía y espera la respuesta con el mismo número. guard corre justo antes de escribir. */
  function ask<T>(envelope: string, msg: unknown, accept: string[], timeoutMs = 15_000, guard?: () => void): Promise<T> {
    const id = "bt" + ++seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new BrokerError("red", "IQ Option no respondió a tiempo."));
      }, timeoutMs);
      waiting.set(id, { accept, resolve: resolve as (m: unknown) => void, reject, timer, sent: Date.now() });
      try {
        guard?.();
        raw({ name: envelope, request_id: id, msg });
      } catch (e) {
        waiting.delete(id);
        clearTimeout(timer);
        reject(e instanceof BrokerError ? new BrokerError("validacion", e.message) : new BrokerError("validacion", e instanceof Error ? e.message : String(e)));
      }
    });
  }

  return {
    opened,
    request: <T>(name: string, version: string | null, body: Json, accept: string[], timeoutMs?: number, guard?: () => void) => ask<T>("sendMessage", { name, ...(version ? { version } : {}), body }, accept, timeoutMs, guard),
    subscribe: (name: string, filters: Json, version?: string) => raw({ name: "subscribeMessage", request_id: "s" + ++seq, msg: { name, ...(version ? { version } : {}), params: { routingFilters: filters } } }),
    unsubscribe: (name: string, filters: Json, version?: string) => raw({ name: "unsubscribeMessage", request_id: "s" + ++seq, msg: { name, ...(version ? { version } : {}), params: { routingFilters: filters } } }),
    send: (name: string, msg: unknown) => raw({ name, request_id: "n" + ++seq, msg }),
    now: () => Date.now() + offset,
    /** Milisegundos desde el último reloj recibido: si crece, la conexión no es de fiar. */
    clockAge: () => (syncAt ? Date.now() - syncAt : Infinity),
    silence: () => Date.now() - last,
    isOpen: () => !closed && ws.readyState === WebSocket.OPEN,
    close() {
      end("Conexión cerrada.");
      ws.close();
    },
  };
}
