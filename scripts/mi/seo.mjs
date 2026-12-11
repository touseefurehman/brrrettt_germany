// Google-Sichtbarkeit von betreibermanager.de (DataForSEO Labs, Deutschland 2276/de) → mi_keywords (source "ranked").
// Aufruf: npm run mi:seo -- --period 2026-12 [--dry-run]
// Kostenpflichtig: nur mit MI_FULL_RUN_APPROVED=true. Ohne Freigabe nur Dry-Run mit Kostenschätzung.
// Top-100-Zahl = Keywords mit Position ≤ 100; Keyword → Teilmarkt per Wortüberlappung (marketForKeyword), sonst null.
import { isPeriod, marketForKeyword } from "../../lib/mi-core.mjs";
import { createClient, hasCredentials } from "./client.mjs";
import { database, envTrue, fail, info, markets, parseArgs, settings, status } from "./common.mjs";

const args = parseArgs();
const period = String(args.period ?? "");
if (!isPeriod(period)) fail("--period JJJJ-MM fehlt oder ist ungültig.");
const { location_code, language_code, ranked_keywords_limit: lim } = settings.seo;
const est = settings.cost_estimates_usd;
const estimate = est.ranked_keywords_per_task + est.ranked_keywords_per_item * lim + est.domain_rank_overview_per_task;

status(`SEO ${period}: 2 Aufrufe geplant (ranked_keywords bis ${lim} Keywords, domain_rank_overview).`);
info(`Geschätzte Kosten: bis ${estimate.toFixed(2)} USD (Annahme aus settings.json).`);
if (args["dry-run"]) {
  status("Dry-Run: keine Aufrufe, nichts gespeichert.");
  process.exit(0);
}
if (!envTrue("MI_FULL_RUN_APPROVED")) fail("Abgebrochen: SEO-Abfrage ist kostenpflichtig und braucht MI_FULL_RUN_APPROVED=true.");
if (!hasCredentials()) fail("Wartet auf DataForSEO-API-Zugang.");
const db = database();
if (!db) fail("DATABASE_URL fehlt.");

const client = createClient({ timeoutMs: 120000, maxRetries: settings.max_retries });
const base = { target: settings.target_domain, location_code, language_code };
const { json: rk } = await client.post("dataforseo_labs/google/ranked_keywords/live", [{ ...base, limit: lim }]);
const { json: ov } = await client.post("dataforseo_labs/google/domain_rank_overview/live", [base]);

const items = rk.tasks?.[0]?.result?.[0]?.items ?? [];
let stored = 0;
for (const it of items) {
  const kw = it?.keyword_data?.keyword;
  if (!kw) continue;
  const ki = it.keyword_data.keyword_info ?? {};
  const serp = it.ranked_serp_element?.serp_item ?? {};
  await db.query(
    `INSERT INTO mi_keywords (period, source, keyword, market_id, position, url, search_volume, cpc, competition, updated_at)
     VALUES ($1,'ranked',$2,$3,$4,$5,$6,$7,$8, now())
     ON CONFLICT (period, source, keyword) DO UPDATE SET market_id = EXCLUDED.market_id, position = EXCLUDED.position, url = EXCLUDED.url,
       search_volume = EXCLUDED.search_volume, cpc = EXCLUDED.cpc, competition = EXCLUDED.competition, updated_at = now()`,
    [period, kw, marketForKeyword(kw, markets), serp.rank_absolute ?? null, serp.url ?? null, ki.search_volume ?? null, ki.cpc ?? null, ki.competition ?? null],
  );
  stored++;
}
const top100 = items.filter((it) => (it?.ranked_serp_element?.serp_item?.rank_absolute ?? 999) <= 100).length;
const cost = Number(rk.cost ?? 0) + Number(ov.cost ?? 0);
status(`SEO ${period}: ${stored} Keywords gespeichert, ${top100} in den Top 100.`);
info(`Kosten: ${cost.toFixed(4)} USD. Organische Keywords laut Übersicht: ${ov.tasks?.[0]?.result?.[0]?.items?.[0]?.metrics?.organic?.count ?? "–"}.`);
