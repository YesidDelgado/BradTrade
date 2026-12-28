/** Avisos internos y su reenvío a los canales externos que la persona active. */
import nodemailer from "nodemailer";
import type { ChannelId, ChannelState, Notice, NoticeKind } from "../shared/types.ts";
import type { Bus } from "./bus.ts";
import type { Endpoints } from "./config.ts";
import { now, type Db, type Row, type Secrets } from "./db.ts";
import { AppError, errorText } from "./errors.ts";

export type NewNotice = { kind: NoticeKind; level?: Notice["level"]; title: string; body?: string; link?: string; /** Misma clave = no se repite. */ dedupe?: string };
const toNotice = (r: Row): Notice => ({ id: Number(r.id), kind: r.kind as NoticeKind, level: r.level as Notice["level"], title: String(r.title), body: String(r.body), link: r.link as string | null, createdAt: String(r.created_at), read: r.read_at !== null });

type Saved = { enabled: boolean; kinds: NoticeKind[]; public: Record<string, string>; /** Solo Telegram: atiende /estado, /resumen y /parar. */ commands: boolean };
/** Campos de cada canal. Los secretos se guardan cifrados y no vuelven a la interfaz. */
export const CHANNELS: Record<ChannelId, { name: string; fields: string[]; secret: string }> = {
  telegram: { name: "Telegram", fields: ["chatId"], secret: "token" },
  gchat: { name: "Google Chat", fields: [], secret: "webhook" },
  correo: { name: "Correo", fields: ["servidor", "puerto", "usuario", "para"], secret: "clave" },
};
/** Al despertar el equipo la red tarda en volver: lo que no salió se intenta otra vez. */
const RETRY_MS = [20_000, 120_000, 600_000];
/** No se llegó al canal. Un rechazo, en cambio, no se repite: diría lo mismo. */
class Unreached extends AppError {}
const DEFAULT_KINDS: NoticeKind[] = ["resumen", "resultado", "riesgo", "conexion", "sesion", "error"];

