import marketConfig from "@/config/mi/markets.json";
import miSettings from "@/config/mi/settings.json";
import { hasDatabase, sql } from "./db";
import {
  effectiveUrls,
  errorRate,
  MI_TOTAL_MARKETS,
  pageCoverage,
  PARTNER_STATUSES,
  previousPeriod,
  topCounts,
  topQueries,
} from "./mi-core.mjs";

// Market Intelligence: Datenzugriff für /admin/market-intelligence und die Partner-Marktprofile.
// Alle Messdaten liegen ausschließlich in Neon. Fehlende Werte sind null („noch nicht erfasst“), nie 0.

export type MiUrl = { url: string; score?: number; source?: string };
export type MiMarket = {
  market_id: string;
  parent_id: string;
  name: string;
  prompt: string;
  prompt_version: string;
  prompt_status: "entwurf" | "freigegeben";
  match_terms?: string[];
  operator_urls: MiUrl[];
  partner_urls: MiUrl[];
};
export type MiMainMarket = { id: string; name: string };
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

export const miMarkets = marketConfig.markets as MiMarket[];
export const miMainMarkets = marketConfig.main_markets as MiMainMarket[];
export const settings = miSettings;
export const miMarket = (id: string) => miMarkets.find((m) => m.market_id === id);
export const mainMarketName = (id: string) => miMainMarkets.find((p) => p.id === id)?.name ?? id;
export const miPublicEnabled = () => process.env.MI_PUBLIC_ENABLED === "true";

export type Monthly = {
  period: string;
  market_id: string;
  successful_runs: number;
  planned_runs: number;
  error_runs: number;
  citation_rate: number | null;
  mention_rate: number | null;
  recommendation_rate: number | null;
  citation_share: number | null;
  search_hit_rate: number | null;
  top_cited_domains: { domain: string; count: number }[];
  cost_usd: number | null;
  measured_at: string | null;
};

const num = (v: unknown) => (v == null ? null : Number(v));
const toMonthly = (r: Record<string, unknown>): Monthly => ({
  period: String(r.period),
  market_id: String(r.market_id),
  successful_runs: Number(r.successful_runs),
  planned_runs: Number(r.planned_runs),
  error_runs: Number(r.error_runs),
  citation_rate: num(r.citation_rate),
  mention_rate: num(r.mention_rate),
  recommendation_rate: num(r.recommendation_rate),
  citation_share: num(r.citation_share),
  search_hit_rate: num(r.search_hit_rate),
  top_cited_domains: (r.top_cited_domains as Monthly["top_cited_domains"]) ?? [],
  cost_usd: num(r.cost_usd),
  measured_at: r.measured_at ? new Date(r.measured_at as string).toISOString() : null,
});

export async function periods(): Promise<string[]> {
  if (!hasDatabase) return [];
  const { rows } = await sql("SELECT DISTINCT period FROM mi_monthly ORDER BY period DESC");
  return rows.map((r) => String(r.period));
}

export async function monthly(period: string): Promise<Monthly[]> {
  if (!hasDatabase) return [];
  const { rows } = await sql("SELECT * FROM mi_monthly WHERE period = $1", [period]);
  return rows.map(toMonthly);
}

type Override = { market_id: string; kind: "operator" | "partner"; urls: MiUrl[] };
export async function overrides(): Promise<Override[]> {
  if (!hasDatabase) return [];
  const { rows } = await sql("SELECT market_id, kind, urls FROM mi_url_overrides");
  return rows.map((r) => ({ market_id: String(r.market_id), kind: r.kind as Override["kind"], urls: (r.urls as MiUrl[]) ?? [] }));
}

/** Teilmärkte mit wirksamen URLs (Overrides vor Konfiguration) */
export async function marketsWithUrls(): Promise<MiMarket[]> {
  const o = await overrides().catch(() => []);
  return miMarkets.map((m) => effectiveUrls(m, o) as MiMarket);
}

export type PartnerSlot = { market_id: string; status: PartnerStatus; partner_name: string | null; nationwide: boolean; note: string | null };
export async function partnerSlots(): Promise<PartnerSlot[]> {
  if (!hasDatabase) return [];
  const { rows } = await sql("SELECT market_id, status, partner_name, nationwide, note FROM mi_partner_status");
  return rows.map((r) => ({
    market_id: String(r.market_id),
    status: r.status as PartnerStatus,
    partner_name: (r.partner_name as string) ?? null,
    nationwide: Boolean(r.nationwide),
    note: (r.note as string) ?? null,
  }));
}

export async function setPartnerSlot(s: PartnerSlot) {
  await sql(
    `INSERT INTO mi_partner_status (market_id, status, partner_name, nationwide, note, updated_at) VALUES ($1,$2,$3,$4,$5, now())
     ON CONFLICT (market_id) DO UPDATE SET status = EXCLUDED.status, partner_name = EXCLUDED.partner_name, nationwide = EXCLUDED.nationwide,
       note = EXCLUDED.note, updated_at = now()`,
    [s.market_id, s.status, s.partner_name || null, s.nationwide, s.note || null],
  );
}

