import type { Metadata } from "next";
import { notFound } from "next/navigation";
import MarketProfileView from "@/components/MarketProfileView";
import { marketProfile, miPublicEnabled } from "@/lib/mi";

// Öffentliches Partner-Marktprofil. 404, solange MI_PUBLIC_ENABLED nicht "true" ist (nicht in der Sitemap).
type Props = { params: Promise<{ market_id: string }> };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  if (!miPublicEnabled()) return { robots: { index: false, follow: false } };
  const p = await marketProfile((await params).market_id);
  return p ? { title: `Marktprofil ${p.market.name} für Prüfpartner`, alternates: { canonical: `/fuer-pruefpartner/maerkte/${p.market.market_id}` } } : {};
}

export default async function PublicMarketProfile({ params }: Props) {
  if (!miPublicEnabled()) notFound();
  const profile = await marketProfile((await params).market_id);
  if (!profile) notFound();
  return <MarketProfileView profile={profile} />;
}
