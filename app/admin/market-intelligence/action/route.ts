import { NextResponse } from "next/server";
import { sameOrigin } from "@/lib/admin";
import { miMarket, setPartnerSlot, setUrlOverride, type PartnerStatus } from "@/lib/mi";
import { PARTNER_STATUSES } from "@/lib/mi-core.mjs";

export const dynamic = "force-dynamic";

const cleanUrls = (raw: string) =>
  [...new Set(raw.split(/\s+/).map((s) => s.trim()).filter(Boolean))].map((u) => {
    if (u.startsWith("/")) return u;
    try {
      const url = new URL(u);
      return /(^|\.)betreibermanager\.de$/.test(url.hostname) ? url.pathname : null;
    } catch {
      return null;
    }
  });

// Aktionen aus /admin/market-intelligence: URL-Korrekturen (mi_url_overrides) und Partner-Platz (mi_partner_status)
export async function POST(req: Request) {
  if (!sameOrigin(req)) return new NextResponse("Forbidden", { status: 403 });
  const fd = await req.formData();
  const marketId = String(fd.get("market_id") ?? "");
  const action = String(fd.get("action") ?? "");
  const base = req.headers.get("origin") ?? req.url;
  const backRaw = String(fd.get("back") ?? "/admin/market-intelligence");
  const back = new URL(backRaw.startsWith("/admin/market-intelligence") ? backRaw : "/admin/market-intelligence", base);
  if (!miMarket(marketId)) return new NextResponse("Ungültig", { status: 400 });
  try {
    if (action === "urls") {
      for (const kind of ["operator", "partner"] as const) {
        const list = cleanUrls(String(fd.get(kind) ?? ""));
        if (list.some((u) => u === null)) throw new Error("Nur Pfade (/…) oder URLs von betreibermanager.de.");
        await setUrlOverride(marketId, kind, list.length ? (list as string[]) : null);
      }
    } else if (action === "partner") {
      const status = String(fd.get("status") ?? "") as PartnerStatus;
      if (!PARTNER_STATUSES.includes(status)) throw new Error("Ungültiger Status.");
      await setPartnerSlot({
        market_id: marketId,
        status,
        partner_name: String(fd.get("partner_name") ?? "").trim().slice(0, 200) || null,
        nationwide: fd.get("nationwide") === "1",
        note: String(fd.get("note") ?? "").trim().slice(0, 2000) || null,
      });
    } else throw new Error("Unbekannte Aktion.");
    back.searchParams.set("ok", "1");
  } catch (e) {
    back.searchParams.set("fehler", e instanceof Error ? e.message : "Fehler");
  }
  return NextResponse.redirect(back, 303);
}
