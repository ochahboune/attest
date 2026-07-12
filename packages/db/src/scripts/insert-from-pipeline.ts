import { readFileSync } from "node:fs";
import { openDb, EVENT_TYPES, type EventType, type CommitMode } from "../index.js";

/*
 * Session 2 bridge: take the JSON output of `veille extract` (the
 * pipeline result), pull the `proposed_commit`, and insert it into
 * events. Session 3 replaces this with the Commit Worker + policy.ts.
 *
 * Usage:
 *   tsx src/scripts/insert-from-pipeline.ts <db_path> <result.json> [commit_mode]
 *
 * commit_mode defaults to `auto_single` (session 2 has no dual-source
 * mechanism yet).
 */

function usage(): never {
	console.error(
		"usage: insert-from-pipeline <db_path> <result.json> [auto_single|auto_dual|human]",
	);
	process.exit(2);
}

const [, , dbPath, resultPath, modeArg = "auto_single"] = process.argv;
if (!dbPath || !resultPath) usage();

const mode = modeArg as CommitMode;
if (mode !== "auto_single" && mode !== "auto_dual" && mode !== "human") {
	usage();
}

const result = JSON.parse(readFileSync(resultPath, "utf8")) as {
	source_id: string;
	source_url: string;
	captured_at: string;
	snapshot: { storage_key: string };
	extraction: {
		found: boolean;
		envelope?: { event: string; country: string; authority: string; quote: string; quote_lang: string; confidence: string };
		payload?: unknown;
	};
	sanity: { pass: boolean; reason?: string } | null;
	verify: { verdict: string } | null;
	proposed_commit: { payload: unknown; quote: string; quote_lang: string; confidence: string } | null;
};

if (!result.proposed_commit || !result.extraction.envelope) {
	console.error("No proposed_commit in this pipeline result — nothing to insert.");
	console.error(
		JSON.stringify(
			{ extraction: result.extraction.found, sanity: result.sanity, verify: result.verify },
			null,
			2,
		),
	);
	process.exit(3);
}

const client = openDb(dbPath);

const eventType = result.extraction.envelope.event as EventType;
if (!EVENT_TYPES.includes(eventType)) {
	console.error(`Unknown event_type in extraction envelope: ${eventType}`);
	process.exit(4);
}

const snapshot = client.insertSnapshot({
	event_type: eventType,
	authority_id: result.extraction.envelope.authority,
	source_url: result.source_url,
	storage_key: result.snapshot.storage_key,
	captured_at: result.captured_at,
});

client.updateSnapshotVerdicts(snapshot.id, {
	extraction_json: JSON.stringify(result.extraction),
	sanity_verdict: result.sanity?.pass ? "pass" : `reject:${result.sanity?.reason ?? "unknown"}`,
	verify_verdict: result.verify?.verdict ?? "skip",
	commit_status: mode === "auto_dual" ? "committed_dual" : "committed_single",
});

const event = client.insertEvent({
	event_type: eventType,
	country_code: result.extraction.envelope.country,
	authority_id: result.extraction.envelope.authority,
	payload: result.proposed_commit.payload,
	quote: result.proposed_commit.quote,
	quote_lang: result.proposed_commit.quote_lang,
	source_url: result.source_url,
	snapshot_id: snapshot.id,
	captured_at: result.captured_at,
	confirmed_at: new Date().toISOString(),
	confirmed_by: mode === "human" ? "manual" : "auto",
	commit_mode: mode,
	confidence: result.proposed_commit.confidence as "high" | "medium",
});

client.updateSnapshotVerdicts(snapshot.id, { event_id: event.id });

console.log(
	JSON.stringify(
		{
			inserted_event_id: event.id,
			snapshot_id: snapshot.id,
			event_type: event.event_type,
			country_code: event.country_code,
			authority_id: event.authority_id,
			commit_mode: event.commit_mode,
		},
		null,
		2,
	),
);
