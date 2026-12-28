/** Noticias por RSS y calendario económico de la semana. Solo títulos y enlaces, con su fuente. */
import { createHash } from "node:crypto";
import type { EconomicEvent, NewsItem } from "../../shared/types.ts";
import type { Bus } from "../bus.ts";
import type { Endpoints } from "../config.ts";
import type { Db } from "../db.ts";
import { errorText } from "../errors.ts";
import { parseEvents } from "./calendar.ts";

const EVERY_MS = 10 * 60_000;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const clean = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
      if (e[0] !== "#") return ENTITIES[e] ?? m;
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    })
    .replace(/\s+/g, " ")
    .trim();

const TAGS: [string, RegExp][] = [
  ["USD", /\b(dollar|fed|fomc|powell|treasur|u\.?s\.? (jobs|cpi|inflation|economy)|payrolls|dxy)\b/i],
  ["EUR", /\b(euro|ecb|lagarde|eurozone|german|bund)\b/i],
  ["GBP", /\b(pound|sterling|boe|bank of england|uk (cpi|gdp|inflation))\b/i],
  ["JPY", /\b(yen|boj|bank of japan|japan)\b/i],
  ["AUD", /\b(aussie|rba|australian dollar)\b/i],
  ["NZD", /\b(kiwi|rbnz|new zealand dollar)\b/i],
  ["CAD", /\b(loonie|canadian dollar|bank of canada|boc)\b/i],
  ["CHF", /\b(swiss franc|snb)\b/i],
  ["Oro", /\b(gold|xau)\b/i],
  ["Petróleo", /\b(oil|crude|brent|wti|opec)\b/i],
  ["Cripto", /\b(bitcoin|btc|ethereum|crypto|xrp|solana)\b/i],
  ["Bolsas", /\b(stocks?|nasdaq|s&p|dow|equit|nikkei|dax)\b/i],
];

export function parseFeed(xml: string, source: string, limit = 25): NewsItem[] {
  const pick = (block: string, tag: string) => clean(new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">", "i").exec(block)?.[1] ?? "");
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].slice(0, limit).flatMap(([block]): NewsItem[] => {
    const title = pick(block, "title").slice(0, 300);
    const link = pick(block, "link");
    const raw = pick(block, "pubDate") || pick(block, "dc:date");
    // Algunas fuentes dan la hora UTC sin zona.
    const at = Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(raw) ? raw.replace(" ", "T") + "Z" : raw);
    if (!title || !/^https?:\/\//.test(link) || !Number.isFinite(at)) return [];
    return [{ id: createHash("sha256").update(link).digest("hex").slice(0, 24), title, link, source, at: new Date(Math.min(at, Date.now())).toISOString(), tags: TAGS.filter(([, r]) => r.test(title)).map(([t]) => t) }];
  });
}

export function createNews(deps: { db: Db; bus: Bus; endpoints: Endpoints; enabled(): boolean }) {
  const { db, bus, endpoints } = deps;
  let events = db.getSetting<EconomicEvent[]>("calendario.eventos") ?? [];
  let eventsAt = db.getSetting<number>("calendario.leido") ?? 0;
  let lastAt = 0;
  let running: Promise<void> | null = null;
  const status = new Map<string, string | null>();
  const read = async (url: string) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/rss+xml, application/xml, application/json, text/xml" } });
    if (!res.ok) throw new Error("respondió con un error (" + res.status + ")");
    const text = await res.text();
    if (text.length > 3_000_000) throw new Error("respuesta demasiado grande");
    return text;
  };
  async function load() {
    await Promise.all(
      endpoints.feeds.map(async (f) => {
        try {
          const items = parseFeed(await read(f.url), f.name);
          for (const n of items) db.run("INSERT INTO news(id,title,link,source,at,tags) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING", n.id, n.title, n.link, n.source, n.at, JSON.stringify(n.tags));
          status.set(f.name, items.length ? null : "no trajo titulares");
        } catch (e) {
          status.set(f.name, errorText(e));
        }
      }),
    );
    // Este archivo cambia pocas veces al día: se pide con calma.
    if (Date.now() - eventsAt > 3 * 3_600_000) {
      try {
        const list = parseEvents(JSON.parse(await read(endpoints.economic)));
        if (list.length) {
          events = list;
          eventsAt = Date.now();
          db.setSetting("calendario.eventos", events);
          db.setSetting("calendario.leido", eventsAt);
        }
        status.set("Calendario económico", null);
      } catch (e) {
        status.set("Calendario económico", errorText(e));
      }
    }
    db.run("DELETE FROM news WHERE at < ?", new Date(Date.now() - 14 * 86_400_000).toISOString());
    lastAt = Date.now();
    bus.changed("noticias");
  }
  const refresh = () => (running ??= load().finally(() => (running = null)));
  return {
    refresh,
    tick: () => {
      if (deps.enabled() && Date.now() - lastAt > EVERY_MS) void refresh();
    },
    events: () => events,
    /** Si el calendario no se pudo leer hace poco, la regla de noticias no puede dar garantías. */
    eventsFresh: () => Date.now() - eventsAt < 36 * 3_600_000,
    list: (limit = 120): NewsItem[] => db.all("SELECT * FROM news ORDER BY at DESC LIMIT ?", limit).map((r) => ({ id: String(r.id), title: String(r.title), link: String(r.link), source: String(r.source), at: String(r.at), tags: JSON.parse(String(r.tags)) as string[] })),
    status: () => ({ lastAt: lastAt ? new Date(lastAt).toISOString() : null, sources: [...status].map(([name, error]) => ({ name, error })) }),
    idle: () => running ?? Promise.resolve(),
  };
}
export type News = ReturnType<typeof createNews>;
