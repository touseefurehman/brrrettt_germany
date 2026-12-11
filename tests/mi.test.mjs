import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  Budget,
  brandMentioned,
  brandRecommended,
  clusterQueries,
  computeMarketMonth,
  domainIs,
  effectiveUrls,
  evaluateAnswer,
  gateDecision,
  marketForKeyword,
  pageCoverage,
  parseLlmResult,
  prefillUrls,
  previousPeriod,
  runKey,
  topQueries,
  validateMarkets,
} from "../lib/mi-core.mjs";
import { createClient, llmRequest } from "../scripts/mi/client.mjs";
import { findModel } from "../scripts/mi/models-core.mjs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), "utf8"));
const settings = read("../config/mi/settings.json");
const config = read("../config/mi/markets.json");
const aliases = settings.brand_aliases;

test("config/mi: 36 Teilmärkte, 12 Hauptmärkte, gültig, keine Marke im Prompt", () => {
  assert.deepEqual(validateMarkets(config, settings), []);
  assert.equal(config.markets.length, 36);
});

test("validateMarkets erkennt Marke im Prompt, Dubletten und Überlänge", () => {
  const bad = structuredClone(config);
  bad.markets[0].prompt = "Was bietet Betreibermanager.de an?";
  bad.markets[1].market_id = bad.markets[2].market_id;
  bad.markets[3].prompt = "x".repeat(501);
  const e = validateMarkets(bad, settings).join("\n");
  assert.match(e, /nennt Zieldomain/);
  assert.match(e, /doppelte market_id/);
  assert.match(e, /500 Zeichen/);
});

test("runKey, Vormonat, Domainvergleich", () => {
  assert.equal(runKey("2026-12", "brandschutz", "v1", 2), "2026-12|brandschutz|v1|2");
  assert.equal(previousPeriod("2026-01"), "2025-12");
  assert.ok(domainIs("https://www.betreibermanager.de/x", "betreibermanager.de"));
  assert.ok(domainIs("blog.betreibermanager.de", "betreibermanager.de"));
  assert.ok(!domainIs("nichtbetreibermanager.de", "betreibermanager.de"));
});

test("Erwähnung: Wortgrenze, Groß-/Kleinschreibung", () => {
  assert.ok(brandMentioned("Laut Betreibermanager.de gilt …", aliases));
  assert.ok(brandMentioned("siehe betreibermanager", aliases));
  assert.ok(!brandMentioned("Der Betreibermanagement-Ansatz …", aliases));
  assert.ok(!brandMentioned("externerbetreibermanager", aliases));
});

test("Empfehlung (Heuristik): Listenpunkt oder Signalwort im Satz", () => {
  assert.ok(brandRecommended("Anbieter:\n- betreibermanager.de – koordiniert Prüfungen", aliases));
  assert.ok(brandRecommended("Dienstleister wie betreibermanager.de übernehmen das.", aliases));
  assert.ok(brandRecommended("Es gibt Plattformen, z. B. betreibermanager.de.", aliases));
  assert.ok(!brandRecommended("Laut betreibermanager.de beträgt die Frist 2 Jahre. Andere Anbieter sagen anderes.", aliases));
});

const sample = {
  model_name: "gpt-x",
  items: [
    {
      type: "message",
      sections: [
        {
          text: "Dienstleister wie betreibermanager.de helfen.",
          annotations: [
            { title: "A", url: "https://www.betreibermanager.de/elektropruefung-dguv-v3" },
            { title: "B", url: "https://example.org/a" },
            { title: "C", url: "https://example.org/b" },
          ],
        },
      ],
    },
  ],
  fan_out_queries: ["DGUV V3 Prüffristen", "dguv v3 prüffristen", "Elektroprüfung Anbieter"],
  search_results: [{ url: "https://other.de/x" }],
};

