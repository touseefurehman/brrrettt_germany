import { csvCell } from "@/lib/admin";
import { mainMarketName, marketsWithUrls, monthly, partnerSlots } from "@/lib/mi";

export const dynamic = "force-dynamic";

// CSV-Export der Monatswerte je Teilmarkt (nur Admin, Basic Auth über middleware.ts). Keine Antworttexte.
export async function GET(req: Request) {
  const p = new URL(req.url).searchParams.get("period") ?? "";
  const period = /^\d{4}-\d{2}$/.test(p) ? p : new Date().toISOString().slice(0, 7);
  const [rows, markets, slots] = await Promise.all([monthly(period), marketsWithUrls(), partnerSlots()]);
  const head = [
    "zeitraum", "hauptmarkt", "market_id", "teilmarkt", "prompt_status", "laeufe_ok", "laeufe_geplant", "laeufe_fehler", "zitierrate", "erwaehnungsrate",
    "empfehlungsrate_heuristik", "zitatanteil", "suchtrefferrate", "top_domains", "kosten_usd", "gemessen_am", "betreiber_urls", "partner_urls",
    "partner_platz", "bundesweit",
  ];
  const out = markets.map((m) => {
    const r = rows.find((x) => x.market_id === m.market_id);
    const s = slots.find((x) => x.market_id === m.market_id);
    return [
      period, mainMarketName(m.parent_id), m.market_id, m.name, m.prompt_status, r?.successful_runs ?? 0, r?.planned_runs ?? "", r?.error_runs ?? 0,
      r?.citation_rate ?? "", r?.mention_rate ?? "", r?.recommendation_rate ?? "", r?.citation_share ?? "", r?.search_hit_rate ?? "",
      (r?.top_cited_domains ?? []).map((d) => `${d.domain} (${d.count})`).join("; "), r?.cost_usd ?? "", r?.measured_at ?? "",
      m.operator_urls.map((u) => u.url).join("; "), m.partner_urls.map((u) => u.url).join("; "), s?.status ?? "verfuegbar", s ? String(s.nationwide) : "true",
    ];
  });
  const body = [head, ...out].map((r) => r.map((c) => csvCell(c as string | number)).join(",")).join("\n");
  return new Response("﻿" + body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="market-intelligence-${period}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
