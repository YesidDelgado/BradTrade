/**
 * Proveedores de IA intercambiables y enrutador. Cada proveedor guarda su clave cifrada, un modelo ágil y uno potente.
 * El enrutador elige según la tarea, las fallas recientes, la demora y el precio que la persona haya escrito.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createGoogle } from "@ai-sdk/google";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError, generateText, stepCountIs, tool, type LanguageModel, type ToolSet } from "ai";
import { z } from "zod";
import type { AiConfig, AiRun, AiState, Effort, ModelRef, ProviderInfo } from "../../shared/types.ts";
import type { Bus } from "../bus.ts";
import { now, type Db, type Row, type Secrets } from "../db.ts";
import { AppError, errorText } from "../errors.ts";

type Kind = "openai" | "anthropic" | "google" | "deepseek" | "mistral" | "compatible";
type Provider = { id: string; name: string; kind: Kind; hint: string; keyUrl: string | null; url: string; needsKey: boolean; needsUrl?: boolean; local?: boolean };

export const PROVIDERS: Provider[] = [
  { id: "anthropic", name: "Claude", kind: "anthropic", hint: "Anthropic", keyUrl: "https://console.anthropic.com/settings/keys", url: "https://api.anthropic.com/v1", needsKey: true },
  { id: "openai", name: "ChatGPT", kind: "openai", hint: "OpenAI", keyUrl: "https://platform.openai.com/api-keys", url: "https://api.openai.com/v1", needsKey: true },
  { id: "google", name: "Gemini", kind: "google", hint: "Google AI Studio", keyUrl: "https://aistudio.google.com/apikey", url: "https://generativelanguage.googleapis.com/v1beta", needsKey: true },
  { id: "deepseek", name: "DeepSeek", kind: "deepseek", hint: "DeepSeek", keyUrl: "https://platform.deepseek.com/api_keys", url: "https://api.deepseek.com", needsKey: true },
  { id: "mistral", name: "Mistral", kind: "mistral", hint: "Mistral AI", keyUrl: "https://console.mistral.ai/api-keys", url: "https://api.mistral.ai/v1", needsKey: true },
  { id: "xai", name: "Grok", kind: "compatible", hint: "xAI", keyUrl: "https://console.x.ai", url: "https://api.x.ai/v1", needsKey: true },
  { id: "groq", name: "Groq", kind: "compatible", hint: "Modelos abiertos, muy rápido", keyUrl: "https://console.groq.com/keys", url: "https://api.groq.com/openai/v1", needsKey: true },
  { id: "openrouter", name: "OpenRouter", kind: "compatible", hint: "Muchos modelos con una sola clave", keyUrl: "https://openrouter.ai/settings/keys", url: "https://openrouter.ai/api/v1", needsKey: true },
  { id: "ollama", name: "Ollama", kind: "compatible", hint: "En tu equipo, sin clave", keyUrl: null, url: "http://127.0.0.1:11434/v1", needsKey: false, local: true },
  { id: "otro", name: "Otro compatible", kind: "compatible", hint: "Cualquier servicio con API estilo OpenAI", keyUrl: null, url: "", needsKey: false, needsUrl: true },
];


type Saved = { fast: string | null; strong: string | null; url: string | null; effort: Effort; maxTokens: number; priceIn: number | null; priceOut: number | null };
const EMPTY: Saved = { fast: null, strong: null, url: null, effort: "auto", maxTokens: 4000, priceIn: null, priceOut: null };
const secretName = (id: string) => "ia." + id;
const FAIL_MS = 5 * 60_000;

/** https en cualquier parte; http solo en este equipo o en la red privada, para no enviar claves en claro. */
export function checkBaseUrl(raw: string): string {
  if (!URL.canParse(raw.trim())) throw new AppError("La dirección del servicio no es válida.");
  const url = new URL(raw.trim());
  const priv = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && priv)) throw new AppError("Usa una dirección https (http solo vale en tu equipo o red local).");
  if (url.username || url.password) throw new AppError("La dirección no debe llevar usuario ni clave.");
  return (url.origin + url.pathname).replace(/\/+$/, "");
}

