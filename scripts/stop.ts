import { loadConfig } from "../server/config.ts";
import { control, runningInstance } from "./instance.ts";

const running = await runningInstance(loadConfig().dataDir);
if (!running) console.log("BradTrade no está abierto.");
else console.log((await control(running, "apagar")) ? "BradTrade se detuvo." : "No se pudo detener BradTrade. Cierra su ventana.");
