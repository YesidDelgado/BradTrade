/**
 * Pulso: anota que BradTrade sigue vivo. Si entre dos latidos pasó demasiado, estuvo cerrado o el equipo se suspendió, y se avisa:
 * en ese rato no se vigiló ni se operó.
 */
import type { Db } from "./db.ts";
import { ZONE } from "./exec/risk.ts";
import { localParts } from "./market/calendar.ts";
import type { Notices } from "./notices.ts";

const GAP_MS = 10 * 60_000;
const SAVE_MS = 20_000;
type Beat = { at: number; /** El robot estaba en marcha: había algo que perderse. */ busy: boolean; /** Se cerró bien, no de golpe. */ closed: boolean };
export type Gap = { from: number; to: number; why: string };

export const lasted = (ms: number) => {
  const min = Math.round(ms / 60_000);
  return min < 60 ? min + " min" : Math.floor(min / 60) + " h" + (min % 60 ? " " + (min % 60) + " min" : "");
};
/** "las 2:00" si es de hoy; con el día si no. */
export function when(at: number, now = Date.now()): string {
  const p = localParts(at, ZONE);
  const time = p.time.replace(/^0/, "");
  return p.day === localParts(now, ZONE).day ? "las " + time : "el " + Number(p.day.slice(8)) + "/" + Number(p.day.slice(5, 7)) + " a las " + time;
}

export function createPulse(deps: { db: Db; notices: Notices; busy(): boolean }) {
  const { db, notices } = deps;
  let last = db.getSetting<Beat>("latido");
  let savedAt = 0;
  let first = true;
  const save = (b: Beat) => {
    last = b;
    savedAt = b.at;
    db.setSetting("latido", b);
  };
  return {
    tick(at = Date.now()) {
      if (last && last.busy && at - last.at >= GAP_MS) {
        const why = !first ? "El equipo se suspendió." : last.closed ? "BradTrade estaba cerrado." : "El equipo se apagó o BradTrade se cerró de golpe.";
        db.run("INSERT INTO gaps(from_at,to_at,why) VALUES(?,?,?)", new Date(last.at).toISOString(), new Date(at).toISOString(), why);
        notices.add({ kind: "conexion", level: "aviso", title: "Estuvo detenido " + lasted(at - last.at) + ", desde " + when(last.at, at) + " hasta " + when(at, at), body: why + " En ese rato no vigiló ni operó.", link: "panel" });
      }
      const busy = deps.busy();
      if (first || busy !== last?.busy || at - savedAt >= SAVE_MS || at < savedAt) save({ at, busy, closed: false });
      else last = { ...last, at };
      first = false;
    },
    gaps: (from: number, to: number): Gap[] => db.all("SELECT * FROM gaps WHERE to_at>? AND from_at<? ORDER BY id", new Date(from).toISOString(), new Date(to).toISOString()).map((r) => ({ from: Date.parse(String(r.from_at)), to: Date.parse(String(r.to_at)), why: String(r.why) })),
    close() {
      if (!first) save({ at: Date.now(), busy: last?.busy ?? false, closed: true });
    },
  };
}
export type Pulse = ReturnType<typeof createPulse>;
