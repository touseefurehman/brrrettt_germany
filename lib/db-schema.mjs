// Datenbankschema (Neon Postgres). Einzige Quelle für Tabellen und Indizes: genutzt von lib/db.ts (beim ersten Zugriff)
// und von scripts/db-migrate.mjs (npm run db:migrate). Alle Anweisungen sind idempotent.

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS leads (
    id text PRIMARY KEY, token text UNIQUE NOT NULL, confirm_token text, unsub_token text, cluster text NOT NULL,
    company text, domain text, name text, role text, email text, status text NOT NULL, source text NOT NULL DEFAULT 'form',
    created_at timestamptz NOT NULL, confirmed_at timestamptz, last_email_step int, baseline_month text, findings_json jsonb)`,
  `CREATE TABLE IF NOT EXISTS events (
    id text PRIMARY KEY, lead_id text NOT NULL, type text NOT NULL, detail text, created_at timestamptz NOT NULL)`,
  // Tabelle des früheren, nie freigeschalteten Formulars (Spalte „trades“) beiseitelegen statt zu überschreiben
  `DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'partner_applications' AND column_name = 'trades') THEN
      ALTER TABLE partner_applications RENAME TO partner_applications_alt;
    END IF; END $$`,
  `CREATE TABLE IF NOT EXISTS partner_applications (
    id text PRIMARY KEY, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, status_changed_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'neu', company text NOT NULL, contact_name text NOT NULL, email text NOT NULL, phone text,
    categories jsonb NOT NULL, regions jsonb NOT NULL, plz_areas text, qualifications jsonb NOT NULL,
    capacity_days int NOT NULL, mobile_teams int NOT NULL, message text, source_page text NOT NULL,
    utm_source text, utm_medium text, utm_campaign text, utm_term text, utm_content text, referrer text,
    consent_at timestamptz NOT NULL, consent_text_version text NOT NULL, approved_by text, approved_at timestamptz, notes text,
    delete_after timestamptz, web3forms_status text)`,
  `CREATE TABLE IF NOT EXISTS partner_application_events (
    id text PRIMARY KEY, application_id text, created_at timestamptz NOT NULL, type text NOT NULL, detail text)`,
  `CREATE INDEX IF NOT EXISTS leads_status_idx ON leads (status)`,
  `CREATE INDEX IF NOT EXISTS leads_created_at_idx ON leads (created_at)`,
  `CREATE INDEX IF NOT EXISTS events_lead_id_idx ON events (lead_id)`,
  `CREATE INDEX IF NOT EXISTS events_created_at_idx ON events (created_at)`,
  `CREATE INDEX IF NOT EXISTS partner_applications_status_idx ON partner_applications (status)`,
  `CREATE INDEX IF NOT EXISTS partner_applications_created_at_idx ON partner_applications (created_at)`,
  `CREATE INDEX IF NOT EXISTS partner_applications_delete_after_idx ON partner_applications (delete_after)`,
  `CREATE INDEX IF NOT EXISTS partner_application_events_application_id_idx ON partner_application_events (application_id)`,
  `CREATE INDEX IF NOT EXISTS partner_application_events_created_at_idx ON partner_application_events (created_at)`,
  // --- Market Intelligence (scripts/mi, /admin/market-intelligence). Messläufe sind append-only: ok-Läufe werden nie überschrieben. ---
  `CREATE TABLE IF NOT EXISTS mi_runs (
    id bigserial PRIMARY KEY, run_key text UNIQUE NOT NULL, period text NOT NULL, market_id text NOT NULL, prompt_version text NOT NULL,
    repetition int NOT NULL, config_version text NOT NULL, model_requested text NOT NULL, model_used text,
    status text NOT NULL CHECK (status IN ('ok', 'error', 'skipped_budget')), status_message text, attempts int NOT NULL DEFAULT 0,
    cost_usd numeric, money_spent numeric, input_tokens int, output_tokens int, created_at timestamptz NOT NULL DEFAULT now(), raw jsonb)`,
  `CREATE TABLE IF NOT EXISTS mi_run_results (
    run_id bigint PRIMARY KEY REFERENCES mi_runs (id), answer_text text, cited_domains text[] NOT NULL DEFAULT '{}',
    cited_urls jsonb NOT NULL DEFAULT '[]', search_result_domains text[] NOT NULL DEFAULT '{}', fan_out_queries text[] NOT NULL DEFAULT '{}',
    brand_mentioned boolean NOT NULL, brand_recommended boolean NOT NULL, target_cited boolean NOT NULL, target_in_search_results boolean NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS mi_monthly (
    period text NOT NULL, market_id text NOT NULL, successful_runs int NOT NULL, planned_runs int NOT NULL, error_runs int NOT NULL,
    citation_rate double precision, mention_rate double precision, recommendation_rate double precision, citation_share double precision,
    search_hit_rate double precision, top_cited_domains jsonb NOT NULL DEFAULT '[]', cost_usd numeric, measured_at timestamptz,
    computed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (period, market_id))`,
  `CREATE TABLE IF NOT EXISTS mi_keywords (
    period text NOT NULL, source text NOT NULL, keyword text NOT NULL, market_id text, position int, url text,
    search_volume int, cpc numeric, competition double precision, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (period, source, keyword))`,
  `CREATE TABLE IF NOT EXISTS mi_fanout_clusters (
    period text NOT NULL, market_id text NOT NULL, cluster_key text NOT NULL, label text NOT NULL, queries text[] NOT NULL, size int NOT NULL,
    search_volume int, cpc numeric, matched_url text, match_score double precision, updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (period, market_id, cluster_key))`,
  `CREATE TABLE IF NOT EXISTS mi_gaps (
    period text NOT NULL, market_id text NOT NULL, cluster_key text NOT NULL, label text NOT NULL, size int NOT NULL, search_volume int, cpc numeric,
    suggestion text NOT NULL, status text NOT NULL DEFAULT 'vorschlag', updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (period, market_id, cluster_key))`,
  `CREATE TABLE IF NOT EXISTS mi_partner_status (
    market_id text PRIMARY KEY, status text NOT NULL DEFAULT 'verfuegbar' CHECK (status IN ('verfuegbar', 'reserviert', 'vergeben')),
    partner_name text, nationwide boolean NOT NULL DEFAULT true, note text, updated_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS mi_url_overrides (
    market_id text NOT NULL, kind text NOT NULL CHECK (kind IN ('operator', 'partner')), urls jsonb NOT NULL DEFAULT '[]',
    updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (market_id, kind))`,
  `CREATE INDEX IF NOT EXISTS mi_runs_period_market_idx ON mi_runs (period, market_id)`,
  `CREATE INDEX IF NOT EXISTS mi_keywords_period_market_idx ON mi_keywords (period, market_id)`,
];

export const TABLES = [
  "leads", "events", "partner_applications", "partner_application_events",
  "mi_runs", "mi_run_results", "mi_monthly", "mi_keywords", "mi_fanout_clusters", "mi_gaps", "mi_partner_status", "mi_url_overrides",
];
