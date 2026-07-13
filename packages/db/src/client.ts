import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { ulid } from "ulid";
import { canonicalHash } from "./canonical.js";
import type { EventType } from "./schemas/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = resolve(__dirname, "../schema.sql");

export type CommitMode = "auto_single" | "auto_dual" | "human";
export type Confidence = "high" | "medium";

export interface EventRow {
	id: string;
	event_type: EventType;
	country_code: string;
	authority_id: string;
	payload_json: string;
	payload_hash: string;
	quote: string;
	quote_lang: string;
	source_url: string;
	snapshot_id: string;
	captured_at: string;
	confirmed_at: string;
	confirmed_by: string;
	commit_mode: CommitMode;
	confidence: Confidence;
	supersedes: string | null;
	created_at: string;
}

export interface SnapshotRow {
	id: string;
	event_type: EventType;
	authority_id: string;
	source_url: string;
	storage_key: string;
	captured_at: string;
	extraction_json: string | null;
	sanity_verdict: string | null;
	verify_verdict: string | null;
	commit_status: string | null;
	event_id: string | null;
	// A2 — provider tracking
	extract_provider: string | null;
	extract_model: string | null;
	verify_provider: string | null;
	verify_model: string | null;
	fallback_used: number | null;
	created_at: string;
}

export interface Client {
	insertSnapshot(input: NewSnapshot): SnapshotRow;
	updateSnapshotVerdicts(id: string, patch: SnapshotVerdictPatch): void;
	insertEvent(input: NewEvent): EventRow;
	latestActiveEvent(
		event_type: EventType,
		country_code: string,
		authority_id: string,
	): EventRow | null;
	rawDb(): Database.Database;
}

export interface NewSnapshot {
	event_type: EventType;
	authority_id: string;
	source_url: string;
	storage_key: string;
	captured_at: string;
}

export interface SnapshotVerdictPatch {
	extraction_json?: string | null;
	sanity_verdict?: string | null;
	verify_verdict?: string | null;
	commit_status?: string | null;
	event_id?: string | null;
	extract_provider?: string | null;
	extract_model?: string | null;
	verify_provider?: string | null;
	verify_model?: string | null;
	fallback_used?: number | null;
}

export interface NewEvent {
	event_type: EventType;
	country_code: string;
	authority_id: string;
	payload: unknown; // will be JSON-stringified and hashed
	quote: string;
	quote_lang: string;
	source_url: string;
	snapshot_id: string;
	captured_at: string;
	confirmed_at: string;
	confirmed_by: string;
	commit_mode: CommitMode;
	confidence: Confidence;
	supersedes?: string | null;
}

export function openDb(path = "data.db"): Client {
	const db = new Database(path);
	db.pragma("journal_mode = WAL");
	db.pragma("foreign_keys = ON");
	db.exec(readFileSync(SCHEMA_PATH, "utf8"));

	const insertSnapshotStmt = db.prepare<[
		string, EventType, string, string, string, string,
	]>(`INSERT INTO snapshots
        (id, event_type, authority_id, source_url, storage_key, captured_at)
        VALUES (?, ?, ?, ?, ?, ?)`);

	const insertEventStmt = db.prepare(`
		INSERT INTO events (
			id, event_type, country_code, authority_id,
			payload_json, payload_hash,
			quote, quote_lang,
			source_url, snapshot_id,
			captured_at, confirmed_at, confirmed_by,
			commit_mode, confidence, supersedes
		) VALUES (
			@id, @event_type, @country_code, @authority_id,
			@payload_json, @payload_hash,
			@quote, @quote_lang,
			@source_url, @snapshot_id,
			@captured_at, @confirmed_at, @confirmed_by,
			@commit_mode, @confidence, @supersedes
		)`);

	const selectEventStmt = db.prepare<[string, EventType, string, string]>(
		`SELECT * FROM events WHERE id = ? AND event_type = ? AND country_code = ? AND authority_id = ?`,
	);

	const selectLatestActiveStmt = db.prepare<[EventType, string, string]>(`
		SELECT * FROM events
		WHERE event_type = ?
		  AND country_code = ?
		  AND authority_id = ?
		  AND supersedes IS NULL
		ORDER BY created_at DESC
		LIMIT 1`);

	return {
		insertSnapshot(input) {
			const id = ulid();
			insertSnapshotStmt.run(
				id,
				input.event_type,
				input.authority_id,
				input.source_url,
				input.storage_key,
				input.captured_at,
			);
			const row = db
				.prepare<[string]>(`SELECT * FROM snapshots WHERE id = ?`)
				.get(id) as SnapshotRow;
			return row;
		},

		updateSnapshotVerdicts(id, patch) {
			const fields: string[] = [];
			const values: (string | number | null)[] = [];
			for (const key of [
				"extraction_json",
				"sanity_verdict",
				"verify_verdict",
				"commit_status",
				"event_id",
				"extract_provider",
				"extract_model",
				"verify_provider",
				"verify_model",
				"fallback_used",
			] as const) {
				if (patch[key] !== undefined) {
					fields.push(`${key} = ?`);
					values.push(patch[key] ?? null);
				}
			}
			if (fields.length === 0) return;
			values.push(id);
			db.prepare(
				`UPDATE snapshots SET ${fields.join(", ")} WHERE id = ?`,
			).run(...values);
		},

		insertEvent(input) {
			const id = ulid();
			const payload_json = JSON.stringify(input.payload);
			const payload_hash = canonicalHash(input.payload);
			insertEventStmt.run({
				id,
				event_type: input.event_type,
				country_code: input.country_code,
				authority_id: input.authority_id,
				payload_json,
				payload_hash,
				quote: input.quote,
				quote_lang: input.quote_lang,
				source_url: input.source_url,
				snapshot_id: input.snapshot_id,
				captured_at: input.captured_at,
				confirmed_at: input.confirmed_at,
				confirmed_by: input.confirmed_by,
				commit_mode: input.commit_mode,
				confidence: input.confidence,
				supersedes: input.supersedes ?? null,
			});
			const row = selectEventStmt.get(
				id,
				input.event_type,
				input.country_code,
				input.authority_id,
			) as EventRow;
			return row;
		},

		latestActiveEvent(event_type, country_code, authority_id) {
			const row = selectLatestActiveStmt.get(
				event_type,
				country_code,
				authority_id,
			);
			return (row as EventRow | undefined) ?? null;
		},

		rawDb() {
			return db;
		},
	};
}
