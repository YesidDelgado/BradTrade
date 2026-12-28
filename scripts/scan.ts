/** Busca claves y archivos personales en lo que se subiría a git. No imprime lo que encuentra, solo dónde. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const RULES: [name: string, pattern: RegExp][] = [
  ["clave de IA", /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}|AIza[A-Za-z0-9_-]{35}|gsk_[A-Za-z0-9]{40,}|xai-[A-Za-z0-9]{40,})/],
  ["token de Telegram", /\b\d{8,12}:AA[\w-]{30,}/],
  ["webhook de Google Chat", /chat\.googleapis\.com\/v1\/spaces\/[\w-]+\/messages\?key=[\w-]{20,}/],
  ["sesión de IQ Option", /\bssid=[A-Za-z0-9]{24,}/],
  ["token", /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.|\bgh[pousr]_[A-Za-z0-9]{36}/],
  ["llave privada", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["dirección con contraseña", /https?:\/\/[^\s/:@"']+:[^\s/@"']+@/],
];
const PERSONAL = /(?:\.(?:xlsx?|csv|db|sqlite3?|pem|key)|(?:^|\/)\.env(?:\.[^/]+)?|(?:^|\/)client_secret[^/]*\.json)$|(?:^|\/)\.(?:bradtrade|claude)\//i;

/** Qué problema tiene un archivo, o null. */
export function problem(name: string, text: string): string | null {
  if (PERSONAL.test(name)) return "archivo personal";
  return RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const root = path.join(import.meta.dirname, "..");
  let names: string[];
  try {
    names = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\0");
  } catch {
    console.log("Esta carpeta no usa git: no hay nada que revisar.");
    process.exit(0);
  }
  const found = names.filter((n) => n && existsSync(path.join(root, n))).flatMap((n) => {
    const why = problem(n, /\.(?:png|woff2)$/.test(n) ? "" : readFileSync(path.join(root, n), "utf8"));
    return why ? [n + ": " + why] : [];
  });
  if (found.length) {
    console.error("No subas esto todavía:\n  " + found.join("\n  "));
    process.exit(1);
  }
  console.log("Sin claves ni archivos personales.");
}
