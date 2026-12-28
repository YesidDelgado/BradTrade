/** Desarrollo: servidor en un puerto e interfaz con recarga en vivo en otro. */
import path from "node:path";
import { createServer } from "vite";
import { loadConfig } from "../server/config.ts";
import { errorText } from "../server/errors.ts";
import { start } from "../server/main.ts";
import { runningInstance } from "./instance.ts";

const FRONT = "http://127.0.0.1:5187";
try {
  const config = loadConfig();
  if (await runningInstance(config.dataDir)) throw new Error("BradTrade ya está abierto. Ciérralo con npm run stop.");
  const { url, stop } = await start({ ...config, openBrowser: false, devOrigin: FRONT }, { front: FRONT });
  const target = { target: url, changeOrigin: true };
  const vite = await createServer({ configFile: path.join(import.meta.dirname, "..", "vite.config.ts"), server: { host: "127.0.0.1", port: 5187, strictPort: true, proxy: { "/api": target, "/entrar": target } } });
  await vite.listen();
  const running = await runningInstance(config.dataDir);
  if (running && config.openBrowser) await fetch(url + "/api/control/abrir", { method: "POST", headers: { authorization: "Bearer " + running.controlToken } });
  console.log("\n  Interfaz: " + FRONT + "\n  Servidor: " + url + " (reinicia este comando si cambias server/ o shared/)\n");
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void Promise.all([vite.close(), stop()]).then(() => process.exit(0)));
} catch (e) {
  console.error("\nNo se pudo iniciar: " + errorText(e) + "\n");
  process.exit(1);
}
