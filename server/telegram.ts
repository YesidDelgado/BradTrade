/**
 * Órdenes por Telegram: consultar y parar. Nunca abre operaciones, rearma ni cambia de cuenta: para eso hay que estar en el equipo.
 * Solo atiende el chat privado que la persona configuró; lo demás se descarta sin responder.
 */
import type { Endpoints } from "./config.ts";
import type { Db, Secrets } from "./db.ts";
import type { Notices } from "./notices.ts";

const WAIT_SEC = 25;
/** Un mensaje viejo no se cumple: pudo escribirse con el equipo apagado. */
const LATE_MS = 10 * 60_000;
const HELP = "/estado: qué está haciendo ahora\n/resumen: las últimas 24 horas\n/parar: corta toda orden nueva\n\nPara volver a operar, pulsa Rearmar en tu equipo.";
type Update = { update_id: number; message?: { date?: number; text?: string; chat?: { id?: number; type?: string } } };

export function createTelegram(deps: { db: Db; secrets: Secrets; notices: Notices; endpoints: Endpoints; status(): string; summary(): string; stopped(): boolean; stop(): void }) {
  const { db, secrets, notices, endpoints } = deps;
  const abort = new AbortController();
  let loop: Promise<void> | null = null;

  async function obey(u: Update, chat: string): Promise<void> {
    const m = u.message;
    if (!m || m.chat?.type !== "private" || String(m.chat.id) !== chat) return;
    const text = (m.text ?? "").trim().toLowerCase();
    const word = /^\/?([a-z]+)(?:@\w+)?$/.exec(text)?.[1] ?? "";
    const say = (title: string, body: string) => notices.reply("telegram", title, body).catch(() => undefined);
    if (word === "parar") {
      if (Date.now() - (m.date ?? 0) * 1000 > LATE_MS) return say("No se aplicó", "Tu orden de parar llegó tarde: el equipo estaba apagado o sin internet. Si aún quieres parar, escríbela otra vez.");
      if (deps.stopped()) return say("Ya estaba parado", "No se envía ninguna orden. Para volver a operar, pulsa Rearmar en tu equipo.");
      deps.stop();
      db.audit("yo", "Paró todo desde Telegram");
      return say("Todo parado", "No se envía ninguna orden nueva. Lo que ya estaba abierto se vigila hasta su cierre. Para volver a operar, pulsa Rearmar en tu equipo.");
    }
    if (word === "estado") return say("Estado", deps.status());
    if (word === "resumen") return say("Resumen de las últimas 24 horas", deps.summary());
    if (word === "ayuda" || word === "start") return say("Qué puedes escribir", HELP);
    if (text.startsWith("/")) return say("No conozco esa orden", HELP);
  }

  /** Una lectura. Devuelve cuánto esperar antes de la siguiente, en milisegundos. */
  async function poll(wait = WAIT_SEC): Promise<number> {
    const c = notices.channels().find((x) => x.id === "telegram")!;
    if (!c.enabled || !c.ready || !c.commands) {
      notices.listening(null);
      return 3_000;
    }
    const token = secrets.get("canal.telegram")!;
    const bot = token.split(":")[0];
    const saved = db.getSetting<{ bot: string; next: number }>("telegram.leido");
    let res: Response;
    let body: { result?: unknown };
    try {
      res = await fetch(endpoints.telegram + "/bot" + token + "/getUpdates", { method: "POST", redirect: "error", headers: { "content-type": "application/json" }, body: JSON.stringify({ offset: saved?.bot === bot ? saved.next : 0, timeout: wait, allowed_updates: ["message"] }), signal: AbortSignal.any([abort.signal, AbortSignal.timeout((wait + 10) * 1000)]) });
      body = (await res.json()) as { result?: unknown };
    } catch {
      return 15_000; // sin detalle: la dirección lleva la clave
    }
    if (abort.signal.aborted) return 0;
    if (res.status === 409) {
      notices.listening("Otro programa ya lee los mensajes de este bot. Crea un bot solo para BradTrade.");
      return 300_000;
    }
    if (!res.ok || !Array.isArray(body.result)) {
      notices.listening("Telegram no dejó leer los mensajes (" + res.status + ").");
      return 60_000;
    }
    notices.listening(null);
    for (const u of body.result as Update[]) {
      if (!Number.isInteger(u?.update_id)) continue;
      await obey(u, c.public.chatId);
      db.setSetting("telegram.leido", { bot, next: u.update_id + 1 });
    }
    return 0;
  }
  const rest = (ms: number) =>
    new Promise<void>((r) => {
      const done = () => {
        clearTimeout(t);
        abort.signal.removeEventListener("abort", done);
        r();
      };
      const t = setTimeout(done, ms);
      abort.signal.addEventListener("abort", done);
    });

  return {
    poll,
    run() {
      loop ??= (async () => {
        while (!abort.signal.aborted) {
          const ms = await poll().catch(() => 15_000);
          // Al menos medio segundo: si el servidor contesta enseguida, no se le insiste sin pausa.
          if (!abort.signal.aborted) await rest(Math.max(500, ms));
        }
      })();
    },
    async close() {
      abort.abort();
      await loop;
    },
  };
}
export type Telegram = ReturnType<typeof createTelegram>;