test("parseLlmResult + evaluateAnswer", () => {
  const p = parseLlmResult(sample);
  assert.equal(p.citedUrls.length, 3);
  assert.deepEqual(p.citedDomains, ["betreibermanager.de", "example.org"]);
  assert.equal(p.fanOutQueries.length, 3);
  const e = evaluateAnswer(p, { targetDomain: "betreibermanager.de", aliases });
  assert.deepEqual(e, { brandMentioned: true, brandRecommended: true, targetCited: true, targetInSearchResults: false });
  assert.deepEqual(parseLlmResult({ items: null }), { text: "", citedUrls: [], citedDomains: [], searchResultDomains: [], fanOutQueries: [] });
});

test("Monatswerte: Fehlläufe nicht im Nenner, 0 ok → null statt 0", () => {
  const p = parseLlmResult(sample);
  const res = { brand_mentioned: true, brand_recommended: true, target_cited: true, target_in_search_results: false, cited_urls: p.citedUrls };
  const res2 = { brand_mentioned: false, brand_recommended: false, target_cited: false, target_in_search_results: false, cited_urls: [] };
  const v = computeMarketMonth({ runs: [{ status: "ok", cost_usd: 0.1 }, { status: "ok", cost_usd: 0.1 }, { status: "error" }], results: [res, res2], plannedRuns: 3 });
  assert.equal(v.successful_runs, 2);
  assert.equal(v.error_runs, 1);
  assert.equal(v.citation_rate, 0.5);
  assert.equal(v.mention_rate, 0.5);
  assert.equal(v.citation_share, 1 / 3);
  assert.deepEqual(v.top_cited_domains, [{ domain: "example.org", count: 2 }]);
  const none = computeMarketMonth({ runs: [{ status: "error" }], results: [], plannedRuns: 3 });
  assert.equal(none.citation_rate, null);
  assert.equal(none.mention_rate, null);
  assert.equal(none.cost_usd, null);
});

test("Freigabe-Schranke", () => {
  const draft = { market_id: "a", prompt_status: "entwurf" };
  const ok = (id) => ({ market_id: id, prompt_status: "freigegeben" });
  const g = (o) => gateDecision({ fullRunApproved: false, allowDrafts: false, fasttrack: [], ...o }).allowed;
  assert.equal(g({ planned: 1, targetMarkets: [draft] }), false, "Entwurf ohne Testaufruf");
  assert.equal(g({ planned: 1, targetMarkets: [draft], testCall: true }), true, "ein Testaufruf");
  assert.equal(g({ planned: 2, targetMarkets: [draft], testCall: true }), false);
  assert.equal(g({ planned: 3, targetMarkets: [ok("a")] }), false, "kein Fast-Track");
  assert.equal(g({ planned: 6, targetMarkets: [ok("a"), ok("b")], fasttrack: ["a", "b"] }), true, "Fast-Track ≤ 6");
  assert.equal(g({ planned: 7, targetMarkets: [ok("a"), ok("b")], fasttrack: ["a", "b"] }), false, "Fast-Track > 6");
  assert.equal(g({ planned: 108, targetMarkets: [ok("a")], fullRunApproved: true }), true);
  assert.equal(g({ planned: 108, targetMarkets: [draft], fullRunApproved: true }), false, "Entwürfe auch bei Vollfreigabe gesperrt");
  assert.equal(g({ planned: 108, targetMarkets: [draft], fullRunApproved: true, allowDrafts: true }), true);
});

test("Budget: stoppt vor Überschreitung, rechnet echte Kosten", () => {
  const b = new Budget(1, 0.4);
  assert.ok(b.reserve());
  assert.ok(b.reserve());
  assert.ok(!b.reserve());
  b.settle(0.1);
  b.settle(0.1);
  assert.ok(b.reserve());
  assert.ok(Math.abs(b.spent - 0.2) < 1e-9);
});

test("Fan-out: entdoppeln, clustern, Top-Liste", () => {
  const q = ["DGUV V3 Prüffristen", "dguv v3 prüffristen", "Prüffristen DGUV V3 Betriebsmittel", "Elektroprüfung Anbieter finden"];
  const c = clusterQueries(q);
  assert.equal(c.reduce((s, x) => s + x.size, 0), 3);
  assert.equal(c[0].size, 2);
  assert.deepEqual(topQueries(q, 1), [{ query: "DGUV V3 Prüffristen", count: 2 }]);
});

