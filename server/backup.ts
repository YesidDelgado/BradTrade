/**
 * Copia diaria de la base en este equipo. Lo cifrado sigue cifrado: la clave está en el llavero, no en la copia.
 * No lleva las velas: ocupan casi todo y se vuelven a descargar.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Db } from "./db.ts";
import { errorText } from "./errors.ts";

const NAME = /^bradtrade-\d{4}-\d{2}-\d{2}(-\d{6})?\.db$/;
const KEEP = 14;

export function createBackup(dataDir: string, db: Db) {
  const folder = path.join(dataDir, "respaldos");
  let error: string | null = null;
  const names = () => (existsSync(folder) ? readdirSync(folder).filter((n) => NAME.test(n)).sort().reverse() : []);
  const day = () => new Date().toLocaleDateString("sv-SE");
  function save(name: string) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const file = path.join(folder, name);
    rmSync(file + ".tmp", { force: true });
    db.sql.prepare("VACUUM INTO ?").run(file + ".tmp");
    const copy = new DatabaseSync(file + ".tmp");
    try {
      copy.exec("DELETE FROM candles; VACUUM");
    } finally {
      copy.close();
    }
    renameSync(file + ".tmp", file);
    for (const old of names().slice(KEEP)) rmSync(path.join(folder, old), { force: true });
  }
  return {
    daily() {
      try {
        const name = "bradtrade-" + day() + ".db";
        if (!existsSync(path.join(folder, name))) save(name);
        error = null;
      } catch (e) {
        error = errorText(e);
      }
    },
    make: () => save("bradtrade-" + day() + "-" + new Date().toLocaleTimeString("sv-SE").replaceAll(":", "") + ".db"),
    state: () => ({ folder, error, list: names().map((name) => ({ name, bytes: statSync(path.join(folder, name)).size })) }),
  };
}
