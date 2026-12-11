// Gemeinsame Helfer der Market-Intelligence-Skripte.
// Öffentliches Repo, öffentliche Actions-Logs: in CI (GITHUB_ACTIONS=true) nur Zähler und Status ausgeben –
// keine Antworttexte, Domains, Kosten, URLs mit Token oder Umgebungswerte. `info()` ist in CI stumm.
import { existsSync, readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import { SCHEMA } from "../../lib/db-schema.mjs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

export const CI = process.env.GITHUB_ACTIONS === "true";
const readJson = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
export const settings = readJson("../../config/mi/settings.json");
export const marketConfig = readJson("../../config/mi/markets.json");
export const markets = marketConfig.markets;

/** Immer erlaubt: Zähler und Status */
export const status = (msg) => console.log(msg);
/** Nur lokal: Details (Kosten, Domains, Kennzahlen). In GitHub Actions unterdrückt. */
export const info = (msg) => {
  if (!CI) console.log(msg);
};
/** Fehlermeldung ohne Verbindungsdaten, Zugangsdaten oder Token */
export const scrub = (s) =>
  String(s ?? "")
    .replace(/postgres(ql)?:\/\/\S+/gi, "[verbindung]")
    .replace(/(token|key|password|passwort|secret)=([^&\s]+)/gi, "$1=[entfernt]")
    .replace(/Basic\s+[A-Za-z0-9+/=]+/g, "Basic [entfernt]")
    .slice(0, 300);

export function fail(msg) {
  console.error(scrub(msg));
  process.exit(1);
}

/** --name wert / --flag */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const [k, inline] = a.slice(2).split("=", 2);
    if (inline !== undefined) out[k] = inline;
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) out[k] = argv[++i];
    else out[k] = true;
  }
  return out;
}

export const envTrue = (name) => process.env[name] === "true";
export const envList = (name) =>
  String(process.env[name] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** Datenbank (Neon). null, wenn keine Verbindung konfiguriert ist. */
export function database() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL_UNPOOLED;
  if (!url) return null;
  const client = neon(url);
  let ready = null;
  const q = async (text, params = []) => {
    try {
      return await client.query(text, params);
    } catch (err) {
      throw new Error(`Datenbankfehler: ${scrub(err instanceof Error ? err.message : err)}`);
    }
  };
  return {
    async query(text, params = []) {
      ready ??= (async () => {
        for (const s of SCHEMA) await q(s);
      })();
      await ready;
      return q(text, params);
    },
  };
}

/** Märkte aus --markets a,b (oder alle). Unbekannte IDs → Abbruch. */
export function selectMarkets(arg) {
  if (!arg || arg === true) return markets;
  const ids = String(arg).split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = ids.filter((id) => !markets.some((m) => m.market_id === id));
  if (unknown.length) fail(`Unbekannte market_id: ${unknown.join(", ")}`);
  return markets.filter((m) => ids.includes(m.market_id));
}

export const currentPeriod = () => new Date().toISOString().slice(0, 7);

/** Einfacher Parallel-Pool */
export async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}
