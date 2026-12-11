// Belegt operator_urls / partner_urls in config/mi/markets.json automatisch vor (Sitemap + Content-JSON: Slug, Titel, H1).
// Aufruf: npm run mi:prefill-urls [-- --sitemap datei.xml] [--threshold 0.5]
// Jeder Treffer trägt score und source "auto"; unter der Schwelle bleibt die Liste leer. Manuelle Korrekturen gehören in
// mi_url_overrides (Admin) und haben Vorrang – diese Datei wird dabei nicht angefasst. Bereits manuell gepflegte Einträge
// (source ≠ "auto") in der Konfiguration bleiben erhalten.
import { writeFileSync } from "node:fs";
import { pageCoverage, prefillUrls } from "../../lib/mi-core.mjs";
import { marketConfig, parseArgs, settings, status } from "./common.mjs";
import { sitePages } from "./site-pages.mjs";

const args = parseArgs();
const threshold = Number(args.threshold ?? settings.url_match_threshold);
const pages = await sitePages({ sitemapFile: typeof args.sitemap === "string" ? args.sitemap : undefined });
status(`${pages.length} Seiten aus der Sitemap.`);

for (const m of marketConfig.markets) {
  const auto = prefillUrls(m, pages, { threshold });
  for (const kind of ["operator_urls", "partner_urls"]) {
    const manual = (m[kind] ?? []).filter((u) => typeof u === "string" || u.source !== "auto");
    m[kind] = manual.length ? manual : auto[kind];
  }
}
writeFileSync(new URL("../../config/mi/markets.json", import.meta.url), JSON.stringify(marketConfig, null, 2) + "\n");
const c = pageCoverage(marketConfig.markets);
status(`Abdeckung: Betreiber ${c.operator}/${c.total}, Partner ${c.partner}/${c.total}, kombiniert ${c.operator + c.partner}/${c.total * 2}.`);
const missing = marketConfig.markets.filter((m) => !m.operator_urls.length && !m.partner_urls.length).map((m) => m.market_id);
status(`Ohne URL: ${missing.length ? missing.join(", ") : "keine"}.`);
