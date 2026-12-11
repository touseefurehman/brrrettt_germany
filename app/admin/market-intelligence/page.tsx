import type { Metadata } from "next";
import Link from "next/link";
import CopyLink from "@/components/admin/CopyLink";
import { DomainBars, MethodBox } from "@/components/MarketProfileView";
import { hasDatabase } from "@/lib/db";
import {
  costOverview,
  fanOut,
  gaps,
  kpis,
  lastAnswers,
  mainMarketName,
  marketsWithUrls,
  miMainMarkets,
  monthly,
  partnerSlots,
  periods,
  previousPeriod,
  settings,
  type Kpis,
} from "@/lib/mi";
import { domainIs, PARTNER_STATUSES, PARTNER_STATUS_LABEL } from "@/lib/mi-core.mjs";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Market Intelligence (Admin)", robots: { index: false, follow: false } };

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const pct = (v: number | null) => (v == null ? "noch nicht erfasst" : `${(v * 100).toFixed(0)} %`);
const usd = (v: number | null) => (v == null ? "–" : `${v.toFixed(2)} USD`);
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("de-DE", { timeZone: "Europe/Berlin" }) : "–");

function Delta({ now, prev, percent = false }: { now: number | null; prev: number | null | undefined; percent?: boolean }) {
  if (now == null || prev == null) return <span className="mi-delta">Δ –</span>;
  const d = now - prev;
  const s = percent ? `${d >= 0 ? "+" : ""}${(d * 100).toFixed(0)} Pp.` : `${d >= 0 ? "+" : ""}${d}`;
  return <span className="mi-delta">Δ {s} zum Vormonat</span>;
}

function Card({ title, value, target, children }: { title: string; value: string; target?: string; children?: React.ReactNode }) {
  return (
    <div className="mi-card">
      <h3>{title}</h3>
      <p className="mi-big">{value}</p>
      {target && <p className="muted-note">Ziel: {target}</p>}
      {children}
    </div>
  );
}