/** Manuelle URLs speichern; leere Eingabe entfernt den Override (dann gilt wieder die Konfiguration) */
export async function setUrlOverride(marketId: string, kind: "operator" | "partner", urls: string[] | null) {
  if (urls === null) return sql("DELETE FROM mi_url_overrides WHERE market_id = $1 AND kind = $2", [marketId, kind]);
  return sql(
    `INSERT INTO mi_url_overrides (market_id, kind, urls, updated_at) VALUES ($1,$2,$3, now())
     ON CONFLICT (market_id, kind) DO UPDATE SET urls = EXCLUDED.urls, updated_at = now()`,
    [marketId, kind, JSON.stringify(urls.map((url) => ({ url, source: "manual" })))],
  );
}

/** Top-100-Keywords (Google, DataForSEO Labs) je Zeitraum; null = nicht erfasst */
export async function top100(period: string): Promise<number | null> {
  if (!hasDatabase) return null;
  const { rows } = await sql(
    "SELECT count(*) FILTER (WHERE position <= 100)::int AS n, count(*)::int AS total FROM mi_keywords WHERE period = $1 AND source = 'ranked'",
    [period],
  );
  return Number(rows[0]?.total) > 0 ? Number(rows[0].n) : null;
}

/** Nachfrage je Teilmarkt aus mi_keywords: Summe Suchvolumen, gewichteter CPC; null = nicht erfasst */
export async function demand(period: string, marketId: string): Promise<{ volume: number; cpc: number | null; keywords: number } | null> {
  if (!hasDatabase) return null;
  const { rows } = await sql(
    `SELECT count(*)::int AS n, sum(search_volume)::bigint AS sv, sum(search_volume * cpc) / NULLIF(sum(search_volume) FILTER (WHERE cpc IS NOT NULL), 0) AS cpc
     FROM mi_keywords WHERE period = $1 AND market_id = $2 AND search_volume IS NOT NULL`,
    [period, marketId],
  );
  const r = rows[0];
  return r && Number(r.n) > 0 ? { volume: Number(r.sv), cpc: num(r.cpc), keywords: Number(r.n) } : null;
}

/** Fan-out-Anfragen der ok-Läufe eines Zeitraums */
export async function fanOut(period: string, marketId: string, limit = 8) {
  if (!hasDatabase) return [];
  const { rows } = await sql(
    `SELECT x.fan_out_queries FROM mi_run_results x JOIN mi_runs r ON r.id = x.run_id WHERE r.period = $1 AND r.market_id = $2 AND r.status = 'ok'`,
    [period, marketId],
  );
  return topQueries(rows.flatMap((r) => (r.fan_out_queries as string[]) ?? []), limit);
}

// --- Partner-Marktprofil (öffentlich tauglich: keine Antworttexte, Kosten, Partnernamen, Notizen) ---

export type MarketProfile = {
  market: MiMarket;
  mainMarket: string;
  model: string;
  /** letzter Zeitraum mit gültigen Werten (≥ 1 ok-Lauf); null = noch nicht gemessen */
  period: string | null;
  measuredAt: string | null;
  /** jüngste Messung fehlgeschlagen → es werden die letzten gültigen Werte gezeigt */
  latestFailed: boolean;
  citationRate: number | null;
  citedAnswers: number | null;
  okAnswers: number;
  topDomains: { domain: string; count: number }[];
  queries: { query: string; count: number }[];
  demand: { volume: number; cpc: number | null; keywords: number } | null;
  slot: { status: PartnerStatus; nationwide: boolean };
};

export async function marketProfile(marketId: string): Promise<MarketProfile | null> {
  const base = miMarket(marketId);
  if (!base) return null;
  const market = (await marketsWithUrls()).find((m) => m.market_id === marketId)!;
  let rows: Monthly[] = [];
  let slot: PartnerSlot | undefined;
  if (hasDatabase) {
    rows = (await sql("SELECT * FROM mi_monthly WHERE market_id = $1 ORDER BY period DESC", [marketId])).rows.map(toMonthly);
    slot = (await partnerSlots()).find((s) => s.market_id === marketId);
  }
  const latest = rows[0];
  const valid = rows.find((r) => r.successful_runs > 0);
  const latestFailed = Boolean(latest && latest.successful_runs === 0 && latest.error_runs > 0 && valid);
  const cited = valid?.citation_rate != null ? Math.round(valid.citation_rate * valid.successful_runs) : null;
  return {
    market,
    mainMarket: mainMarketName(market.parent_id),
    model: settings.model_name,
    period: valid?.period ?? null,
    measuredAt: valid?.measured_at ?? null,
    latestFailed,
    citationRate: valid?.citation_rate ?? null,
    citedAnswers: cited,
    okAnswers: valid?.successful_runs ?? 0,
    topDomains: valid?.top_cited_domains.slice(0, 8) ?? [],
    queries: valid ? await fanOut(valid.period, marketId, 8) : [],
    demand: valid ? await demand(valid.period, marketId) : null,
    slot: { status: slot?.status ?? "verfuegbar", nationwide: slot?.nationwide ?? true },
  };
}