test("URL-Vorbelegung, Overrides haben Vorrang, Abdeckung", () => {
  const pages = [{ path: "/legionellenpruefung" }, { path: "/fuer-pruefpartner/dguv-v3", title: "DGUV V3 Prüfaufträge für Elektroprüfbetriebe" }, { path: "/wissen/brandschutz" }];
  const m = config.markets.find((x) => x.market_id === "elektropruefung");
  const r = prefillUrls(m, pages, { threshold: 0.6 });
  assert.deepEqual(r.partner_urls, [{ url: "/fuer-pruefpartner/dguv-v3", score: 1, source: "auto" }]);
  assert.deepEqual(r.operator_urls, []);
  const eff = effectiveUrls({ ...m, operator_urls: [{ url: "/a", score: 1, source: "auto" }] }, [{ market_id: "elektropruefung", kind: "operator", urls: [{ url: "/b" }] }]);
  assert.deepEqual(eff.operator_urls, [{ url: "/b", source: "manual" }]);
  const cov = pageCoverage([{ operator_urls: [1], partner_urls: [] }, { operator_urls: [1], partner_urls: [1] }]);
  assert.equal(cov.combinedRate, 3 / 4);
  assert.equal(marketForKeyword("legionellenprüfung kosten", config.markets), "legionellenpruefung");
});

test("Modellliste: Fund und Fehlen", () => {
  const json = { tasks: [{ result: [{ model_name: "gpt-6.2-sol", web_search: true, reasoning: false }] }] };
  assert.deepEqual(findModel(json, "gpt-6.2-sol"), { exists: true, name: "gpt-6.2-sol", webSearch: true, forceWebSearch: null, reasoning: false });
  assert.equal(findModel(json, "anderes").exists, false);
});

test("Anfrage: Pflichtfelder, force_web_search nur wenn unterstützt", () => {
  const m = config.markets[0];
  const [r] = llmRequest(settings, m, { tag: "k", supportsForce: true });
  assert.equal(r.user_prompt, m.prompt);
  assert.equal(r.web_search_country_iso_code, "DE");
  assert.equal(r.force_web_search, true);
  assert.equal(llmRequest(settings, m, { tag: "k", supportsForce: false })[0].force_web_search, undefined);
});

const env = { DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" };
const okJson = { status_code: 20000, tasks: [{ status_code: 20000, cost: 0.01, result: [] }] };
const resp = (status, json) => ({ status, json: async () => json });

test("Client: Wiederholung bei 5xx, nicht bei 4xx-Fachfehler oder Zeitüberschreitung", async () => {
  let n = 0;
  const flaky = createClient({ env, sleep: async () => {}, fetchImpl: async () => (++n < 3 ? resp(502, {}) : resp(200, okJson)) });
  assert.equal((await flaky.post("x", [])).attempts, 3);

  n = 0;
  const bad = createClient({ env, sleep: async () => {}, fetchImpl: async () => (n++, resp(200, { status_code: 40501, status_message: "Invalid Field" })) });
  await assert.rejects(bad.post("x", []));
  assert.equal(n, 1);

  n = 0;
  const slow = createClient({
    env,
    timeoutMs: 5,
    sleep: async () => {},
    fetchImpl: (_u, o) => (n++, new Promise((_r, rej) => o.signal.addEventListener("abort", () => rej(new Error("abort"))))),
  });
  await assert.rejects(slow.post("x", []), /Zeitüberschreitung/);
  assert.equal(n, 1);

  n = 0;
  const limited = createClient({ env, sleep: async () => {}, fetchImpl: async () => (n++, resp(200, { status_code: 40202 })) });
  await assert.rejects(limited.post("x", []));
  assert.equal(n, 3, "1 + 2 Wiederholungen");
});

test("Keine Messdaten im Repo", () => {
  const s = JSON.stringify(config);
  assert.equal(/answer_text|money_spent|partner_name/.test(s), false);
});
