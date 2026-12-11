// Monatliche KI-Messung je Teilmarkt über DataForSEO (ChatGPT mit Websuche).
// Aufruf: npm run mi:measure -- --period 2026-12 [--markets a,b] [--limit n] [--dry-run] [--test-call] [--budget 1]
//
// - Plant die run_keys (Zeitraum|Markt|Prompt-Version|Wiederholung) und überspringt alle, die schon „ok“ sind (keine Doppelabrechnung).
// - Speichert raw (nur intern, Neon) und das ausgewertete Ergebnis. ok-Läufe werden nie überschrieben oder gelöscht.
// - Kostenpflichtig nur nach gateDecision (lib/mi-core.mjs): mehr als 1 Aufruf nur mit MI_FULL_RUN_APPROVED=true oder Fast-Track.
// - Budget: Schätzung vorab, echte Kosten laufend; bei Erreichen der Grenze werden die übrigen als skipped_budget vermerkt.
import { Budget, evaluateAnswer, gateDecision, isPeriod, parseLlmResult, runKey } from "../../lib/mi-core.mjs";
import { ApiError, createClient, hasCredentials, llmRequest, LLM_PATH, MODELS_PATH } from "./client.mjs";
import { database, envList, envTrue, fail, info, parseArgs, pool, scrub, selectMarkets, settings, status } from "./common.mjs";
import { findModel } from "./models-core.mjs";

const args = parseArgs();
const period = String(args.period ?? "");
if (!isPeriod(period)) fail("--period JJJJ-MM fehlt oder ist ungültig.");
const dryRun = Boolean(args["dry-run"]);
const testCall = Boolean(args["test-call"]);
const limit = testCall ? 1 : args.limit ? Number(args.limit) : Infinity;
if (!(limit > 0)) fail("--limit muss > 0 sein.");
const targets = selectMarkets(args.markets);
const budgetCap = Number(args.budget ?? process.env.MI_BUDGET_USD ?? settings.budget_usd_per_run);
if (!(budgetCap > 0)) fail("Budget ungültig.");

const db = database();
if (!db && !dryRun) fail("DATABASE_URL fehlt: ohne Datenbank keine Messung (Ergebnisse werden nur in Neon gespeichert).");

// 1. Planen
const all = targets.flatMap((m) =>
  Array.from({ length: settings.repetitions }, (_, i) => ({ market: m, rep: i + 1, key: runKey(period, m.market_id, m.prompt_version, i + 1) })),
);
let done = new Set();
let avgCost = null;
if (db) {
  const rows = await db.query("SELECT run_key FROM mi_runs WHERE period = $1 AND status = 'ok'", [period]);
  done = new Set(rows.map((r) => r.run_key));
  const [c] = await db.query("SELECT avg(cost_usd)::float AS avg FROM mi_runs WHERE status = 'ok' AND cost_usd IS NOT NULL");
  avgCost = c?.avg ?? null;
}
const open = all.filter((p) => !done.has(p.key));
const planned = open.slice(0, limit);
const estPerCall = avgCost ?? settings.cost_estimates_usd.llm_response_per_call;
const plannedMarkets = [...new Map(planned.map((p) => [p.market.market_id, p.market])).values()];
const gate = gateDecision({
  planned: planned.length,
  targetMarkets: plannedMarkets,
  fullRunApproved: envTrue("MI_FULL_RUN_APPROVED"),
  allowDrafts: envTrue("MI_ALLOW_DRAFT_PROMPTS"),
  fasttrack: envList("MI_FASTTRACK_MARKETS"),
  testCall,
});

status(`Zeitraum ${period}: ${all.length} Läufe insgesamt, ${done.size} bereits ok, ${planned.length} geplant${db ? "" : " (ohne Datenbankabgleich)"}.`);
info(`Geschätzte Kosten: ${(planned.length * estPerCall).toFixed(2)} USD (${estPerCall.toFixed(4)} USD/Aufruf, ${avgCost != null ? "Durchschnitt bisheriger Läufe" : "Annahme aus settings.json"}); Budgetgrenze ${budgetCap} USD.`);
status(`Freigabe: ${gate.allowed ? "ja" : "nein"} (${gate.reason}).`);

if (dryRun) {
  status("Dry-Run: keine Aufrufe, nichts gespeichert.");
  process.exit(0);
}
if (planned.length === 0) {
  status("0 geplant, 0 ok, 0 Fehler.");
  process.exit(0);
}
if (!gate.allowed) fail(`Abgebrochen: ${gate.reason}. Keine kostenpflichtigen Aufrufe.`);
if (!hasCredentials()) fail("Wartet auf DataForSEO-API-Zugang (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD fehlen).");

const client = createClient({ timeoutMs: settings.timeout_ms, maxRetries: settings.max_retries });

