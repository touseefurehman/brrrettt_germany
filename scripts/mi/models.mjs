// Prüft das konfigurierte Modell bei DataForSEO: vorhanden, Websuche, Reasoning, force_web_search.
// Aufruf: npm run mi:models   (--list: alle Modelle mit Websuche ausgeben)
// Fehlt das Modell, wird KEIN Ersatz gewählt: Ausgabe der verfügbaren Websuche-Modelle, Exit-Code 3.
import { createClient, hasCredentials, MODELS_PATH } from "./client.mjs";
import { fail, parseArgs, settings, status } from "./common.mjs";
import { describeModel, findModel, modelList } from "./models-core.mjs";

const args = parseArgs();
if (!hasCredentials()) fail("Wartet auf DataForSEO-API-Zugang (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD fehlen).");
const client = createClient({ timeoutMs: 30000, maxRetries: settings.max_retries });
const { json } = await client.get(MODELS_PATH).catch((e) => fail(`Modellabfrage fehlgeschlagen: ${e.message}`));
const yn = (v) => (v === true ? "ja" : v === false ? "nein" : "unbekannt");
const m = findModel(json, settings.model_name);
const all = modelList(json).map(describeModel);
status(`Modelle gesamt: ${all.length}.`);
status(`${settings.model_name}: vorhanden ${yn(m.exists)}${m.exists ? `, Websuche ${yn(m.webSearch)}, Reasoning ${yn(m.reasoning)}, force_web_search ${yn(m.forceWebSearch)}` : ""}.`);
if (!m.exists || args.list) {
  status("Modelle mit Websuche (oder unbekannt):");
  for (const x of all.filter((x) => x.webSearch !== false)) status(`- ${x.name} (Websuche ${yn(x.webSearch)}, Reasoning ${yn(x.reasoning)})`);
}
if (!m.exists) process.exit(3);
