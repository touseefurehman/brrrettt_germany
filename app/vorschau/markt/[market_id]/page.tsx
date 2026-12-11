import type { Metadata } from "next";
import { notFound } from "next/navigation";
import MarketProfileView from "@/components/MarketProfileView";
import { previewTokenValid } from "@/lib/b2b";
import { marketProfile } from "@/lib/mi";

// Partner-Marktprofil als Vorschau: /vorschau/markt/<market_id>?token=<PREVIEW_TOKEN>. Ohne gültiges Token 404.
// noindex, no-store (next.config.ts: /vorschau/*), nicht in der Sitemap.
type Props = { params: Promise<{ market_id: string }>; searchParams: Promise<{ token?: string | string[] }> };

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Marktprofil (Vorschau)", robots: { index: false, follow: false, nocache: true } };

export default async function MarketPreview({ params, searchParams }: Props) {
  const t = (await searchParams).token;
  if (!previewTokenValid(Array.isArray(t) ? t[0] : t)) notFound();
  const profile = await marketProfile((await params).market_id);
  if (!profile) notFound();
  return <MarketProfileView profile={profile} preview />;
}
