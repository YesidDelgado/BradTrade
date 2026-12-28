import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AuditEntry, Env, Settings } from "../shared/types.ts";
import type { Sealer } from "./vault.ts";

const FOLDER = path.join(import.meta.dirname, "migrations");
const MIGRATIONS = readdirSync(FOLDER).filter((n) => n.endsWith(".sql")).sort().map((n) => readFileSync(path.join(FOLDER, n), "utf8"));

export const DEFAULT_SETTINGS: Settings = { scanTimeframe: 300, scanSeconds: 30, scanMax: 60, publicData: true, aiVeto: false, news: true };

export type Row = Record<string, string | number | null>;
export type Db = ReturnType<typeof openDb>;
export const now = () => new Date().toISOString();

export function openDb(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(path.join(dataDir, "bradtrade.db"));
  sql.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const version = (sql.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (version > MIGRATIONS.length) throw new Error("Estos datos son de una versión más nueva de BradTrade. Actualiza la aplicación.");
  const tx = <T>(work: () => T): T => {
    sql.exec("BEGIN IMMEDIATE");
    try {
      const r = work();
      sql.exec("COMMIT");
      return r;
    } catch (e) {
      sql.exec("ROLLBACK");
      throw e;
    }
  };
  for (let v = version; v < MIGRATIONS.length; v++) {
    tx(() => {
      sql.exec(MIGRATIONS[v]);
      sql.exec("PRAGMA user_version=" + (v + 1));
    });
  }

  const getSetting = <T>(key: string): T | null => {
    const row = sql.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : null;
  };
  const setSetting = (key: string, value: unknown) => void sql.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, JSON.stringify(value));

  return {
    sql,
    tx,
    close: () => sql.close(),
    getSetting,
    setSetting,
    all: (q: string, ...args: (string | number | null)[]) => sql.prepare(q).all(...args) as Row[],
    get: (q: string, ...args: (string | number | null)[]) => sql.prepare(q).get(...args) as Row | undefined,
    run: (q: string, ...args: (string | number | null)[]) => sql.prepare(q).run(...args),
    settings: (): Settings => ({ ...DEFAULT_SETTINGS, ...getSetting<Partial<Settings>>("ajustes") }),
    hasSealedData: () => Boolean(sql.prepare("SELECT 1 FROM secrets LIMIT 1").get()),
    audit(actor: AuditEntry["actor"], action: string, detail = "", env: Env | null = null) {
      sql.prepare("INSERT INTO audit(at,actor,action,detail,env) VALUES(?,?,?,?,?)").run(now(), actor, action, detail.slice(0, 800), env);
    },
    auditList: (limit = 300): AuditEntry[] => sql.prepare("SELECT * FROM audit ORDER BY id DESC LIMIT ?").all(limit) as unknown as AuditEntry[],
  };
}

export type Secrets = { get(name: string): string | null; set(name: string, value: string): void; delete(name: string): void };
export function createSecrets(db: Db, sealer: Sealer): Secrets {
  return {
    get(name) {
      const row = db.get("SELECT sealed FROM secrets WHERE name=?", name);
      return row ? sealer.open("secreto:" + name, String(row.sealed)) : null;
    },
    set: (name, value) => void db.run("INSERT INTO secrets(name,sealed) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET sealed=excluded.sealed", name, sealer.seal("secreto:" + name, value)),
    delete: (name) => void db.run("DELETE FROM secrets WHERE name=?", name),
  };
}
