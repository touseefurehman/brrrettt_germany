# Market Intelligence (MI)

Misst monatlich, wie ChatGPT (mit Websuche, über DataForSEO) auf 36 Betreiberpflicht-Fragen antwortet: Wird betreibermanager.de zitiert oder erwähnt, welche Anbieter werden zitiert, was fragt das Modell selbst? Daraus entstehen das interne Dashboard `/admin/market-intelligence` und Partner-Marktprofile für die Akquise von Prüfpartnern.

Das bestehende Messwerkzeug `tools/report-engine` (direkt OpenAI/Perplexity/Gemini) bleibt unabhängig davon bestehen.

## Grundregeln (öffentliches Repo)

- **Keine Daten im Repo.** Messdaten, Antworten, Kosten, Partnernamen und Exporte liegen ausschließlich in Neon. In `config/mi/` steht nur Konfiguration.
- **Öffentliche Actions-Logs.** In CI (`GITHUB_ACTIONS=true`) geben die Skripte nur Zähler und Status aus. Kosten, Domains und Kennzahlen erscheinen nur bei lokalen Läufen.
- **Kostenpflichtige Aufrufe nur nach Freigabe.** Mehr als 1 Aufruf je Lauf nur mit `MI_FULL_RUN_APPROVED=true` (GitHub-Repo-Variable, setzt nur der Auftraggeber) oder per Fast-Track: alle Zielmärkte in `MI_FASTTRACK_MARKETS`, Prompt `freigegeben`, höchstens 6 Aufrufe. Entwurfs-Prompts nur mit `MI_ALLOW_DRAFT_PROMPTS=true` oder als einzelner `--test-call`.
- **Keine erfundenen Zahlen.** Fehlende Werte sind `null` und erscheinen als „noch nicht erfasst“. Fehlläufe zählen nie als Sichtbarkeit 0. Suchvolumen × CPC heißt immer „theoretischer Werbewert, kein Umsatz“.
- **Nichts wird veröffentlicht.** `/fuer-pruefpartner/maerkte*` liefert 404, solange `MI_PUBLIC_ENABLED` nicht `true` ist. Diese Seiten stehen nicht in der Sitemap. Profile sind nur über `/vorschau/markt/<market_id>?token=<PREVIEW_TOKEN>` erreichbar (noindex, no-store).

## Konfiguration

- `config/mi/settings.json`: Zieldomain, Marken-Aliasse, Modell, Websuche, Wiederholungen (3), Systemnachricht, Parallelität (4), Budget je Lauf (10 USD), Zielwerte. `cost_estimates_usd` sind Annahmen nur für Dry-Run-Schätzungen; gegen die DataForSEO-Preisliste prüfen.
- `config/mi/markets.json`: 12 Hauptmärkte, 36 Teilmärkte mit Prompt (≤ 500 Zeichen, ohne Marke), `prompt_version` und `prompt_status` (`entwurf` | `freigegeben`). Dazu optional `match_terms` (zusätzliche Begriffe für die URL-Zuordnung) sowie `operator_urls` und `partner_urls`.
- **URLs:** `npm run mi:prefill-urls` ordnet Sitemap-Seiten (Pfad, Titel, H1 aus `content/**/*.json`) den Teilmärkten zu, mit Score und `source: "auto"`. Unterhalb der Schwelle (`url_match_threshold`) bleibt die Liste leer. Korrekturen im Admin landen in `mi_url_overrides` und haben Vorrang.

## Befehle

| Befehl | Zweck | Kosten |
|---|---|---|
| `npm run mi:validate` | Konfiguration prüfen (36, eindeutig, ≤ 500 Zeichen, keine Marke) | keine |
| `npm run mi:models` | Modell prüfen: vorhanden, Websuche, Reasoning, force_web_search | keine¹ |
| `npm run mi:measure -- --period 2026-12 [--markets a,b] [--limit n] [--dry-run] [--test-call] [--budget 1]` | Messen | ja |
| `npm run mi:analyze -- --period 2026-12` | `mi_monthly` neu berechnen (idempotent) | keine |
| `npm run mi:seo -- --period 2026-12 [--dry-run]` | Google-Keywords (Labs) → `mi_keywords`, Top-100 | ja |
| `npm run mi:gaps -- --period 2026-12 [--enrich] [--dry-run]` | Fan-out clustern, Seiten zuordnen, Lücken als Vorschlag | `--enrich` ja |
| `npm run mi:prefill-urls` | URL-Vorbelegung in `markets.json` | keine |

