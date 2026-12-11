import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MethodBox } from "@/components/MarketProfileView";
import { PARTNER_STATUS_LABEL } from "@/lib/mi-core.mjs";
import { miMainMarkets, miMarkets, miPublicEnabled, partnerSlots } from "@/lib/mi";

// Übersicht der Partner-Marktprofile. 404, solange MI_PUBLIC_ENABLED nicht "true" ist (nicht in der Sitemap).
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Märkte für Prüfpartner" };

export default async function MarketsOverview() {
  if (!miPublicEnabled()) notFound();
  const slots = await partnerSlots().catch(() => []);
  const label = (id: string) => PARTNER_STATUS_LABEL[slots.find((s) => s.market_id === id)?.status ?? "verfuegbar"];
  return (
    <main className="section page-width">
      <h1>Märkte für Prüfpartner</h1>
      {miMainMarkets.map((p) => (
        <section key={p.id} className="section-tight">
          <h2>{p.name}</h2>
          <ul className="mi-links">
            {miMarkets
              .filter((m) => m.parent_id === p.id)
              .map((m) => (
                <li key={m.market_id}>
                  <Link href={`/fuer-pruefpartner/maerkte/${m.market_id}`}>{m.name}</Link> <span className="muted-note">Partner-Platz: {label(m.market_id)}</span>
                </li>
              ))}
          </ul>
        </section>
      ))}
      <MethodBox />
      <p className="muted-note">Keine Garantie für Rankings, Anfragen oder KI-Empfehlungen.</p>
    </main>
  );
}