export function createNotices(db: Db, bus: Bus, secrets: Secrets, endpoints: Endpoints) {
  const status = new Map<ChannelId, { error: string | null; okAt: string | null }>();
  const saved = (id: ChannelId): Saved => ({ enabled: false, kinds: DEFAULT_KINDS, public: {}, commands: true, ...db.getSetting<Partial<Saved>>("canal." + id) });
  const ready = (id: ChannelId) => secrets.get("canal." + id) !== null && CHANNELS[id].fields.every((f) => saved(id).public[f]);

  async function deliver(id: ChannelId, title: string, body: string) {
    const secret = secrets.get("canal." + id);
    if (!secret || !ready(id)) throw new AppError("Termina de configurar " + CHANNELS[id].name + ".");
    const p = saved(id).public;
    const text = "BradTrade · " + title + (body ? "\n" + body : "");
    if (id === "correo") {
      const port = Number(p.puerto);
      const mail = nodemailer.createTransport({ host: p.servidor, port, secure: port === 465, requireTLS: port !== 465, auth: { user: p.usuario, pass: secret }, connectionTimeout: 15_000 });
      try {
        await mail.sendMail({ from: p.usuario, to: p.para, subject: "BradTrade · " + title, text: body || title });
      } catch (e) {
        if (["EDNS", "ECONNECTION", "ETIMEDOUT", "ESOCKET"].includes(String((e as { code?: string }).code))) throw new Unreached("No se pudo llegar al servidor de correo.", 502);
        throw e;
      }
      return;
    }
    const url = id === "telegram" ? endpoints.telegram + "/bot" + secret + "/sendMessage" : secret;
    let res: Response;
    try {
      res = await fetch(url, { method: "POST", redirect: "error", headers: { "content-type": "application/json" }, body: JSON.stringify(id === "telegram" ? { chat_id: p.chatId, text } : { text }), signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new Unreached("No se pudo llegar a " + CHANNELS[id].name + ".", 502); // sin detalle: la dirección lleva la clave
    }
    if (!res.ok) throw new AppError(CHANNELS[id].name + " rechazó el mensaje (" + res.status + ").", 502);
  }
  async function send(id: ChannelId, title: string, body: string) {
    try {
      await deliver(id, title, body);
      status.set(id, { error: null, okAt: now() });
    } catch (e) {
      status.set(id, { error: errorText(e), okAt: status.get(id)?.okAt ?? null });
      throw e;
    }
  }

  const waiting = new Set<NodeJS.Timeout>();
  function push(id: ChannelId, title: string, body: string, tries = 0) {
    send(id, title, body).catch((e: unknown) => {
      if (!(e instanceof Unreached) || tries >= RETRY_MS.length || closed) return; // queda en el estado del canal
      const timer = setTimeout(() => {
        waiting.delete(timer);
        if (saved(id).enabled) push(id, title, body, tries + 1);
      }, RETRY_MS[tries]);
      timer.unref();
      waiting.add(timer);
    });
  }
  let closed = false;
  let deaf: string | null = null;

  return {
    add(n: NewNotice): Notice | null {
      const row = db.get("INSERT INTO notices(kind,level,title,body,link,dedupe,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(dedupe) DO NOTHING RETURNING *", n.kind, n.level ?? "info", n.title, n.body ?? "", n.link ?? null, n.dedupe ?? null, now());
      if (!row) return null;
      const notice = toNotice(row);
      bus.emit({ type: "aviso", notice });
      for (const id of Object.keys(CHANNELS) as ChannelId[]) {
        const s = saved(id);
        if (s.enabled && s.kinds.includes(n.kind)) push(id, n.title, n.body ?? "");
      }
      return notice;
    },
    list: (limit = 200) => db.all("SELECT * FROM notices ORDER BY id DESC LIMIT ?", limit).map(toNotice),
    unread: () => Number(db.get("SELECT count(*) n FROM notices WHERE read_at IS NULL")!.n),
    markRead(id?: number) {
      if (id === undefined) db.run("UPDATE notices SET read_at=? WHERE read_at IS NULL", now());
      else db.run("UPDATE notices SET read_at=? WHERE id=? AND read_at IS NULL", now(), id);
      bus.changed("avisos", "estado");
    },
    /** Permite que un aviso con esta clave vuelva a salir: la situación se resolvió. */
    forget: (dedupe: string) => void db.run("UPDATE notices SET dedupe=NULL WHERE dedupe=?", dedupe),
    channels: (): ChannelState[] =>
      (Object.keys(CHANNELS) as ChannelId[]).map((id) => ({ id, name: CHANNELS[id].name, ready: ready(id), enabled: saved(id).enabled, kinds: saved(id).kinds, public: saved(id).public, commands: id === "telegram" && saved(id).commands, commandsError: id === "telegram" ? deaf : null, lastError: status.get(id)?.error ?? null, lastOkAt: status.get(id)?.okAt ?? null })),
    saveChannel(id: ChannelId, input: { enabled: boolean; kinds: NoticeKind[]; public: Record<string, string>; secret?: string; commands?: boolean }) {
      const secret = input.secret?.trim();
      const prev = saved(id);
      const pub = Object.fromEntries(CHANNELS[id].fields.map((f) => [f, (input.public[f] ?? "").trim()]));
      if (id === "telegram" && secret && !/^\d+:[\w-]{20,}$/.test(secret)) throw new AppError("Ese token de Telegram no parece válido.");
      if (id === "gchat" && secret && !/^https:\/\/chat\.googleapis\.com\/v1\/spaces\/\S+$/.test(secret)) throw new AppError("Pega el enlace de webhook de un espacio de Google Chat.");
      if (id === "correo" && pub.puerto && !/^\d{2,5}$/.test(pub.puerto)) throw new AppError("El puerto debe ser un número.");
      // La clave del correo se dio para ese servidor: si cambia, hay que escribirla de nuevo.
      if (id === "correo" && pub.servidor !== prev.public.servidor && !secret) secrets.delete("canal.correo");
      if (secret) secrets.set("canal." + id, secret);
      db.setSetting("canal." + id, { enabled: input.enabled, kinds: input.kinds, public: pub, commands: input.commands ?? prev.commands } satisfies Saved);
      db.audit("yo", "Configuró " + CHANNELS[id].name, input.enabled ? "Activo" : "Inactivo");
    },
    forgetChannel(id: ChannelId) {
      secrets.delete("canal." + id);
      db.setSetting("canal." + id, null);
      status.delete(id);
      db.audit("yo", "Quitó " + CHANNELS[id].name);
    },
    test: (id: ChannelId) => send(id, "Prueba", "Este canal quedó conectado."),
    /** Responde por un canal sin dejar un aviso. */
    reply: (id: ChannelId, title: string, body: string) => send(id, title, body),
    /** Por qué no se pueden leer las órdenes del chat. */
    listening(error: string | null) {
      if (error === deaf) return;
      deaf = error;
      bus.changed("avisos");
    },
    close() {
      closed = true;
      waiting.forEach(clearTimeout);
    },
  };
}
export type Notices = ReturnType<typeof createNotices>;
