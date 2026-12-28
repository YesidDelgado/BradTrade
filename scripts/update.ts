/** Actualiza el código sin tocar los datos: viven en otra carpeta y antes se copian. */
import { execFileSync, execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { loadConfig } from "../server/config.ts";
import { control, runningInstance } from "./instance.ts";

const root = path.join(import.meta.dirname, "..");
/** Órdenes fijas, sin datos de fuera. En Windows npm es un .cmd y necesita la consola. */
const run = (command: string) => void execSync(command, { cwd: root, stdio: "inherit" });
const read = (args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

try {
  const { dataDir } = loadConfig();
  const open = await runningInstance(dataDir);
  if (open) {
    if (!(await control(open, "apagar"))) throw new Error("Cierra BradTrade antes de actualizar.");
    for (let i = 0; i < 40 && (await runningInstance(dataDir)); i++) await new Promise((r) => setTimeout(r, 250));
    console.log("BradTrade se detuvo para actualizar.");
  }
  const base = path.join(dataDir, "bradtrade.db");
  if (existsSync(base)) {
    const db = new DatabaseSync(base);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    mkdirSync(path.join(dataDir, "respaldos"), { recursive: true });
    const copy = path.join(dataDir, "respaldos", "antes-de-actualizar-" + new Date().toISOString().slice(0, 19).replaceAll(":", "") + ".db");
    copyFileSync(base, copy);
    console.log("Copia de tus datos: " + copy);
  }
  let remote = "";
  try {
    if (path.resolve(read(["rev-parse", "--show-toplevel"])) === path.resolve(root)) remote = read(["remote", "get-url", "origin"]);
  } catch {
    // carpeta sin git o sin origen
  }
  if (remote) {
    if (read(["status", "--porcelain", "--untracked-files=no"])) throw new Error("Hay cambios sin guardar en el código. Guárdalos antes de actualizar.");
    run("git pull --ff-only");
  } else console.log("Esta carpeta no tiene un repositorio de origen: se actualizan solo las dependencias y la interfaz.");
  run("npm install --no-audit --no-fund");
  run("npm run build");
  console.log("\nListo. Abre BradTrade con Iniciar-BradTrade o npm start.\n");
} catch (e) {
  console.error("\nNo se pudo actualizar: " + (e instanceof Error ? e.message : e) + "\n");
  process.exit(1);
}