// --- Admin ---

export type Kpis = {
  period: string;
  measuredAt: string | null;
  marketsMeasured: number;
  marketsComplete: number;
  okRuns: number;
  plannedRuns: number;
  errorRuns: number;
  errorRate: number | null;
  citationRate: number | null;
  mentionRate: number | null;
  costUsd: number | null;
  top100: number | null;
  exclusivePartners: number;
  coverage: ReturnType<typeof pageCoverage>;
};

const avg = (xs: (number | null)[], w: number[]) => {
  let s = 0;
  let n = 0;
  xs.forEach((x, i) => {
    if (x != null && w[i] > 0) {
      s += x * w[i];
      n += w[i];
    }
  });
  return n ? s / n : null;
};

export async function kpis(period: string, markets: MiMarket[], slots: PartnerSlot[]): Promise<Kpis> {
  const rows = await monthly(period);
  const ok = rows.map((r) => r.successful_runs);
  const okRuns = ok.reduce((a, b) => a + b, 0);
  const errorRuns = rows.reduce((a, r) => a + r.error_runs, 0);
  const costs = rows.map((r) => r.cost_usd).filter((c): c is number => c != null);
  const dates = rows.map((r) => r.measured_at).filter((d): d is string => !!d).sort();
  return {
    period,
    measuredAt: dates.at(-1) ?? null,
    marketsMeasured: rows.filter((r) => r.successful_runs > 0).length,
    marketsComplete: rows.filter((r) => r.successful_runs >= settings.repetitions).length,
    okRuns,
    plannedRuns: MI_TOTAL_MARKETS * settings.repetitions,
    errorRuns,
    errorRate: errorRate(okRuns, errorRuns),
    // gewichtet nach erfolgreichen Antworten = Anteil aller ok-Antworten
    citationRate: avg(rows.map((r) => r.citation_rate), ok),
    mentionRate: avg(rows.map((r) => r.mention_rate), ok),
    costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
    top100: await top100(period),
    exclusivePartners: slots.filter((s) => s.status === "vergeben").length,
    coverage: pageCoverage(markets),
  };
}

export { previousPeriod, topCounts };

export type AnswerRow = { created_at: string; answer_text: string; cited_domains: string[]; brand_mentioned: boolean; target_cited: boolean };
export async function lastAnswers(marketId: string, n = 3): Promise<AnswerRow[]> {
  if (!hasDatabase) return [];
  const { rows } = await sql(
    `SELECT r.created_at, x.answer_text, x.cited_domains, x.brand_mentioned, x.target_cited FROM mi_run_results x JOIN mi_runs r ON r.id = x.run_id
     WHERE r.market_id = $1 AND r.status = 'ok' ORDER BY r.created_at DESC LIMIT $2`,
    [marketId, n],
  );
  return rows.map((r) => ({
    created_at: new Date(r.created_at as string).toISOString(),
    answer_text: String(r.answer_text ?? ""),
    cited_domains: (r.cited_domains as string[]) ?? [],
    brand_mentioned: Boolean(r.brand_mentioned),
    target_cited: Boolean(r.target_cited),
  }));
}

export type GapRow = { market_id: string; label: string; size: number; search_volume: number | null; cpc: number | null; suggestion: string; status: string };
export async function gaps(period: string): Promise<GapRow[]> {
  if (!hasDatabase) return [];
  const { rows } = await sql("SELECT * FROM mi_gaps WHERE period = $1 ORDER BY size DESC, label", [period]);
  return rows.map((r) => ({
    market_id: String(r.market_id),
    label: String(r.label),
    size: Number(r.size),
    search_volume: num(r.search_volume),
    cpc: num(r.cpc),
    suggestion: String(r.suggestion),
    status: String(r.status),
  }));
}

export type CostRow = { period: string; runs: number; ok: number; errors: number; skipped: number; cost: number | null };
export async function costOverview(): Promise<CostRow[]> {
  if (!hasDatabase) return [];
  const { rows } = await sql(
    `SELECT period, count(*)::int AS runs, count(*) FILTER (WHERE status = 'ok')::int AS ok, count(*) FILTER (WHERE status = 'error')::int AS errors,
       count(*) FILTER (WHERE status = 'skipped_budget')::int AS skipped, sum(cost_usd) AS cost FROM mi_runs GROUP BY period ORDER BY period DESC LIMIT 12`,
  );
  return rows.map((r) => ({ period: String(r.period), runs: Number(r.runs), ok: Number(r.ok), errors: Number(r.errors), skipped: Number(r.skipped), cost: num(r.cost) }));
}
