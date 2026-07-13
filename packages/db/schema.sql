-- Veille — dates confirmées et audit trail
-- Append-only. Corrections via `supersedes`. Jamais d'UPDATE côté événements.

CREATE TABLE IF NOT EXISTS events (
  id            TEXT PRIMARY KEY,        -- ULID
  event_type    TEXT NOT NULL,           -- 'hijri_month_start' | 'zakat_fitr_amount' | ...
  country_code  TEXT NOT NULL,           -- ISO alpha-2, ou 'XX' pour organismes trans-nationaux
  authority_id  TEXT NOT NULL,           -- 'ma-habous' | 'sa-ummalqura' | 'us-isna' | ...
  payload_json  TEXT NOT NULL,           -- JSON, schéma par event_type (packages/db/src/schemas)
  payload_hash  TEXT NOT NULL,           -- hash canonique pour corroboration multi-sources
  quote         TEXT NOT NULL,           -- citation verbatim
  quote_lang    TEXT NOT NULL,           -- 'ar' | 'fr' | 'en' | ...
  source_url    TEXT NOT NULL,
  snapshot_id   TEXT NOT NULL,           -- FK vers snapshots.id (clé R2 / chemin local)
  captured_at   TEXT NOT NULL,           -- ISO 8601 (récupération)
  confirmed_at  TEXT NOT NULL,           -- ISO 8601 (moment du commit)
  confirmed_by  TEXT NOT NULL,           -- 'auto' | username Telegram si /correct
  commit_mode   TEXT NOT NULL,           -- 'auto_single' | 'auto_dual' | 'human'  [A1]
  confidence    TEXT NOT NULL,           -- 'high' | 'medium'
  supersedes    TEXT,                    -- id de la ligne remplacée si correction
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_events_lookup
  ON events (event_type, country_code, authority_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_events_active
  ON events (event_type, country_code)
  WHERE supersedes IS NULL;


CREATE TABLE IF NOT EXISTS snapshots (
  id                TEXT PRIMARY KEY,    -- ULID
  event_type        TEXT NOT NULL,
  authority_id      TEXT NOT NULL,
  source_url        TEXT NOT NULL,
  storage_key       TEXT NOT NULL,       -- chemin R2 (prod) ou local FS (dev)
  captured_at       TEXT NOT NULL,
  extraction_json   TEXT,                -- JSON de la sortie d'extraction (found:true|false)
  sanity_verdict    TEXT,                -- 'pass' | 'reject:<reason>' | 'skip'
  verify_verdict    TEXT,                -- 'confirm' | 'reject:<reason>' | 'skip'
  commit_status     TEXT,                -- 'committed_single' | 'committed_dual' | 'pending' | 'conflict' | 'rejected_sanity' | 'rejected_verify' | 'expired' | 'provider_outage'  [A1/A2]
  event_id          TEXT,                -- FK events.id si commité
  -- A2 provider tracking
  extract_provider  TEXT,                -- ProviderId used for extraction
  extract_model     TEXT,                -- concrete model slug
  verify_provider   TEXT,                -- ProviderId used for verify (null if skipped)
  verify_model      TEXT,
  fallback_used     INTEGER,             -- 0/1; null if pipeline halted before LLM stage
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_snapshots_by_type
  ON snapshots (event_type, captured_at DESC);


-- A1 — Corroborations en attente pour les politiques dual_source
CREATE TABLE IF NOT EXISTS pending_corroboration (
  id            TEXT PRIMARY KEY,        -- ULID
  event_type    TEXT NOT NULL,
  country_code  TEXT NOT NULL,
  authority_id  TEXT NOT NULL,
  payload_hash  TEXT NOT NULL,           -- hash canonique de la valeur extraite
  snapshot_id   TEXT NOT NULL,           -- FK snapshots.id
  expires_at    TEXT NOT NULL,           -- captured_at + 24h
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_pending
  ON pending_corroboration (event_type, country_code, authority_id, payload_hash);