¹ laut DataForSEO kostenlos; bei Abweichung meldet die Abrechnung es.

Zugang lokal über `.env.local` (`vercel env pull .env.local`, dazu `DATAFORSEO_LOGIN`/`DATAFORSEO_PASSWORD`).

**Append-only:** `run_key = Zeitraum|Markt|Prompt-Version|Wiederholung`. Ein erneuter Lauf überspringt alle `ok`-Schlüssel und rechnet sie nie doppelt ab. Fehl- und Budget-Läufe werden beim nächsten Lauf erneut versucht.

## Datenbank (`lib/db-schema.mjs`)

`mi_runs` (inkl. `raw`, nur intern), `mi_run_results`, `mi_monthly`, `mi_keywords`, `mi_fanout_clusters`, `mi_gaps`, `mi_partner_status` (Partnername nur intern), `mi_url_overrides`. Anlegen mit `npm run db:migrate`, prüfen mit `npm run db:check`.

## Kennzahlen

- **Zitat:** Zieldomain steht in `annotations[].url`.
- **Suchtreffer:** Zieldomain steht in `search_results[].url`.
- **Erwähnung:** Marken-Alias im Text (Wortgrenze, Groß-/Kleinschreibung egal).
- **Empfehlung (Heuristik):** Die Erwähnung steht in einem Listenpunkt oder in einem Satz mit „empfehl“, „Anbieter“, „Dienstleister“, „Lösung“, „z. B.“, „etwa“ oder „beispielsweise“.
- **Zitierrate / Erwähnungsrate:** ok-Antworten mit Zitat bzw. Erwähnung geteilt durch alle ok-Antworten. Fehlläufe stehen nicht im Nenner, sondern in der Fehlerquote. Ohne ok-Antwort ist der Wert `null`.
- **Zitatanteil:** Zitate der Zieldomain geteilt durch alle Zitate.
- **AEO-Marktabdeckung:** Teilmärkte mit ≥ 1 ok-Lauf / 36. Getrennt davon: „vollständig 3/3“.
- **Seitenabdeckung:** Betreiber = Teilmärkte mit Betreiber-URL / 36, Partner = Teilmärkte mit Partner-URL / 36, kombiniert = Summe / 72.
- **Wettbewerber:** zitierte Domains nach Häufigkeit je Teilmarkt, ohne Zieldomain.

## GitHub Actions (`.github/workflows/mi-monthly.yml`)

Läuft am 9. jedes Monats um 06:00 UTC und manuell über `workflow_dispatch` (period, markets, limit, dry_run; Standard Dry-Run). Solange `MI_FULL_RUN_APPROVED` nicht `true` ist, macht der geplante Lauf nur einen Dry-Run. Nach einer Messung läuft `mi:analyze`. Der Workflow committet nichts.

- **Secrets:** `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`, `DATABASE_URL`.
- **Variablen:** `MI_FULL_RUN_APPROVED`, `MI_ALLOW_DRAFT_PROMPTS`, `MI_FASTTRACK_MARKETS`, `MI_BUDGET_USD`.

Setzen ohne Ausgabe:

```
gh secret set DATAFORSEO_LOGIN      # Wert über stdin
gh variable set MI_FULL_RUN_APPROVED --body false
```

## Ansichten

- `/admin/market-intelligence`: Kopfzeile (Zeitraum, Messdatum, Modell, Stichprobe, Fehlerquote, Kosten), Soll/Ist-Karten mit Vormonatsvergleich, Filter Hauptmarkt → Teilmarkt, Detail (Raten, letzte 3 Antworten, Wettbewerber, Fan-out, URLs bearbeiten, Partner-Platz, Vorschau-Link), Content-Lücken, Kosten, CSV-Export `/admin/market-intelligence/export.csv`.
- `components/MarketProfileView.tsx`: Partner-Marktprofil. Zeigt nie Antworttexte, Kosten, Partnernamen oder Notizen.
