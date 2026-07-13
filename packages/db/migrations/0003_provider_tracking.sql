-- A2 — provider tracking on the snapshots audit trail.
--
-- Every snapshot records which providers actually did the extract and
-- verify calls, plus whether a fallback slot was used. This is the raw
-- material for the eval harness ("did Llama ever pass verify on
-- Ramadan snapshots?") and for the post-mortem when we notice a
-- committed row is wrong.

ALTER TABLE snapshots ADD COLUMN extract_provider TEXT;   -- ProviderId
ALTER TABLE snapshots ADD COLUMN extract_model    TEXT;   -- concrete model slug
ALTER TABLE snapshots ADD COLUMN verify_provider  TEXT;
ALTER TABLE snapshots ADD COLUMN verify_model     TEXT;
-- SQLite has no bool; 0/1. NULL = the pipeline halted before that stage.
ALTER TABLE snapshots ADD COLUMN fallback_used    INTEGER;
