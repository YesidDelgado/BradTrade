import os from "node:os";
import path from "node:path";

export const VERSION = "1.3.0";

export type Endpoints = {
  /** Página donde la persona inicia sesión y sitio dueño de la cookie. */
  iqSite: string;
  iqLogin: string;
  iqSocket: string;
  publicRest: string;
  publicSocket: string;
  feeds: { name: string; url: string }[];
  economic: string;
  telegram: string;
};
export const ENDPOINTS: Endpoints = {
  iqSite: "https://iqoption.com",
  iqLogin: "https://iqoption.com/es/login",
  iqSocket: "wss://iqoption.com/echo/websocket",
  // Datos públicos de mercado de Binance: solo lectura, sin cuenta ni clave.
  publicRest: "https://data-api.binance.vision",
  publicSocket: "wss://data-stream.binance.vision",
  feeds: [
    { name: "FXStreet", url: "https://www.fxstreet.com/rss/news" },
    { name: "Investing", url: "https://www.investing.com/rss/news_1.rss" },
    { name: "MarketWatch", url: "https://feeds.content.dowjones.io/public/rss/mw_topstories" },
    { name: "Reserva Federal", url: "https://www.federalreserve.gov/feeds/press_all.xml" },
    { name: "BCE", url: "https://www.ecb.europa.eu/rss/press.html" },
  ],
  economic: "https://nfs.faireconomy.media/ff_calendar_thisweek.json",
  telegram: "https://api.telegram.org",
};

export type Config = {
  dataDir: string;
  port: number;
  /** Puertos siguientes que se prueban si el preferido está ocupado. */
  portTries: number;
  endpoints: Endpoints;
  openBrowser: boolean;
  /** Origen de la interfaz en desarrollo (Vite). */
  devOrigin: string | null;
};

export const option = (name: string, env: NodeJS.ProcessEnv = process.env): string | undefined => env["BRADTRADE_" + name];

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(option("PORT", env) || 4870);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("BRADTRADE_PORT debe ser un número de puerto válido.");
  return {
    dataDir: path.resolve(option("DATA_DIR", env)?.trim() || path.join(os.homedir(), ".bradtrade")),
    port,
    portTries: 20,
    endpoints: ENDPOINTS,
    openBrowser: option("OPEN_BROWSER", env) !== "0",
    devOrigin: null,
  };
}
