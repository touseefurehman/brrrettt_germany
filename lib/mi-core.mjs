// Market Intelligence: reine Funktionen ohne Seiteneffekte (Skripte unter scripts/mi, Admin, Marktprofile, Tests).
// Kennzahlen-Definitionen: siehe docs/market-intelligence.md und die Methodik-Box (MI_METHOD_LINES).
import { normDomain, PRODUCT_DOMAIN } from "../tools/report-engine/aggregate.mjs";

export { normDomain, PRODUCT_DOMAIN };

export const MI_TOTAL_MARKETS = 36;
export const RUN_STATUSES = ["ok", "error", "skipped_budget"];
/** @type {("verfuegbar" | "reserviert" | "vergeben")[]} */
export const PARTNER_STATUSES = ["verfuegbar", "reserviert", "vergeben"];
/** @type {Record<string, string>} */
export const PARTNER_STATUS_LABEL = { verfuegbar: "verfügbar", reserviert: "reserviert", vergeben: "vergeben" };

/** Zeitraum JJJJ-MM prüfen */
export const isPeriod = (p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(p ?? ""));
/** Vormonat zu JJJJ-MM */
export function previousPeriod(p) {
  const [y, m] = p.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
/** Laufschlüssel: Zeitraum|Markt|Prompt-Version|Wiederholung */
export const runKey = (period, marketId, promptVersion, rep) => `${period}|${marketId}|${promptVersion}|${rep}`;

/** true, wenn `domain` die Zieldomain oder eine Subdomain davon ist */
export function domainIs(domain, target = PRODUCT_DOMAIN) {
  const d = normDomain(domain);
  const t = normDomain(target);
  return d !== "" && (d === t || d.endsWith(`.${t}`));
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const aliasRe = (aliases) =>
  new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${[...aliases].sort((a, b) => b.length - a.length).map(escapeRe).join("|")})(?![\\p{L}\\p{N}_])`, "iu");

/** Erwähnung: ein Marken-Alias steht im Text (ohne Groß-/Kleinschreibung, an Wortgrenzen) */
export function brandMentioned(text, aliases) {
  if (!text || !aliases?.length) return false;
  return aliasRe(aliases).test(text);
}

export const RECOMMEND_CUES = ["empfehl", "anbieter", "dienstleister", "lösung", "z. b.", "z.b.", "etwa", "beispielsweise"];

/**
 * Empfehlung (Heuristik, als solche gekennzeichnet): die Erwähnung steht in einem Listenpunkt oder in einem Satz
 * mit einem der Signalwörter (empfehl, Anbieter, Dienstleister, Lösung, z. B., etwa, beispielsweise).
 */
export function brandRecommended(text, aliases) {
  if (!brandMentioned(text, aliases)) return false;
  const re = aliasRe(aliases);
  for (const line of String(text).split(/\n+/)) {
    if (!re.test(line)) continue;
    if (/^\s*(?:[-*•·]|\d+[.)])\s+/.test(line)) return true;
    // Sätze trennen, aber Abkürzungen wie „z. B.“ und Domains („betreibermanager.de“) nicht zerschneiden
    const sentences = line.replace(/z\.\s?B\./gi, "z#B#").split(/(?<=[.!?])\s+(?=[A-ZÄÖÜ„"(])/u);
    for (const s of sentences) {
      if (!re.test(s.replace(/z#B#/g, "z. B."))) continue;
      const lower = s.replace(/z#B#/g, "z. b.").toLowerCase();
      if (RECOMMEND_CUES.some((c) => lower.includes(c))) return true;
    }
  }
  return false;
}

/**
 * Antwort aus einem DataForSEO-result-Eintrag lesen (items[type=message].sections[].text + annotations[],
 * fan_out_queries[], search_results[]). Fehlende Felder → leere Listen, nie Ausnahme.
 */
export function parseLlmResult(result) {
  const r = result ?? {};
  const texts = [];
  const cited = [];
  for (const item of Array.isArray(r.items) ? r.items : []) {
    if (!item || (item.type && item.type !== "message")) continue;
    for (const sec of Array.isArray(item.sections) ? item.sections : []) {
      if (typeof sec?.text === "string" && sec.text) texts.push(sec.text);
      for (const a of Array.isArray(sec?.annotations) ? sec.annotations : []) {
        if (a?.url) cited.push({ url: String(a.url), title: a.title ? String(a.title) : null, domain: normDomain(a.url) });
      }
    }
    for (const a of Array.isArray(item.annotations) ? item.annotations : []) {
      if (a?.url) cited.push({ url: String(a.url), title: a.title ? String(a.title) : null, domain: normDomain(a.url) });
    }
  }
  const searchResults = (Array.isArray(r.search_results) ? r.search_results : []).filter((s) => s?.url);
  const fanOut = (Array.isArray(r.fan_out_queries) ? r.fan_out_queries : []).map((q) => (typeof q === "string" ? q : q?.query ?? q?.keyword ?? "")).filter(Boolean);
  return {
    text: texts.join("\n\n"),
    citedUrls: cited,
    citedDomains: [...new Set(cited.map((c) => c.domain).filter(Boolean))],
    searchResultDomains: [...new Set(searchResults.map((s) => normDomain(s.url)).filter(Boolean))],
    fanOutQueries: [...new Set(fanOut.map((q) => q.trim()).filter(Boolean))],
  };
}

/** Auswertung einer Antwort gegen Zieldomain und Marken-Aliasse */
export function evaluateAnswer(parsed, { targetDomain = PRODUCT_DOMAIN, aliases = [] } = {}) {
  return {
    brandMentioned: brandMentioned(parsed.text, aliases),
    brandRecommended: brandRecommended(parsed.text, aliases),
    targetCited: parsed.citedUrls.some((c) => domainIs(c.domain, targetDomain)),
    targetInSearchResults: parsed.searchResultDomains.some((d) => domainIs(d, targetDomain)),
  };
}

const rate = (n, d) => (d > 0 ? n / d : null);

/**
 * Monatswerte je Teilmarkt. `runs`: [{status, cost_usd}], `results`: [{brand_mentioned, brand_recommended, target_cited,
 * target_in_search_results, cited_urls}] (nur ok-Läufe). Fehlläufe zählen nie als Sichtbarkeit 0: sie stehen nicht im Nenner.
 */
export function computeMarketMonth({ runs, results, plannedRuns, targetDomain = PRODUCT_DOMAIN }) {
  const ok = runs.filter((r) => r.status === "ok").length;
  const errors = runs.filter((r) => r.status === "error").length;
  const n = (k) => results.filter((r) => r[k]).length;
  let allCitations = 0;
  let targetCitations = 0;
  const counts = new Map();
  for (const r of results) {
    for (const c of r.cited_urls ?? []) {
      const d = normDomain(c.domain ?? c.url);
      if (!d) continue;
      allCitations++;
      if (domainIs(d, targetDomain)) targetCitations++;
      else counts.set(d, (counts.get(d) ?? 0) + 1);
    }
  }
  const costs = runs.map((r) => (r.cost_usd == null ? null : Number(r.cost_usd))).filter((c) => c != null && !Number.isNaN(c));
  return {
    successful_runs: ok,
    planned_runs: plannedRuns,
    error_runs: errors,
    citation_rate: ok ? rate(n("target_cited"), results.length) : null,
    mention_rate: ok ? rate(n("brand_mentioned"), results.length) : null,
    recommendation_rate: ok ? rate(n("brand_recommended"), results.length) : null,
    citation_share: ok && allCitations ? targetCitations / allCitations : null,
    search_hit_rate: ok ? rate(n("target_in_search_results"), results.length) : null,
    top_cited_domains: topCounts(counts, 10).map(([domain, count]) => ({ domain, count })),
    cost_usd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
  };
}

/** Fehlerquote: Fehlläufe / (ok + Fehler); null ohne Läufe */
export const errorRate = (ok, errors) => rate(errors, ok + errors);

export function topCounts(map, limit) {
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
}

/** Abdeckung: Anteil der Teilmärkte mit mindestens einer Betreiber- bzw. Partner-URL */
export function pageCoverage(markets) {
  const op = markets.filter((m) => (m.operator_urls ?? []).length > 0).length;
  const pa = markets.filter((m) => (m.partner_urls ?? []).length > 0).length;
  const total = markets.length || MI_TOTAL_MARKETS;
  return { operator: op, partner: pa, total, operatorRate: op / total, partnerRate: pa / total, combinedRate: (op + pa) / (2 * total) };
}

/** Effektive URLs: manuelle Korrekturen (mi_url_overrides) haben Vorrang vor der Konfiguration */
export function effectiveUrls(market, overrides = []) {
  const pick = (kind) => {
    const o = overrides.find((x) => x.market_id === market.market_id && x.kind === kind);
    const list = o ? o.urls : market[`${kind}_urls`] ?? [];
    return list.map((u) => (typeof u === "string" ? { url: u, source: o ? "manual" : "config" } : { ...u, source: o ? "manual" : u.source ?? "config" }));
  };
  return { ...market, operator_urls: pick("operator"), partner_urls: pick("partner") };
}

// --- Texte normalisieren, clustern, URLs zuordnen ---

const STOP = new Set(
  "der die das den dem des ein eine einer eines einem einen und oder für fur von mit im in am an auf aus bei zu zum zur ist sind wie was wer wann welche welcher welches wo nach über ueber unter als auch nicht ich wir sie es man mein meine kann muss müssen darf dürfen gibt deutschland deutschen deutsche de 2024 2025 2026 vs bzw".split(" "),
);
const UMLAUT = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };

export function normalizeQuery(q) {
  return String(q ?? "")
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => UMLAUT[c])
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Bedeutungstragende Wörter (Stoppwörter raus, grobe Grundform: Plural-/Flexionsendungen ab) */
export function tokens(q) {
  const stop = new Set([...STOP].map((w) => normalizeQuery(w)));
  return [
    ...new Set(
      normalizeQuery(q)
        .split(" ")
        .filter((w) => w.length > 2 && !stop.has(w))
        .map((w) => (w.length > 6 ? w.replace(/(en|er|es|e|n|s)$/, "") : w)),
    ),
  ];
}

const jaccard = (a, b) => {
  if (!a.length || !b.length) return 0;
  const sb = new Set(b);
  const inter = a.filter((x) => sb.has(x)).length;
  return inter / (a.length + b.length - inter);
};

/** Fan-out-Anfragen normalisieren, entdoppeln und nach Wortüberlappung gruppieren (gieriges Single-Pass-Clustering) */
export function clusterQueries(queries, threshold = 0.4) {
  const seen = new Map();
  for (const q of queries) {
    const n = normalizeQuery(q);
    if (n && !seen.has(n)) seen.set(n, q.trim());
  }
  const clusters = [];
  for (const [norm, original] of seen) {
    const t = tokens(norm);
    let best = null;
    let bestScore = 0;
    for (const c of clusters) {
      const s = jaccard(t, c.tokens);
      if (s > bestScore) [best, bestScore] = [c, s];
    }
    if (best && bestScore >= threshold) {
      best.queries.push(original);
      best.tokens = [...new Set([...best.tokens, ...t])];
    } else clusters.push({ label: original, queries: [original], tokens: t });
  }
  return clusters
    .map((c) => ({ key: tokens(c.label).sort().join("-").slice(0, 120) || normalizeQuery(c.label).slice(0, 120), label: c.label, queries: c.queries, size: c.queries.length, tokens: c.tokens }))
    .sort((a, b) => b.size - a.size || a.label.localeCompare(b.label));
}

/** Häufigste Fan-out-Anfragen (normalisiert gezählt, Originalschreibweise der ersten Nennung) */
export function topQueries(queries, limit = 8) {
  const counts = new Map();
  const display = new Map();
  for (const q of queries) {
    const n = normalizeQuery(q);
    if (!n) continue;
    counts.set(n, (counts.get(n) ?? 0) + 1);
    if (!display.has(n)) display.set(n, q.trim());
  }
  return topCounts(counts, limit).map(([n, count]) => ({ query: display.get(n), count }));
}

/** Seite ↔ Text: Anteil der Text-Wörter, die in Pfad/Titel/H1 der Seite vorkommen (0..1) */
export function matchScore(textTokens, page) {
  if (!textTokens.length) return 0;
  const pageTokens = new Set(tokens(`${page.path.replace(/[/-]/g, " ")} ${page.title ?? ""} ${page.h1 ?? ""}`));
  const hits = textTokens.filter((t) => pageTokens.has(t) || [...pageTokens].some((p) => tokenPrefixMatch(t, p))).length;
  return hits / textTokens.length;
}

/** Zusammengesetzte Wörter: das kürzere ist Präfix des längeren und deckt mindestens 70 % davon ab */
export function tokenPrefixMatch(a, b) {
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  return s.length >= 6 && l.startsWith(s) && s.length / l.length >= 0.7;
}

/** Suchbegriffe eines Teilmarkts: Name + ID, sowie jede Phrase aus `match_terms` einzeln */
export const marketTermSets = (market) => [
  tokens(`${market.name} ${market.market_id.replace(/-/g, " ")}`),
  ...(market.match_terms ?? []).map((t) => tokens(t)),
].filter((t) => t.length);

/** Ist ein Pfad eine Seite für Prüfpartner (Partner-URL) statt für Betreiber? */
export const isPartnerPath = (path) => /^\/(fuer-pruefpartner|fachpartner)(\/|$)/.test(path);

/**
 * URL-Vorbelegung je Teilmarkt: Name und Markt-ID gegen Pfad, Titel und H1 der Seiten. Nur Treffer ab `threshold`,
 * je Art höchstens `max` Seiten, mit Score und source "auto".
 */
export function prefillUrls(market, pages, { threshold = 0.5, max = 3 } = {}) {
  const sets = marketTermSets(market);
  const scored = pages
    .filter((p) => p.path !== "/")
    .map((p) => ({ url: p.path, score: Math.round(Math.max(...sets.map((t) => matchScore(t, p))) * 100) / 100, partner: isPartnerPath(p.path) }))
    .filter((p) => p.score >= threshold)
    .sort((a, b) => b.score - a.score || a.url.length - b.url.length || a.url.localeCompare(b.url));
  const pick = (partner) => scored.filter((p) => p.partner === partner).slice(0, max).map(({ url, score }) => ({ url, score, source: "auto" }));
  return { operator_urls: pick(false), partner_urls: pick(true) };
}

/** Beste vorhandene Seite für ein Cluster; null unterhalb der Schwelle */
export function bestPageFor(clusterTokens, pages, threshold = 0.5) {
  let best = null;
  for (const p of pages) {
    const s = matchScore(clusterTokens, p);
    if (s >= threshold && (!best || s > best.score)) best = { url: p.path, score: Math.round(s * 100) / 100 };
  }
  return best;
}

/** Keyword → Teilmarkt (höchste Überlappung mit Name + Prompt); null unter der Schwelle */
export function marketForKeyword(keyword, markets, threshold = 0.5) {
  const kt = tokens(keyword);
  let best = null;
  for (const m of markets) {
    const mt = new Set(marketTermSets(m).flat());
    const s = kt.length ? kt.filter((t) => mt.has(t) || [...mt].some((x) => tokenPrefixMatch(t, x))).length / Math.min(kt.length, mt.size || 1) : 0;
    if (s >= threshold && (!best || s > best.score)) best = { market_id: m.market_id, score: s };
  }
  return best?.market_id ?? null;
}

// --- Freigabe-Schranke für kostenpflichtige Aufrufe ---

/**
 * Darf ein Messlauf starten? Mehr als 1 geplanter Aufruf nur mit MI_FULL_RUN_APPROVED=true ODER wenn alle Zielmärkte in
 * MI_FASTTRACK_MARKETS stehen, freigegeben sind und höchstens 6 Aufrufe geplant sind. Entwurfs-Prompts nur mit
 * MI_ALLOW_DRAFT_PROMPTS=true oder als einzelner Testaufruf (--test-call).
 */
export function gateDecision({ planned, targetMarkets, fullRunApproved, allowDrafts, fasttrack = [], testCall = false }) {
  const drafts = targetMarkets.filter((m) => m.prompt_status !== "freigegeben").map((m) => m.market_id);
  if (planned === 0) return { allowed: true, reason: "nichts zu tun" };
  if (drafts.length && !allowDrafts && !(testCall && planned <= 1)) return { allowed: false, reason: `${drafts.length} Entwurfs-Prompt(s) ohne Freigabe` };
  if (planned <= 1) return { allowed: true, reason: testCall ? "Testaufruf" : "einzelner Aufruf" };
  if (fullRunApproved) return { allowed: true, reason: "MI_FULL_RUN_APPROVED" };
  const ft = new Set(fasttrack);
  const allFast = targetMarkets.length > 0 && targetMarkets.every((m) => ft.has(m.market_id) && m.prompt_status === "freigegeben");
  if (allFast && planned <= 6) return { allowed: true, reason: "Fast-Track" };
  return { allowed: false, reason: "mehr als 1 Aufruf ohne Freigabe (MI_FULL_RUN_APPROVED oder Fast-Track)" };
}

/** Budget-Schranke: reserviert je Aufruf die Schätzung, verrechnet danach die echten Kosten */
export class Budget {
  constructor(capUsd, estPerCall) {
    this.cap = capUsd;
    this.est = estPerCall;
    this.spent = 0;
    this.reserved = 0;
  }
  reserve() {
    if (this.spent + this.reserved + this.est > this.cap + 1e-9) return false;
    this.reserved += this.est;
    return true;
  }
  settle(actual) {
    this.reserved = Math.max(0, this.reserved - this.est);
    this.spent += Number.isFinite(actual) ? actual : this.est;
  }
}

// --- Validierung der Konfiguration ---

export function validateMarkets(config, settings) {
  const errors = [];
  const ms = config.markets ?? [];
  if (ms.length !== MI_TOTAL_MARKETS) errors.push(`erwartet ${MI_TOTAL_MARKETS} Teilmärkte, gefunden ${ms.length}`);
  const parents = new Set((config.main_markets ?? []).map((p) => p.id));
  if (parents.size !== 12) errors.push(`erwartet 12 Hauptmärkte, gefunden ${parents.size}`);
  const ids = new Set();
  const banned = [settings.target_domain, ...(settings.brand_aliases ?? [])].filter(Boolean);
  for (const m of ms) {
    if (!/^[a-z0-9-]+$/.test(m.market_id ?? "")) errors.push(`ungültige market_id: ${m.market_id}`);
    if (ids.has(m.market_id)) errors.push(`doppelte market_id: ${m.market_id}`);
    ids.add(m.market_id);
    if (!parents.has(m.parent_id)) errors.push(`${m.market_id}: unbekannter parent_id ${m.parent_id}`);
    if (!m.name) errors.push(`${m.market_id}: name fehlt`);
    if (!m.prompt || m.prompt.length > 500) errors.push(`${m.market_id}: Prompt fehlt oder länger als 500 Zeichen`);
    if (brandMentioned(m.prompt, banned)) errors.push(`${m.market_id}: Prompt nennt Zieldomain oder Marke`);
    if (!m.prompt_version) errors.push(`${m.market_id}: prompt_version fehlt`);
    if (!["entwurf", "freigegeben"].includes(m.prompt_status)) errors.push(`${m.market_id}: prompt_status muss entwurf|freigegeben sein`);
    for (const k of ["operator_urls", "partner_urls"]) if (!Array.isArray(m[k])) errors.push(`${m.market_id}: ${k} fehlt`);
    if (m.match_terms !== undefined && !(Array.isArray(m.match_terms) && m.match_terms.every((t) => typeof t === "string" && t))) errors.push(`${m.market_id}: match_terms muss eine Liste von Texten sein`);
  }
  for (const p of config.main_markets ?? []) if (!ms.some((m) => m.parent_id === p.id)) errors.push(`Hauptmarkt ohne Teilmarkt: ${p.id}`);
  if ((settings.system_message ?? "").length > 500) errors.push("system_message länger als 500 Zeichen");
  if (!(settings.max_output_tokens >= 1024 && settings.max_output_tokens <= 4096)) errors.push("max_output_tokens außerhalb 1024–4096");
  return errors;
}

/** Methodik-Box: gleiche Definitionen in Admin, Profilen und README */
export const MI_METHOD_LINES = [
  "Datenquelle: DataForSEO, ChatGPT-Antworten mit Websuche, Land DE, 3 Läufe je Prompt und Monat.",
  "Zitat: betreibermanager.de steht unter den Quellenangaben (annotations) der Antwort.",
  "Suchtreffer: betreibermanager.de steht in den Suchergebnissen, die das Modell abgerufen hat.",
  "Erwähnung: „betreibermanager“ steht im Antworttext (Wortgrenze, Groß-/Kleinschreibung egal).",
  "Empfehlung (Heuristik): die Erwähnung steht in einem Listenpunkt oder in einem Satz mit „empfehl“, „Anbieter“, „Dienstleister“, „Lösung“, „z. B.“, „etwa“ oder „beispielsweise“.",
  "Raten beziehen sich nur auf erfolgreiche Antworten; fehlgeschlagene Läufe zählen nicht als 0, sondern als Fehlerquote. Ohne erfolgreiche Antwort: „noch nicht erfasst“.",
];