/** Interne Auswertung der KI-Sichtbarkeit je Teilmarkt (Basic Auth über middleware.ts). */
export default async function MarketIntelligence({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  let error = "";
  let all: string[] = [];
  try {
    all = await periods();
  } catch (e) {
    error = e instanceof Error ? e.message : "Fehler";
  }
  const period = /^\d{4}-\d{2}$/.test(one(sp.period)) ? one(sp.period) : (all[0] ?? new Date().toISOString().slice(0, 7));
  const prevP = previousPeriod(period);
  const parent = one(sp.main);
  const selected = one(sp.market);
  const markets = await marketsWithUrls();
  const slots = await partnerSlots().catch(() => []);
  let k: Kpis | null = null;
  let prev: Kpis | null = null;
  let rows: Awaited<ReturnType<typeof monthly>> = [];
  try {
    k = await kpis(period, markets, slots);
    prev = all.includes(prevP) ? await kpis(prevP, markets, slots) : null;
    rows = await monthly(period);
  } catch (e) {
    error ||= e instanceof Error ? e.message : "Fehler";
  }
  const shown = markets.filter((m) => !parent || m.parent_id === parent);
  const detail = markets.find((m) => m.market_id === selected);
  const gapRows = await gaps(period).catch(() => []);
  const costRows = await costOverview().catch(() => []);
  const base = process.env.SITE_URL || "https://www.betreibermanager.de";

  return (
    <main className="section page-width mi-admin">
      <h1>Market Intelligence</h1>
      <p>
        <Link href="/admin/leads">Leads</Link> · <Link href="/admin/partner">Prüfpartner</Link> · <Link href="/admin/scores">Scores</Link> ·{" "}
        <a href={`/admin/market-intelligence/export.csv?period=${period}`}>CSV-Export</a>
      </p>
      {!hasDatabase && <p role="alert">DATABASE_URL fehlt: keine Messdaten verfügbar.</p>}
      {error && <p role="alert">Speicher nicht erreichbar: {error}</p>}
      {one(sp.fehler) && <p role="alert">{one(sp.fehler)}</p>}
      {one(sp.ok) && <p role="status">Gespeichert.</p>}

      <p className="mi-meta">
        Zeitraum <strong>{period}</strong> · Messung {fmt(k?.measuredAt ?? null)} · Modell {settings.model_name} · Stichprobe {k?.okRuns ?? 0}/
        {k?.plannedRuns ?? 108} · Fehlerquote {pct(k?.errorRate ?? null)} · Kosten {usd(k?.costUsd ?? null)}
      </p>

      <form method="get" className="mi-filter">
        <label>
          Zeitraum
          <select name="period" defaultValue={period}>
            {[...new Set([period, ...all])].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          Hauptmarkt
          <select name="main" defaultValue={parent}>
            <option value="">alle</option>
            {miMainMarkets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Teilmarkt
          <select name="market" defaultValue={selected}>
            <option value="">–</option>
            {shown.map((m) => (
              <option key={m.market_id} value={m.market_id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="rr-btn-secondary">
          Anzeigen
        </button>
      </form>

      {k && (
        <div className="mi-cards">
          <Card title="Teilmärkte gemessen" value={`${k.marketsMeasured}/36`} target="36/36">
            <p className="muted-note">vollständig 3/3: {k.marketsComplete}/36</p>
            <Delta now={k.marketsMeasured} prev={prev?.marketsMeasured} />
          </Card>
          <Card title="Läufe ok" value={`${k.okRuns}/${k.plannedRuns}`} target={`${k.plannedRuns}/${k.plannedRuns}`}>
            <Delta now={k.okRuns} prev={prev?.okRuns} />
          </Card>
          <Card title="Zitierrate" value={pct(k.citationRate)} target={`> ${settings.target_citation_rate * 100} %`}>
            <Delta now={k.citationRate} prev={prev?.citationRate} percent />
          </Card>
          <Card title="Erwähnungsrate" value={pct(k.mentionRate)} target="> 30 %">
            <Delta now={k.mentionRate} prev={prev?.mentionRate} percent />
          </Card>
          <Card title="Google Top-100-Keywords" value={k.top100 == null ? "noch nicht erfasst" : String(k.top100)}>
            <Delta now={k.top100} prev={prev?.top100} />
          </Card>
          <Card title="Exklusive Partner" value={`${k.exclusivePartners}/36`} target="36/36" />
          <Card title="Seitenabdeckung" value={`${k.coverage.operator + k.coverage.partner}/72`} target="72/72">
            <p className="muted-note">
              Betreiber {k.coverage.operator}/36 · Partner {k.coverage.partner}/36 · kombiniert {pct(k.coverage.combinedRate)}
            </p>
          </Card>
        </div>
      )}

      <h2>Teilmärkte {parent && `· ${mainMarketName(parent)}`}</h2>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Teilmarkt</th>
              <th>Läufe ok/geplant</th>
              <th>Fehler</th>
              <th>Zitierrate</th>
              <th>Erwähnung</th>
              <th>Empfehlung (Heuristik)</th>
              <th>Suchtreffer</th>
              <th>Prompt</th>
              <th>Partner-Platz</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => {
              const r = rows.find((x) => x.market_id === m.market_id);
              return (
                <tr key={m.market_id}>
                  <td>
                    <Link href={`?period=${period}&main=${parent}&market=${m.market_id}`}>{m.name}</Link>
                  </td>
                  <td>{r ? `${r.successful_runs}/${r.planned_runs}` : `0/${settings.repetitions}`}</td>
                  <td>{r?.error_runs ?? 0}</td>
                  <td>{pct(r?.citation_rate ?? null)}</td>
                  <td>{pct(r?.mention_rate ?? null)}</td>
                  <td>{pct(r?.recommendation_rate ?? null)}</td>
                  <td>{pct(r?.search_hit_rate ?? null)}</td>
                  <td>{m.prompt_status}</td>
                  <td>{PARTNER_STATUS_LABEL[slots.find((s) => s.market_id === m.market_id)?.status ?? "verfuegbar"]}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {detail && <Detail period={period} marketId={detail.market_id} markets={markets} slots={slots} rows={rows} base={base} />}

      <h2>Content-Lücken {period}</h2>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Teilmarkt</th>
              <th>Cluster</th>
              <th>Anfragen</th>
              <th>Suchvolumen</th>
              <th>Theoretischer Werbewert*</th>
              <th>Vorschlag</th>
            </tr>
          </thead>
          <tbody>
            {gapRows.map((g) => (
              <tr key={`${g.market_id}${g.label}`}>
                <td>{g.market_id}</td>
                <td>{g.label}</td>
                <td>{g.size}</td>
                <td>{g.search_volume ?? "noch nicht erfasst"}</td>
                <td>{g.search_volume != null && g.cpc != null ? `${(g.search_volume * g.cpc).toFixed(0)} €` : "–"}</td>
                <td>{g.suggestion}</td>
              </tr>
            ))}
            {gapRows.length === 0 && (
              <tr>
                <td colSpan={6}>Keine Lücken erfasst (npm run mi:gaps).</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="muted-note">* Suchvolumen × CPC: theoretischer Werbewert, kein Umsatz. Lücken sind Vorschläge; nichts wird automatisch veröffentlicht.</p>

      <h2>Kosten</h2>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Zeitraum</th>
              <th>Läufe</th>
              <th>ok</th>
              <th>Fehler</th>
              <th>Budget-Stopp</th>
              <th>Kosten</th>
            </tr>
          </thead>
          <tbody>
            {costRows.map((c) => (
              <tr key={c.period}>
                <td>{c.period}</td>
                <td>{c.runs}</td>
                <td>{c.ok}</td>
                <td>{c.errors}</td>
                <td>{c.skipped}</td>
                <td>{usd(c.cost)}</td>
              </tr>
            ))}
            {costRows.length === 0 && (
              <tr>
                <td colSpan={6}>Noch keine Läufe.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="muted-note">Budget je Lauf: {settings.budget_usd_per_run} USD (MI_BUDGET_USD). Vollmessung nur mit MI_FULL_RUN_APPROVED=true.</p>
      <MethodBox />
    </main>
  );
}

async function Detail({
  period,
  marketId,
  markets,
  slots,
  rows,
  base,
}: {
  period: string;
  marketId: string;
  markets: Awaited<ReturnType<typeof marketsWithUrls>>;
  slots: Awaited<ReturnType<typeof partnerSlots>>;
  rows: Awaited<ReturnType<typeof monthly>>;
  base: string;
}) {
  const m = markets.find((x) => x.market_id === marketId)!;
  const r = rows.find((x) => x.market_id === marketId);
  const slot = slots.find((s) => s.market_id === marketId);
  const answers = await lastAnswers(marketId, 3).catch(() => []);
  const queries = await fanOut(period, marketId, 20).catch(() => []);
  const back = `/admin/market-intelligence?period=${period}&market=${marketId}`;
  // Vorschau-Link ohne Token im HTML: das Token ergänzt die Person beim Teilen
  const previewUrl = `${base}/vorschau/markt/${marketId}?token=`;
  return (
    <section className="mi-detail">
      <h2>
        {m.name} <span className="muted-note">{mainMarketName(m.parent_id)}</span>
      </h2>
      <p className="muted-note">
        Prompt ({m.prompt_version}, {m.prompt_status}): {m.prompt}
      </p>
      <p>
        Zitierrate {pct(r?.citation_rate ?? null)} · Erwähnung {pct(r?.mention_rate ?? null)} · Empfehlung (Heuristik){" "}
        {pct(r?.recommendation_rate ?? null)} · Zitatanteil {pct(r?.citation_share ?? null)} · Suchtreffer {pct(r?.search_hit_rate ?? null)} · Kosten{" "}
        {usd(r?.cost_usd ?? null)}
      </p>

      <h3>Letzte Antworten</h3>
      {answers.length === 0 && <p>noch nicht erfasst</p>}
      {answers.map((a, i) => (
        <details key={i} className="mi-answer">
          <summary>
            {fmt(a.created_at)} · {a.target_cited ? "zitiert" : "nicht zitiert"} · {a.brand_mentioned ? "erwähnt" : "nicht erwähnt"}
          </summary>
          <p className="mi-cited">
            {a.cited_domains.map((d) => (
              <mark key={d} className={domainIs(d, settings.target_domain) ? "mi-own" : undefined}>
                {d}
              </mark>
            ))}
          </p>
          <pre className="mi-answer-text">{a.answer_text}</pre>
        </details>
      ))}

      <h3>Wettbewerber (zitierte Domains)</h3>
      {r?.top_cited_domains.length ? <DomainBars items={r.top_cited_domains} /> : <p>noch nicht erfasst</p>}

      <h3>Fan-out-Anfragen</h3>
      {queries.length ? (
        <ol>
          {queries.map((q) => (
            <li key={q.query}>
              {q.query} <span className="muted-note">×{q.count}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p>noch nicht erfasst</p>
      )}

      <h3>URLs</h3>
      <form method="post" action="/admin/market-intelligence/action" className="rr-form">
        <input type="hidden" name="action" value="urls" />
        <input type="hidden" name="market_id" value={marketId} />
        <input type="hidden" name="back" value={back} />
        <label>
          Betreiber-URLs (eine je Zeile; leer = Vorbelegung aus config)
          <textarea name="operator" rows={3} defaultValue={m.operator_urls.map((u) => u.url).join("\n")} />
        </label>
        <label>
          Partner-URLs
          <textarea name="partner" rows={3} defaultValue={m.partner_urls.map((u) => u.url).join("\n")} />
        </label>
        <p className="muted-note">
          Quelle: {[...m.operator_urls, ...m.partner_urls].map((u) => `${u.url} (${u.source}${u.score != null ? ` ${u.score}` : ""})`).join(", ") || "–"}
        </p>
        <button type="submit" className="rr-btn-secondary">
          URLs speichern
        </button>
      </form>

      <h3>Partner-Platz</h3>
      <form method="post" action="/admin/market-intelligence/action" className="rr-form">
        <input type="hidden" name="action" value="partner" />
        <input type="hidden" name="market_id" value={marketId} />
        <input type="hidden" name="back" value={back} />
        <label>
          Status
          <select name="status" defaultValue={slot?.status ?? "verfuegbar"}>
            {PARTNER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {PARTNER_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Partner (intern, nie öffentlich)
          <input name="partner_name" defaultValue={slot?.partner_name ?? ""} />
        </label>
        <label className="rr-check">
          <input type="checkbox" name="nationwide" value="1" defaultChecked={slot?.nationwide ?? true} /> <span>bundesweit</span>
        </label>
        <label>
          Notiz (intern)
          <textarea name="note" rows={2} defaultValue={slot?.note ?? ""} />
        </label>
        <button type="submit" className="rr-btn-secondary">
          Partner-Platz speichern
        </button>
      </form>

      <h3>Partner-Marktprofil</h3>
      <p>
        <code>/vorschau/markt/{marketId}?token=…</code> <CopyLink url={previewUrl} label="Link ohne Token kopieren" />
      </p>
      <p className="muted-note">PREVIEW_TOKEN beim Teilen anhängen. Ohne Token: 404.</p>
    </section>
  );
}
