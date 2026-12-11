import Link from "next/link";
import { MI_METHOD_LINES, PARTNER_STATUS_LABEL } from "@/lib/mi-core.mjs";
import type { MarketProfile } from "@/lib/mi";
import { partnerFormLive } from "@/lib/partner";

// Partner-Marktprofil (Akquise von Prüfpartnern). Gleiche Ansicht für /vorschau/markt/<id> und – erst nach Freigabe –
// /fuer-pruefpartner/maerkte/<id>. Zeigt nie Antworttexte, Kosten, Partnernamen, interne Notizen oder personenbezogene Daten.

const pct = (v: number | null) => (v == null ? null : `${Math.round(v * 100)} %`);
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" }) : null);
const NA = <span className="mi-na">noch nicht erfasst</span>;

export function MethodBox({ title = "Methodik & Datenquelle" }: { title?: string }) {
  return (
    <details className="mi-method">
      <summary>{title}</summary>
      <ul>
        {MI_METHOD_LINES.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </details>
  );
}

export function DomainBars({ items }: { items: { domain: string; count: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <ol className="mi-bars">
      {items.map((i) => (
        <li key={i.domain}>
          <span className="mi-bar-label">{i.domain}</span>
          <span className="mi-bar-track" aria-hidden="true">
            <span className="mi-bar-fill" style={{ width: `${(i.count / max) * 100}%` }} />
          </span>
          <span className="mi-bar-value">{i.count}</span>
        </li>
      ))}
    </ol>
  );
}

export default function MarketProfileView({ profile, preview = false }: { profile: MarketProfile; preview?: boolean }) {
  const p = profile;
  const stand = fmtDate(p.measuredAt);
  const cta = partnerFormLive ? "/fuer-pruefpartner#registrierung" : `/kontakt?thema=${encodeURIComponent(`Prüfpartner ${p.market.name}`)}`;
  const urls = [
    ...p.market.operator_urls.map((u) => ({ ...u, kind: "Für Betreiber" })),
    ...p.market.partner_urls.map((u) => ({ ...u, kind: "Für Prüfpartner" })),
  ];
  return (
    <main className="mi-profile">
      {preview && (
        <div role="note" className="mi-preview-note">
          VORSCHAU – nicht veröffentlicht · noindex
        </div>
      )}
      <section className="page-intro">
        <div className="page-width">
          <p className="mi-kicker">MARKTPROFIL · {p.mainMarket}</p>
          <h1>{p.market.name}</h1>
          <p className="muted-note">
            Stand: {stand ?? "noch keine Messung"}
            {p.latestFailed && " · die jüngste Messung ist fehlgeschlagen, angezeigt werden die letzten gültigen Werte"}
          </p>
        </div>
      </section>

      <section className="section page-width section-tight">
        <div className="mi-cards">
          <article className="mi-card">
            <h2>KI-Sichtbarkeit</h2>
            <p className="mi-big">{pct(p.citationRate) ?? NA}</p>
            <p>
              {p.citationRate != null && p.citedAnswers != null
                ? `betreibermanager.de wird in ${p.citedAnswers} von ${p.okAnswers} Antworten als Quelle zitiert.`
                : "Zitate von betreibermanager.de in KI-Antworten."}{" "}
              Modell: ChatGPT ({p.model}) mit Websuche.
            </p>
          </article>

          <article className="mi-card">
            <h2>Partner-Platz</h2>
            <p className="mi-big">{PARTNER_STATUS_LABEL[p.slot.status]}</p>
            <p>{p.slot.nationwide ? "Bundesweit, ein Partner je Teilmarkt." : "Regional vergeben."}</p>
          </article>

          <article className="mi-card">
            <h2>Nachfrage</h2>
            {p.demand ? (
              <>
                <p className="mi-big">{p.demand.volume.toLocaleString("de-DE")}</p>
                <p>
                  Suchanfragen pro Monat (Google, {p.demand.keywords} Keywords)
                  {p.demand.cpc != null && `, Ø CPC ${p.demand.cpc.toLocaleString("de-DE", { style: "currency", currency: "EUR" })}`}.
                </p>
              </>
            ) : (
              <p className="mi-big">{NA}</p>
            )}
          </article>
        </div>
      </section>

      <section className="section page-width section-tight">
        <h2>Welche Anbieter KI heute zitiert</h2>
        {p.topDomains.length ? <DomainBars items={p.topDomains} /> : <p>{NA}</p>}
        <p className="muted-note">Häufigkeit der Quellenangaben in {p.okAnswers || "den"} ChatGPT-Antworten, ohne betreibermanager.de.</p>
      </section>

      <section className="section page-width section-tight">
        <h2>Was Einkäufer die KI fragen</h2>
        {p.queries.length ? (
          <ol className="mi-queries">
            {p.queries.map((q) => (
              <li key={q.query}>{q.query}</li>
            ))}
          </ol>
        ) : (
          <p>{NA}</p>
        )}
        <p className="muted-note">Suchanfragen, die ChatGPT für seine Antwort selbst gestellt hat (Fan-out).</p>
      </section>

      <section className="section page-width section-tight">
        <h2>Unsere Seiten zu diesem Markt</h2>
        {urls.length ? (
          <ul className="mi-links">
            {urls.map((u) => (
              <li key={`${u.kind}${u.url}`}>
                <Link href={u.url}>{u.url}</Link> <span className="muted-note">{u.kind}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>Noch keine eigene Seite – entsteht mit dem Partner.</p>
        )}
      </section>

      <section className="section page-width section-tight">
        <p>
          <Link href={cta} className="rr-btn">
            Als Prüfpartner für {p.market.name} anfragen
          </Link>
        </p>
        <MethodBox />
        <p className="muted-note">Keine Garantie für Rankings, Anfragen oder KI-Empfehlungen.</p>
      </section>
    </main>
  );
}