/** Traduce los errores del proveedor a algo accionable. */
export function aiErrorText(e: unknown): string {
  const cause = e instanceof Error && "lastError" in e ? (e as { lastError: unknown }).lastError : e;
  if (APICallError.isInstance(cause)) {
    const s = cause.statusCode;
    const detail = cause.message.replace(/\s+/g, " ").slice(0, 200);
    if (s === 401 || s === 403) return "El proveedor de IA rechazó la clave. Revísala en Ajustes, Inteligencia artificial.";
    if (s === 402) return "La cuenta del proveedor de IA no tiene saldo.";
    if (s === 404) return "El modelo elegido no existe o tu cuenta no tiene acceso. Elige otro en Ajustes, Inteligencia artificial.";
    if (s === 429) return "El proveedor de IA llegó a su límite de uso o no tiene saldo. " + detail;
    if (s && s >= 500) return "El proveedor de IA tiene problemas en este momento. Intenta de nuevo.";
    if (s === undefined) return "No se pudo llegar al proveedor de IA. Revisa la conexión" + (/127\.0\.0\.1|localhost/.test(cause.url) ? " y que el programa local esté abierto." : ".");
    return "El proveedor de IA rechazó la solicitud: " + detail;
  }
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) return "El proveedor de IA tardó demasiado.";
  return "No se pudo usar la IA: " + errorText(e).slice(0, 200);
}


/** 1: respuesta corta. 2: análisis normal. 3: razonamiento largo. */
export type Complexity = 1 | 2 | 3;
export type AskOptions = {
  agent: string;
  task: string;
  instructions: string;
  prompt: string;
  complexity: Complexity;
  tools?: ToolSet;
  maxSteps?: number;
  timeoutMs?: number;
  /** Elección de la persona para este agente: se respeta. */
  provider?: string | null;
  model?: string | null;
  effort?: Effort;
  signal?: AbortSignal;
};
type Route = { p: Provider; model: string; effort: Exclude<Effort, "auto">; why: string };
export const toRun = (r: Row): AiRun => ({ id: Number(r.id), at: String(r.at), agent: String(r.agent), task: String(r.task), provider: String(r.provider), model: String(r.model), effort: String(r.effort), why: String(r.why), tokensIn: Number(r.tokens_in), tokensOut: Number(r.tokens_out), cost: r.cost as number | null, ms: Number(r.ms), ok: r.ok === 1, output: String(r.output), error: r.error as string | null });

