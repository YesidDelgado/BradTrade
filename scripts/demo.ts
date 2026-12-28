/** Abre BradTrade con datos inventados, sin cuenta. Usa su propia carpeta y su propio puerto, y al cerrar no deja nada. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadConfig } from "../server/config.ts";
import { errorText } from "../server/errors.ts";
import { openInBrowser, start } from "../server/main.ts";
import { startFake } from "../tests/fake.ts";
import { ensureBuilt } from "./build.ts";
import { prepareDemo } from "./demo-data.ts";

const dataDir = mkdtempSync(path.join(tmpdir(), "bradtrade-demostracion-"));
// Al salir, sea como sea que se cierre.
process.on("exit", () => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
try {
  await ensureBuilt();
  const fake = await startFake();
  const own = loadConfig();
  const port = own.port === 0 ? 0 : own.port + 100;
  // Nada sale del equipo: todos los servicios son los ficticios.
  const { brad, url, stop } = await start({ ...own, dataDir, port, openBrowser: false, endpoints: { ...fake.endpoints, feeds: fake.endpoints.feeds.slice(0, 1) } }, { masterKey: randomBytes(32), showcase: true, labCandles: 12_000, surveyCandles: 3_000 });
  const demo = await prepareDemo(brad, fake);
  if (own.openBrowser) openInBrowser(url + "/entrar?llave=" + brad.key);
  console.log("\n  Demostración de BradTrade en " + url + "\n  Precios, saldo y operaciones son inventados.\n\n  Para cerrarla y borrar sus datos: Ctrl + C.\n");
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => {
      demo.stop();
      void stop().finally(() => process.exit(0));
    });
} catch (e) {
  console.error("\nLa demostración no pudo iniciar: " + errorText(e) + "\n");
  process.exit(1);
}
