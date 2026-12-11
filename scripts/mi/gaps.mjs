// Content-Lücken aus Fan-out-Anfragen: normalisieren, entdoppeln, nach Wortüberlappung clustern, vorhandenen URLs zuordnen.
// Aufruf: npm run mi:gaps -- --period 2026-12 [--enrich] [--dry-run] [--sitemap datei.xml]
// Nicht zugeordnete Cluster werden NUR als Vorschlag gespeichert (mi_gaps, status "vorschlag") – nie automatisch veröffentlicht.
// --enrich (Suchvolumen/CPC über Google Ads) ist kostenpflichtig: nur mit MI_FULL_RUN_APPROVED=true.
import { bestPageFor, clusterQueries, isPeriod } from "../../lib/mi-core.mjs";
import { createClient, hasCredentials } from "./client.mjs";
import { database, envTrue, fail, info, markets, parseArgs, settings, status } from "./common.mjs";
import { sitePages } from "./site-pages.mjs";

const args = parseArgs();
const period = String(args.period ?? "");
if (!isPeriod(period)) fail("--period JJJJ-MM fehlt oder ist ungültig.");
const dryRun = Boolean(args["dry-run"]);
const db = database();
if (!db) fail("DATABASE_URL fehlt.");

const rows = await db.query(
  `SELECT r.market_id, x.fan_out_queries FROM mi_run_results x JOIN mi_runs r ON r.id = x.run_id WHERE r.period = $1 AND r.status = 'ok'`,
  [period],
);
const pages = await sitePages({ sitemapFile: typeof args.sitemap === "string" ? args.sitemap : undefined });
const byMarket = new Map();
for (const r of rows) byMarket.set(r.market_id, [...(byMarket.get(r.market_id) ?? []), ...(r.fan_out_queries ?? [])]);

const plan = [];
for (const m of markets) {
  const clusters = clusterQueries(byMarket.get(m.market_id) ?? []);
  for (const c of clusters) plan.push({ market: m, cluster: c, match: bestPageFor(c.tokens, pages, settings.url_match_threshold) });
}
const unmatched = plan.filter((p) => !p.match);
status(`Lücken ${period}: ${plan.length} Cluster aus ${rows.length} Antworten, ${plan.length - unmatched.length} zugeordnet, ${unmatched.length} ohne Seite.`);

// Optional: Suchvolumen/CPC je Cluster-Label (ein Task, bis 1000 Keywords)
const volumes = new Map();
if (args.enrich) {
  const labels = [...new Set(plan.map((p) => p.cluster.label.slice(0, 80)))].slice(0, 1000);
  info(`Anreicherung: ${labels.length} Keywords, geschätzt ${settings.cost_estimates_usd.search_volume_per_task.toFixed(2)} USD (Annahme).`);
  if (dryRun) status("Dry-Run: Anreicherung nicht ausgeführt.");
  else if (!envTrue("MI_FULL_RUN_APPROVED")) fail("Abgebrochen: --enrich ist kostenpflichtig und braucht MI_FULL_RUN_APPROVED=true.");
  else if (!hasCredentials()) fail("Wartet auf DataForSEO-API-Zugang.");
  else if (labels.length) {
    const client = createClient({ timeoutMs: 120000, maxRetries: settings.max_retries });
    const { json } = await client.post("keywords_data/google_ads/search_volume/live", [
      { keywords: labels, location_code: settings.seo.location_code, language_code: settings.seo.language_code },
    ]);
    for (const it of json.tasks?.[0]?.result ?? []) if (it?.keyword) volumes.set(it.keyword, { sv: it.search_volume ?? null, cpc: it.cpc ?? null });
    for (const [kw, v] of volumes) {
      await db.query(
        `INSERT INTO mi_keywords (period, source, keyword, market_id, search_volume, cpc, updated_at) VALUES ($1,'volume',$2,$3,$4,$5, now())
         ON CONFLICT (period, source, keyword) DO UPDATE SET market_id = EXCLUDED.market_id, search_volume = EXCLUDED.search_volume, cpc = EXCLUDED.cpc, updated_at = now()`,
        [period, kw, plan.find((p) => p.cluster.label.slice(0, 80) === kw)?.market.market_id ?? null, v.sv, v.cpc],
      );
    }
    status(`Anreicherung: ${volumes.size} Keywords mit Daten.`);
  }
}
if (dryRun) {
  status("Dry-Run: nichts gespeichert.");
  process.exit(0);
}

for (const { market, cluster, match } of plan) {
  const v = volumes.get(cluster.label.slice(0, 80));
  await db.query(
    `INSERT INTO mi_fanout_clusters (period, market_id, cluster_key, label, queries, size, search_volume, cpc, matched_url, match_score, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
     ON CONFLICT (period, market_id, cluster_key) DO UPDATE SET label = EXCLUDED.label, queries = EXCLUDED.queries, size = EXCLUDED.size,
       search_volume = COALESCE(EXCLUDED.search_volume, mi_fanout_clusters.search_volume), cpc = COALESCE(EXCLUDED.cpc, mi_fanout_clusters.cpc),
       matched_url = EXCLUDED.matched_url, match_score = EXCLUDED.match_score, updated_at = now()`,
    [period, market.market_id, cluster.key, cluster.label, cluster.queries, cluster.size, v?.sv ?? null, v?.cpc ?? null, match?.url ?? null, match?.score ?? null],
  );
  if (!match) {
    await db.query(
      `INSERT INTO mi_gaps (period, market_id, cluster_key, label, size, search_volume, cpc, suggestion, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
       ON CONFLICT (period, market_id, cluster_key) DO UPDATE SET label = EXCLUDED.label, size = EXCLUDED.size,
         search_volume = COALESCE(EXCLUDED.search_volume, mi_gaps.search_volume), cpc = COALESCE(EXCLUDED.cpc, mi_gaps.cpc), updated_at = now()`,
      [period, market.market_id, cluster.key, cluster.label, cluster.size, v?.sv ?? null, v?.cpc ?? null,
        `Neuer Abschnitt oder Wissensartikel zu „${cluster.label}“ (${market.name}) – Vorschlag, redaktionell prüfen.`],
    );
  }
}
status(`Gespeichert: ${plan.length} Cluster, ${unmatched.length} Vorschläge.`);
