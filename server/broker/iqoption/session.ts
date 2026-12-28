/** Sesión de IQ Option de la propia persona: la cookie de sesión. Se guarda cifrada y nunca se registra ni se devuelve. */
export const SESSION_COOKIE = "ssid";

/** ¿Una cookie de este dominio se envía a este servidor? */
export function domainMatches(cookieDomain: string, host: string): boolean {
  const d = cookieDomain.replace(/^\./, "").toLowerCase();
  const h = host.toLowerCase();
  return d.length > 0 && (h === d || (cookieDomain.startsWith(".") && h.endsWith("." + d)));
}

/** Acepta el valor de la cookie, el encabezado Cookie o "Copiar como cURL" (bash o cmd). */
export function parsePasted(raw: string, site: string): string {
  let text = raw.trim();
  if (!text) throw new Error("No pegaste nada.");
  if (/^[\w%.-]{16,512}$/.test(text)) return text;
  const host = new URL(site).hostname;
  if (/^curl/i.test(text)) {
    const url = /https?:\/\/[^\s"'^]+/.exec(text)?.[0];
    const from = url && URL.canParse(url) ? new URL(url).hostname : "";
    if (from !== host && !from.endsWith("." + host)) throw new Error("Lo pegado es de otro sitio. Copia una petición hecha a " + host + ".");
    text = text.replace(/\^([\s\S])/g, "$1");
  }
  const m = /(?:^|[;\s"'])ssid=([^;\s"']{16,512})/.exec(text);
  if (!m) throw new Error("Lo pegado no trae la sesión de IQ Option (cookie ssid).");
  return m[1];
}
