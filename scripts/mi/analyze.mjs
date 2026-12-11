// Berechnet mi_monthly für einen Zeitraum neu (idempotent: gleiche Eingaben → gleiche Zeilen). Kostenlos, nur Datenbank.
// Aufruf: npm run mi:analyze -- --period 2026-12
// Eine Zeile je (Zeitraum, Teilmarkt) für alle 36 Teilmärkte; ohne erfolgreiche Antwort bleiben die Raten null („noch nicht erfasst“).
import { computeMarketMonth, isPeriod } from "../../lib/mi-core.mjs";
import { database, fail, info, markets, parseArgs, settings, status } from "./common.mjs";

const args = parseArgs();
const period = String(args.period ?? "");
if (!isPeriod(period)) fail("--period JJJJ-MM fehlt oder ist ungültig.");
const db = database();
if (!db) fail("DATABASE_URL fehlt.");

const runs = await db.query("SELECT id, market_id, status, cost_usd, created_at FROM mi_runs WHERE period = $1", [period]);
const results = await db.query(
  `SELECT r.market_id, x.brand_mentioned, x.brand_recommended, x.target_cited, x.target_in_search_results, x.cited_urls
   FROM mi_run_results x JOIN mi_runs r ON r.id = x.run_id WHERE r.period = $1 AND r.status = 'ok'`,
  [period],
);

let measured = 0;
for (const m of markets) {
  const mRuns = runs.filter((r) => r.market_id === m.market_id);
  const mResults = results.filter((r) => r.market_id === m.market_id);
  const v = computeMarketMonth({ runs: mRuns, results: mResults, plannedRuns: settings.repetitions, targetDomain: settings.target_domain });
  const okDates = mRuns.filter((r) => r.status === "ok").map((r) => new Date(r.created_at).getTime());
  const measuredAt = okDates.length ? new Date(Math.max(...okDates)).toISOString() : null;
  if (v.successful_runs > 0) measured++;
  await db.query(
    `INSERT INTO mi_monthly (period, market_id, successful_runs, planned_runs, error_runs, citation_rate, mention_rate, recommendation_rate,
       citation_share, search_hit_rate, top_cited_domains, cost_usd, measured_at, computed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now())
     ON CONFLICT (period, market_id) DO UPDATE SET successful_runs = EXCLUDED.successful_runs, planned_runs = EXCLUDED.planned_runs,
       error_runs = EXCLUDED.error_runs, citation_rate = EXCLUDED.citation_rate, mention_rate = EXCLUDED.mention_rate,
       recommendation_rate = EXCLUDED.recommendation_rate, citation_share = EXCLUDED.citation_share, search_hit_rate = EXCLUDED.search_hit_rate,
       top_cited_domains = EXCLUDED.top_cited_domains, cost_usd = EXCLUDED.cost_usd, measured_at = EXCLUDED.measured_at, computed_at = now()`,
    [period, m.market_id, v.successful_runs, v.planned_runs, v.error_runs, v.citation_rate, v.mention_rate, v.recommendation_rate,
      v.citation_share, v.search_hit_rate, JSON.stringify(v.top_cited_domains), v.cost_usd, measuredAt],
  );
}
const ok = runs.filter((r) => r.status === "ok").length;
const err = runs.filter((r) => r.status === "error").length;
status(`Analyse ${period}: ${markets.length} Teilmärkte berechnet, ${measured} mit Messwerten; Läufe ${ok} ok, ${err} Fehler.`);
const cost = runs.reduce((s, r) => s + (r.cost_usd == null ? 0 : Number(r.cost_usd)), 0);
info(`Kosten im Zeitraum: ${cost.toFixed(4)} USD.`);
