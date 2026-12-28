/**
 * Inicio de sesión por ventana: abre el Chrome o Edge instalado con un perfil propio de BradTrade. La persona escribe sus
 * datos en la página de IQ Option (BradTrade no los ve) y, cuando hay sesión, solo se copia la cookie de sesión de ese sitio.
 * Se habla con el navegador por tubería privada: no queda ningún puerto de depuración abierto.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { option } from "../../config.ts";
import { domainMatches, SESSION_COOKIE } from "./session.ts";

export function findBrowser(env: NodeJS.ProcessEnv = process.env): string | null {
  const list: string[] = [];
  const chosen = option("BROWSER", env);
  if (chosen) list.push(chosen);
  if (process.platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((r): r is string => Boolean(r));
    for (const tail of ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe"]) {
      for (const root of roots) list.push(path.join(root, tail));
    }
  } else if (process.platform === "darwin") {
    list.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
  } else {
    list.push("/usr/bin/google-chrome", "/usr/bin/microsoft-edge", "/usr/bin/chromium", "/usr/bin/chromium-browser");
  }
  return list.find((p) => existsSync(p)) ?? null;
}

type Pipe = { send<T>(method: string, params?: object): Promise<T>; dispose(reason: string): void };

/** Protocolo de DevTools por tubería: mensajes JSON separados por un byte nulo. */
function connectPipe(out: Writable, input: Readable): Pipe {
  let seq = 0;
  let buffer = "";
  const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  const dispose = (reason: string) => {
    for (const w of waiting.values()) w.reject(new Error(reason));
    waiting.clear();
  };
  input.setEncoding("utf8");
  input.on("data", (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\0"); end >= 0; end = buffer.indexOf("\0")) {
      const msg = JSON.parse(buffer.slice(0, end)) as { id?: number; result?: unknown; error?: { message: string } };
      buffer = buffer.slice(end + 1);
      const w = msg.id === undefined ? undefined : waiting.get(msg.id);
      if (!w) continue;
      waiting.delete(msg.id!);
      if (msg.error) w.reject(new Error(msg.error.message));
      else w.resolve(msg.result);
    }
  });
  input.on("error", () => dispose("El navegador se cerró."));
  out.on("error", () => dispose("El navegador se cerró."));
  return {
    send<T>(method: string, params: object = {}) {
      const id = ++seq;
      return new Promise<T>((resolve, reject) => {
        waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
        out.write(JSON.stringify({ id, method, params }) + "\0");
      });
    },
    dispose,
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Cookie = { name: string; value: string; domain: string };
export type LoginOptions = {
  /** Sitio dueño de la cookie y página donde empieza la ventana. */
  site: string;
  page: string;
  profileDir: string;
  /** Comprueba con el servidor si la sesión ya identifica a una persona. */
  verify(ssid: string): Promise<boolean>;
  signal: AbortSignal;
  timeoutMs?: number;
  /** Solo pruebas. */
  extraArgs?: string[];
};

export async function loginWithWindow(o: LoginOptions): Promise<string> {
  const exe = findBrowser();
  if (!exe) throw new Error("No encontré Chrome ni Edge. Instala uno o conecta pegando la sesión.");
  await mkdir(o.profileDir, { recursive: true, mode: 0o700 });
  const host = new URL(o.site).hostname;
  const child: ChildProcess = spawn(
    exe,
    [
      "--user-data-dir=" + o.profileDir,
      "--remote-debugging-pipe",
      "--no-first-run",
      "--no-default-browser-check",
      ...(o.extraArgs ?? []),
      o.page,
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: false },
  );
  let closed = false;
  let failure: Error | null = null;
  const kill = () => void child.kill();
  process.once("exit", kill);
  const pipe = connectPipe(child.stdio[3] as Writable, child.stdio[4] as Readable);
  child.once("error", (e) => {
    failure = e;
    closed = true;
    pipe.dispose("No se pudo abrir el navegador.");
  });
  child.once("exit", () => {
    closed = true;
    pipe.dispose("El navegador se cerró.");
  });

  const deadline = Date.now() + (o.timeoutMs ?? 10 * 60_000);
  let lastTried = "";
  try {
    while (Date.now() < deadline) {
      if (o.signal.aborted) throw new Error("Cancelaste el inicio de sesión.");
      if (closed) throw new Error(failure ? "No se pudo abrir el navegador: " + (failure as Error).message : "La ventana se cerró antes de terminar el inicio de sesión.");
      const all = await pipe.send<{ cookies: Cookie[] }>("Storage.getCookies").catch(() => null);
      if (all) {
        const ssid = all.cookies.find((c) => c.name === SESSION_COOKIE && domainMatches(c.domain, host))?.value ?? "";
        if (ssid && ssid !== lastTried) {
          lastTried = ssid;
          if (await o.verify(ssid).catch(() => false)) return ssid;
        }
      }
      await wait(1500);
    }
    throw new Error("Se agotó el tiempo para iniciar sesión (10 minutos).");
  } finally {
    if (!closed) {
      await Promise.race([pipe.send("Browser.close").catch(() => undefined), wait(3000)]);
      for (let i = 0; i < 20 && !closed; i++) await wait(100);
      if (!closed) kill();
    }
    process.off("exit", kill);
  }
}