// 2. Modell prüfen (kein Ersatzmodell: fehlt es, bricht die Messung ab)
let supportsForce = false;
try {
  const { json } = await client.get(MODELS_PATH);
  const model = findModel(json, settings.model_name);
  if (!model.exists) fail(`Modell ${settings.model_name} nicht verfügbar – kein Ersatzmodell, keine kostenpflichtigen Aufrufe.`);
  if (settings.web_search && model.webSearch === false) fail(`Modell ${settings.model_name} unterstützt keine Websuche – abgebrochen.`);
  supportsForce = model.forceWebSearch !== false && model.reasoning !== true;
} catch (err) {
  fail(`Modellabfrage fehlgeschlagen: ${err instanceof Error ? err.message : err}`);
}

// 3. Messen
const budget = new Budget(budgetCap, estPerCall);
const tally = { ok: 0, error: 0, skipped_budget: 0 };

async function store(p, row, parsed) {
  const [r] = await db.query(
    `INSERT INTO mi_runs (run_key, period, market_id, prompt_version, repetition, config_version, model_requested, model_used, status,
       status_message, attempts, cost_usd, money_spent, input_tokens, output_tokens, raw)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     ON CONFLICT (run_key) DO UPDATE SET model_used = EXCLUDED.model_used, status = EXCLUDED.status, status_message = EXCLUDED.status_message,
       attempts = mi_runs.attempts + EXCLUDED.attempts, cost_usd = EXCLUDED.cost_usd, money_spent = EXCLUDED.money_spent,
       input_tokens = EXCLUDED.input_tokens, output_tokens = EXCLUDED.output_tokens, raw = EXCLUDED.raw, created_at = now(),
       config_version = EXCLUDED.config_version
     WHERE mi_runs.status <> 'ok'
     RETURNING id`,
    [p.key, period, p.market.market_id, p.market.prompt_version, p.rep, settings.config_version, settings.model_name, row.modelUsed ?? null, row.status,
      row.message ?? null, row.attempts ?? 0, row.cost ?? null, row.moneySpent ?? null, row.inputTokens ?? null, row.outputTokens ?? null,
      row.raw ? JSON.stringify(row.raw) : null],
  );
  if (!r || row.status !== "ok") return;
  const ev = evaluateAnswer(parsed, { targetDomain: settings.target_domain, aliases: settings.brand_aliases });
  await db.query(
    `INSERT INTO mi_run_results (run_id, answer_text, cited_domains, cited_urls, search_result_domains, fan_out_queries,
       brand_mentioned, brand_recommended, target_cited, target_in_search_results)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (run_id) DO NOTHING`,
    [r.id, parsed.text, parsed.citedDomains, JSON.stringify(parsed.citedUrls), parsed.searchResultDomains, parsed.fanOutQueries,
      ev.brandMentioned, ev.brandRecommended, ev.targetCited, ev.targetInSearchResults],
  );
}

await pool(planned, settings.concurrency, async (p) => {
  if (!budget.reserve()) {
    tally.skipped_budget++;
    await store(p, { status: "skipped_budget", message: "Budgetgrenze erreicht" });
    return;
  }
  let row;
  let parsed = null;
  try {
    const { json, attempts } = await client.post(LLM_PATH, llmRequest(settings, p.market, { tag: p.key, supportsForce }));
    const task = json.tasks?.[0];
    const cost = Number(task?.cost ?? json.cost);
    budget.settle(cost);
    const result = task?.result?.[0];
    if (task?.status_code !== 20000 || !result) {
      row = { status: "error", message: scrub(`${task?.status_code ?? "?"} ${task?.status_message ?? "kein Ergebnis"}`), attempts, cost, raw: task ?? null };
    } else {
      parsed = parseLlmResult(result);
      row = {
        status: parsed.text ? "ok" : "error",
        message: parsed.text ? task.status_message : "leere Antwort",
        attempts,
        cost,
        moneySpent: result.money_spent ?? null,
        modelUsed: result.model_name ?? null,
        inputTokens: result.input_tokens ?? null,
        outputTokens: result.output_tokens ?? null,
        raw: task,
      };
    }
  } catch (err) {
    // Zeitüberschreitung: Kosten unbekannt → Schätzung bleibt angerechnet
    budget.settle(err instanceof ApiError && err.timeout ? NaN : 0);
    row = { status: "error", message: scrub(err instanceof Error ? err.message : err), attempts: err?.attempts ?? 1 };
  }
  tally[row.status]++;
  await store(p, row, parsed);
});

status(`${planned.length} geplant, ${tally.ok} ok, ${tally.error} Fehler, ${tally.skipped_budget} wegen Budget übersprungen.`);
info(`Kosten dieses Laufs: ${budget.spent.toFixed(4)} USD.`);
if (tally.error > 0 && tally.ok === 0) process.exit(2);
