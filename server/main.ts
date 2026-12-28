/** Arranque: busca un puerto libre, deja anotado dónde quedó y abre el navegador. */
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createApp, type AppOptions, type BradTrade } from "./app.ts";
import type { Config } from "./config.ts";

export type Runtime = { url: string; pid: number; controlToken: string };
export const runtimeFile = (dataDir: string) => path.join(dataDir, "en-marcha.json");

export function openInBrowser(url: string) {
  const [cmd, args] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  const child = spawn(cmd as string, args as string[], { stdio: "ignore", detached: true });
  child.on("error", () => console.log("Abre esta dirección en tu navegador: " + url));
  child.unref();
}

/** Prueba el puerto preferido y los siguientes. Nunca cierra lo que ya esté usando uno. */
async function listen(brad: BradTrade, config: Config): Promise<number> {
  for (let i = 0; ; i++) {
    const port = config.port === 0 ? 0 : config.port + i;
    try {
      await brad.app.listen({ host: "127.0.0.1", port });
      return (brad.app.server.address() as { port: number }).port;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if ((code !== "EADDRINUSE" && code !== "EACCES") || i >= config.portTries) throw e;
    }
  }
}

/** front: dirección de la interfaz si no la sirve este servidor (desarrollo). */
export async function start(config: Config, options: AppOptions & { front?: string } = {}) {
  let url = "";
  let closing: Promise<void> | null = null;
  const file = runtimeFile(config.dataDir);
  const enter = () => (options.front ?? url) + "/entrar?llave=" + brad.key;
  const brad: BradTrade = await createApp(config, { ...options, onOpen: () => openInBrowser(enter()), onShutdown: () => void stop().then(() => process.exit(0)) });
  const port = await listen(brad, config);
  url = "http://127.0.0.1:" + port;
  writeFileSync(file, JSON.stringify({ url, pid: process.pid, controlToken: brad.controlToken } satisfies Runtime), { mode: 0o600 });
  function stop(): Promise<void> {
    rmSync(file, { force: true });
    return (closing ??= brad.close());
  }
  void brad.run().catch((e: unknown) => console.error("[conexión]", e instanceof Error ? e.message : e));
  if (config.openBrowser) openInBrowser(enter());
  return { brad, url, stop };
}