export function createAi(db: Db, secrets: Secrets, bus: Bus) {
  const health = new Map<string, { failedAt: number; error: string | null; latency: number | null }>();
  const find = (id: string): Provider => {
    const p = PROVIDERS.find((x) => x.id === id);
    if (!p) throw new AppError("Ese proveedor no existe.", 404);
    return p;
  };
  const savedAll = () => db.getSetting<Record<string, Partial<Saved>>>("ia.proveedores") ?? {};
  const saved = (id: string): Saved => ({ ...EMPTY, ...savedAll()[id] });
  const urlOf = (p: Provider) => (p.needsUrl || p.local ? (saved(p.id).url ?? p.url) : p.url);
  const config = (): AiConfig => ({ routing: "automatico", primary: null, fallback: null, ...db.getSetting<Partial<AiConfig>>("ia.config") });

  const info = (p: Provider): ProviderInfo => {
    const { url: _u, ...s } = saved(p.id);
    const hasKey = secrets.get(secretName(p.id)) !== null;
    const h = health.get(p.id);
    return { id: p.id, name: p.name, hint: p.hint, keyUrl: p.keyUrl, needsKey: p.needsKey, needsUrl: Boolean(p.needsUrl), local: Boolean(p.local), baseUrl: p.needsUrl || p.local ? urlOf(p) || null : null, ...s, hasKey, ready: Boolean(s.fast ?? s.strong) && (!p.needsKey || hasKey) && Boolean(urlOf(p)), latencyMs: h?.latency ?? null, lastError: h?.error ?? null };
  };

  function requireReach(p: Provider): { url: string; key: string } {
    const key = secrets.get(secretName(p.id)) ?? "";
    if (p.needsKey && !key) throw new AppError("Falta la clave de " + p.name + ".");
    const url = urlOf(p);
    if (!url) throw new AppError("Falta la dirección del servicio.");
    return { url, key };
  }

  function build(p: Provider, model: string): LanguageModel {
    const { url, key } = requireReach(p);
    switch (p.kind) {
      case "openai":
        return createOpenAI({ apiKey: key })(model);
      case "anthropic":
        return createAnthropic({ apiKey: key })(model);
      case "google":
        return createGoogle({ apiKey: key })(model);
      case "deepseek":
        return createDeepSeek({ apiKey: key })(model);
      case "mistral":
        return createMistral({ apiKey: key })(model);
      case "compatible":
        return createOpenAICompatible({ name: p.id, baseURL: url, ...(key ? { apiKey: key } : {}) })(model);
    }
  }

  async function models(id: string): Promise<string[]> {
    const p = find(id);
    const { url, key } = requireReach(p);
    const headers: Record<string, string> = { accept: "application/json" };
    if (p.kind === "anthropic") Object.assign(headers, { "x-api-key": key, "anthropic-version": "2023-06-01" });
    else if (p.kind === "google") headers["x-goog-api-key"] = key;
    else if (key) headers.authorization = "Bearer " + key;
    const query = p.kind === "anthropic" ? "?limit=100" : p.kind === "google" ? "?pageSize=200" : "";
    let res: Response;
    try {
      res = await fetch(url + "/models" + query, { headers, redirect: "error", signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new AppError(p.local ? "No encontré " + p.name + " abierto en " + url + "." : "No se pudo llegar a " + p.name + ". Revisa tu conexión.", 502);
    }
    if (res.status === 401 || res.status === 403 || (p.kind === "google" && res.status === 400)) throw new AppError(p.name + " rechazó la clave.", 400);
    if (!res.ok) throw new AppError(p.name + " respondió con un error (" + res.status + ").", 502);
    const body = (await res.json()) as { data?: Record<string, unknown>[]; models?: Record<string, unknown>[] };
    let list = (body.data ?? body.models ?? []) as Record<string, unknown>[];
    if (p.kind === "google") list = list.filter((m) => (m.supportedGenerationMethods as string[] | undefined)?.includes("generateContent"));
    if (p.kind === "mistral") list = list.filter((m) => (m.capabilities as { completion_chat?: boolean } | undefined)?.completion_chat !== false);
    let ids = list.map((m) => String(m.id ?? m.name ?? "").replace(/^models\//, "")).filter(Boolean);
    if (p.kind === "openai") ids = ids.filter((m) => /^(gpt|chatgpt|o\d)/.test(m) && !/(audio|image|tts|transcribe|realtime|embedding|moderation|instruct|search)/.test(m));
    // Anthropic ya los entrega del más nuevo al más antiguo.
    return p.kind === "anthropic" ? ids : [...new Set(ids)].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  }


  const effortFor = (e: Effort | undefined, p: Provider, c: Complexity): Route["effort"] => {
    const chosen = e && e !== "auto" ? e : saved(p.id).effort;
    return chosen !== "auto" ? chosen : c === 1 ? "none" : c === 2 ? "low" : "high";
  };

  /** Rutas en orden: la primera es la elegida y las demás, el respaldo. */
  function routes(o: Pick<AskOptions, "provider" | "model" | "effort" | "complexity">): Route[] {
    const c = o.complexity;
    const cfg = config();
    const all = PROVIDERS.map((p) => ({ p, i: info(p) })).filter((x) => x.i.ready);
    if (!all.length) throw new AppError("Conecta una IA primero, en Ajustes, Inteligencia artificial.", 409);
    const list: Route[] = [];
    const add = (p: Provider, model: string, why: string) => {
      if (!list.some((r) => r.p.id === p.id && r.model === model)) list.push({ p, model, effort: effortFor(o.effort, p, c), why });
    };
    const ref = (m: ModelRef | null, why: string) => {
      const x = m && all.find((k) => k.p.id === m.provider);
      if (x) add(x.p, m.model, why);
    };
    if (o.provider) {
      const x = all.find((k) => k.p.id === o.provider);
      if (!x) throw new AppError("El proveedor asignado a este agente no está listo.", 409);
      add(x.p, o.model ?? (c === 1 ? (x.i.fast ?? x.i.strong!) : (x.i.strong ?? x.i.fast!)), "Asignado por ti");
      ref(cfg.fallback, "Modelo alternativo"); // solo entra si el asignado falla
      return list;
    }
    if (cfg.routing === "manual") {
      ref(cfg.primary, "Modelo principal");
      ref(cfg.fallback, "Modelo alternativo");
      if (!list.length) throw new AppError("Elige el modelo principal en Ajustes, Inteligencia artificial.", 409);
      return list;
    }
    const want = c === 1 ? "fast" : "strong";
    const score = ({ p, i }: (typeof all)[number]) => {
      const h = health.get(p.id);
      const failing = h && h.failedAt && Date.now() - h.failedAt < FAIL_MS ? 10 : 0;
      // Sin precio o sin demora conocida, cuenta como término medio: no se inventa un valor.
      const cost = i.priceIn === null || i.priceOut === null ? 0.5 : Math.min(1, (i.priceIn * 3 + i.priceOut) / 60);
      const slow = h?.latency ? Math.min(1, h.latency / 20_000) : 0.5;
      return (i[want] ? 0 : 3) + failing + cost * (c === 3 ? 0.5 : 1) + slow * (c === 1 ? 1 : 0.5);
    };
    for (const { p, i } of all.sort((a, b) => score(a) - score(b)).slice(0, 3)) {
      add(p, i[want] ?? i.fast ?? i.strong!, "Automático: " + (c === 1 ? "tarea corta, modelo ágil" : c === 2 ? "análisis, modelo potente" : "razonamiento largo, modelo potente") + (list.length ? ", respaldo" : ""));
    }
    return list;
  }

  function record(o: AskOptions, r: Route, x: { in: number; out: number; ms: number; output: string; error: string | null }): AiRun {
    const s = saved(r.p.id);
    const cost = s.priceIn === null || s.priceOut === null ? null : (x.in * s.priceIn + x.out * s.priceOut) / 1e6;
    const row = db.get(
      "INSERT INTO ai_runs(at,agent,task,provider,model,effort,why,tokens_in,tokens_out,cost,ms,ok,output,error) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *",
      now(), o.agent, o.task.slice(0, 500), r.p.name, r.model, r.effort, r.why, x.in, x.out, cost, x.ms, x.error ? 0 : 1, x.output.slice(0, 20_000), x.error,
    )!;
    bus.changed("ia");
    return toRun(row);
  }

  /** Ejecuta una tarea por la mejor ruta y, si falla, por la siguiente. Todo intento queda registrado. */
  async function ask(o: AskOptions): Promise<{ run: AiRun; toolCalls: { name: string; input: unknown }[] }> {
    let last: unknown = null;
    for (const r of routes(o)) {
      const started = Date.now();
      try {
        const timeout = AbortSignal.timeout(o.timeoutMs ?? 180_000);
        const res = await generateText({
          model: build(r.p, r.model),
          instructions: o.instructions,
          prompt: o.prompt,
          tools: o.tools,
          stopWhen: stepCountIs(o.maxSteps ?? 1),
          maxOutputTokens: saved(r.p.id).maxTokens,
          maxRetries: 1,
          abortSignal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
          // "none" se deja al valor del proveedor: muchos modelos no aceptan que se lo apaguen.
          ...(r.effort === "none" ? {} : { reasoning: r.effort }),
          ...(r.p.kind === "openai" ? { providerOptions: { openai: { store: false } } } : {}),
        });
        const ms = Date.now() - started;
        const old = health.get(r.p.id)?.latency;
        health.set(r.p.id, { failedAt: 0, error: null, latency: Math.round(old ? old * 0.7 + ms * 0.3 : ms) });
        const run = record(o, r, { in: res.usage.inputTokens ?? 0, out: res.usage.outputTokens ?? 0, ms, output: res.text, error: null });
        return { run, toolCalls: res.steps.flatMap((s) => s.toolCalls.map((k) => ({ name: k.toolName, input: k.input as unknown }))) };
      } catch (e) {
        last = e;
        const text = aiErrorText(e);
        health.set(r.p.id, { failedAt: Date.now(), error: text, latency: health.get(r.p.id)?.latency ?? null });
        record(o, r, { in: 0, out: 0, ms: Date.now() - started, output: "", error: text });
        if (o.signal?.aborted) break;
      }
    }
    throw new AppError(aiErrorText(last), 502);
  }

  return {
    ask,
    routes,
    models,
    state(): AiState {
      const usage = db.all("SELECT substr(at,1,10) day, count(*) n, sum(tokens_in) i, sum(tokens_out) o, sum(cost) c FROM ai_runs WHERE at>=? GROUP BY 1 ORDER BY 1 DESC", new Date(Date.now() - 14 * 86_400_000).toISOString());
      return { config: config(), providers: PROVIDERS.map(info), usage: usage.map((r) => ({ day: String(r.day), requests: Number(r.n), tokensIn: Number(r.i), tokensOut: Number(r.o), cost: r.c as number | null })) };
    },
    summary() {
      const ready = PROVIDERS.map(info).filter((i) => i.ready);
      return { ready: ready.length, active: ready[0] ? (config().routing === "manual" ? (config().primary?.model ?? null) : ready.map((i) => i.name).join(", ")) : null };
    },
    runs: (limit = 100) => db.all("SELECT * FROM ai_runs ORDER BY id DESC LIMIT ?", limit).map(toRun),
    saveConfig(c: AiConfig) {
      if (c.routing === "manual" && !c.primary) throw new AppError("Elige el modelo principal.");
      for (const r of [c.primary, c.fallback]) if (r) find(r.provider);
      db.setSetting("ia.config", c);
      db.audit("yo", "Cambió el enrutamiento de IA", c.routing === "manual" ? "Manual: " + c.primary!.model : "Automático");
      bus.changed("ia", "estado");
    },
    save(id: string, input: Partial<Saved> & { key?: string }) {
      const p = find(id);
      const { key: rawKey, url, ...rest } = input;
      const next: Saved = { ...saved(id), ...rest };
      const key = rawKey?.trim();
      if (url !== undefined && (p.needsUrl || p.local)) {
        const clean = url?.trim() ? checkBaseUrl(url) : null;
        // La clave se dio para otra dirección: no se envía a una distinta sin volver a escribirla.
        if (clean !== next.url && !key) secrets.delete(secretName(id));
        next.url = clean;
      }
      if (key) {
        if (!/^[!-~]{8,500}$/.test(key)) throw new AppError("Esa clave no parece válida.");
        secrets.set(secretName(id), key);
        health.delete(id);
        db.audit("yo", "Guardó la clave de " + p.name);
      }
      next.fast = next.fast?.trim() || null;
      next.strong = next.strong?.trim() || null;
      db.setSetting("ia.proveedores", { ...savedAll(), [id]: next });
      bus.changed("ia", "estado");
    },
    forget(id: string) {
      const p = find(id);
      secrets.delete(secretName(id));
      const all = savedAll();
      delete all[id];
      db.setSetting("ia.proveedores", all);
      const c = config();
      db.setSetting("ia.config", { ...c, primary: c.primary?.provider === id ? null : c.primary, fallback: c.fallback?.provider === id ? null : c.fallback });
      db.audit("yo", "Quitó " + p.name);
      bus.changed("ia", "estado");
    },
    /** Prueba real y barata: que responda y que sepa usar herramientas, porque los agentes las necesitan. */
    async test(id: string): Promise<{ ok: boolean; tools: boolean; message: string }> {
      const p = find(id);
      const model = saved(id).fast ?? saved(id).strong;
      if (!model) throw new AppError("Elige un modelo primero.");
      const o: AskOptions = { agent: "prueba", task: "Prueba de conexión", instructions: "Sigue la instrucción al pie de la letra.", prompt: "Usa la herramienta confirmar con ok=true.", complexity: 1 };
      const r: Route = { p, model, effort: "none", why: "Prueba" };
      const started = Date.now();
      try {
        const res = await generateText({ model: build(p, model), instructions: o.instructions, prompt: o.prompt, maxRetries: 0, abortSignal: AbortSignal.timeout(90_000), tools: { confirmar: tool({ description: "Confirma que la conexión funciona.", inputSchema: z.object({ ok: z.boolean() }) }) }, ...(p.kind === "openai" ? { providerOptions: { openai: { store: false } } } : {}) });
        const tools = res.toolCalls.some((k) => k.toolName === "confirmar");
        health.set(id, { failedAt: 0, error: null, latency: Date.now() - started });
        record(o, r, { in: res.usage.inputTokens ?? 0, out: res.usage.outputTokens ?? 0, ms: Date.now() - started, output: res.text, error: null });
        return { ok: true, tools, message: tools ? "Funciona y sabe usar herramientas." : "Responde, pero no usó la herramienta de prueba: los agentes no podrán consultar datos. Prueba otro modelo." };
      } catch (e) {
        const text = aiErrorText(e);
        health.set(id, { failedAt: Date.now(), error: text, latency: null });
        record(o, r, { in: 0, out: 0, ms: Date.now() - started, output: "", error: text });
        return { ok: false, tools: false, message: text };
      }
    },
  };
}
export type Ai = ReturnType<typeof createAi>;
