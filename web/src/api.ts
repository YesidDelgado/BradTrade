/** Acceso al servidor local y datos en vivo. */
import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import type { AppState, LiveQuote, Notice } from "../../shared/types.ts";

export async function api<T = unknown>(method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown): Promise<T> {
  const payload = method === "GET" || method === "DELETE" ? undefined : JSON.stringify(body ?? {});
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { "x-bradtrade": "1", ...(payload === undefined ? {} : { "content-type": "application/json" }) }, body: payload });
  } catch {
    throw new Error("BradTrade no responde. Revisa que su ventana siga abierta.");
  }
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Error " + res.status);
  return json;
}
export const post = <T = unknown>(url: string, body?: unknown) => api<T>("POST", url, body);
export const put = <T = unknown>(url: string, body: unknown) => api<T>("PUT", url, body);

// ---------- recursos compartidos que se actualizan solos ----------
export type Topic = "estado" | "mercado" | "ordenes" | "senales" | "estrategias" | "avisos" | "ia" | "noticias" | "auditoria";
type Snapshot = { data: unknown; error: string | null; loading: boolean };
type Resource = { snap: Snapshot; topics: Topic[]; subs: Set<() => void>; seq: number };
const resources = new Map<string, Resource>();
const EMPTY: Snapshot = { data: undefined, error: null, loading: true };

function refresh(url: string) {
  const r = resources.get(url);
  if (!r) return;
  const seq = ++r.seq;
  const set = (snap: Snapshot) => {
    if (seq !== r.seq) return; // llegó una respuesta más nueva
    r.snap = snap;
    for (const f of r.subs) f();
  };
  api("GET", url).then(
    (data) => set({ data, error: null, loading: false }),
    (e: Error) => set({ data: r.snap.data, error: e.message, loading: false }),
  );
}
export function useApi<T>(url: string | null, ...topics: Topic[]) {
  const key = url ?? "";
  if (url && !resources.has(url)) resources.set(url, { snap: EMPTY, topics, subs: new Set(), seq: 0 });
  const snap = useSyncExternalStore(
    (f) => {
      const r = resources.get(key);
      r?.subs.add(f);
      return () => void r?.subs.delete(f);
    },
    () => resources.get(key)?.snap ?? EMPTY,
  );
  useEffect(() => {
    if (url) refresh(url);
  }, [url]);
  return { ...(snap as { data: T | undefined; error: string | null; loading: boolean }), reload: () => refresh(key) };
}

const dirty = new Set<Topic>();
let flush: ReturnType<typeof setTimeout> | undefined;
/** Junta los cambios seguidos en una sola lectura. */
function touch(t: Topic) {
  dirty.add(t);
  flush ??= setTimeout(() => {
    flush = undefined;
    for (const [url, r] of resources) if (r.subs.size && r.topics.some((x) => dirty.has(x))) refresh(url);
    dirty.clear();
  }, 200);
}
const quotes = new Set<(q: LiveQuote) => void>();
export const onQuote = (f: (q: LiveQuote) => void) => {
  quotes.add(f);
  return () => void quotes.delete(f);
};

/** Escucha los cambios del servidor; al reconectar, actualiza todo por si se perdió algo. */
export function listen(onNotice: (n: Notice) => void, onLine: (up: boolean) => void): () => void {
  const source = new EventSource("/api/eventos");
  let opened = false;
  source.onopen = () => {
    onLine(true);
    if (opened) for (const [url, r] of resources) if (r.subs.size) refresh(url);
    opened = true;
  };
  source.onerror = () => onLine(false);
  source.onmessage = (m: MessageEvent<string>) => {
    const e = JSON.parse(m.data) as { type: "cambio"; what: Topic } | { type: "aviso"; notice: Notice } | { type: "vela"; quote: LiveQuote };
    if (e.type === "vela") for (const f of quotes) f(e.quote);
    else if (e.type === "aviso") {
      touch("avisos");
      onNotice(e.notice);
    } else touch(e.what);
  };
  return () => source.close();
}

export const StateContext = createContext<AppState | null>(null);
export const useAppState = () => useContext(StateContext)!;
