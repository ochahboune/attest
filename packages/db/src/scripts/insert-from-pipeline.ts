import { readFileSync } from "node:fs";
import { openDb, EVENT_TYPES, type EventType, type CommitMode } from "../index.js";

/*
 * Session 2/3 bridge: take the JSON output of `veille extract` and:
 *   - always write a `snapshots` row with verdicts + provider info,
 *   - INSERT an event only if a proposed_commit is present.
 * Session 4 replaces this with the Commit Worker (policy.ts + dual-
 * source corroboration).
 *
 * Usage:
 *   tsx src/scripts/insert-from-pipeline.ts <db_path> <result.json> [auto_single|auto_dual|human]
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

interface LlmProvenance {
	provider: string;
	model: string;
	fallback_used: boolean;
	latency_ms: number;
}

interface PipelineJson {
	source_id: string;
	source_url: string;
	captured_at: string;
	snapshot: { storage_key: string };
	extraction: {
		found: boolean;
		envelope?: {
			event: string;
			country: string;
			authority: string;
			quote: string;
			quote_lang: string;
			confidence: string;
		};
		payload?: unknown;
	};
	sanity: { pass: boolean; reason?: string } | null;
	verify: { verdict: string } | null;
	proposed_commit: {
		payload: unknown;
		quote: string;
		quote_lang: string;
		confidence: string;
	} | null;
	llm: { extract: LlmProvenance | null; verify: LlmProvenance | null };
	outage: { task: string; attempted: string[]; message: string } | null;
}

const result = JSON.parse(readFileSync(resultPath, "utf8")) as PipelineJson;

const client = openDb(dbPath);
const inferredType = result.extraction.envelope?.event as EventType | undefined;
const eventType =
	inferredType && EVENT_TYPES.includes(inferredType)
		? inferredType
		: "hijri_month_start"; // Session 3 hardcode; multi-event in Session 4+.

const authorityId =
	result.extraction.envelope?.authority ??
	extractAuthorityFromSourceId(result.source_id);

const snapshot = client.insertSnapshot({
	event_type: eventType,
	authority_id: authorityId,
	source_url: result.source_url,
	storage_key: result.snapshot.storage_key,
	captured_at: result.captured_at,
});

const commitStatus = pickCommitStatus(result, mode);
client.updateSnapshotVerdicts(snapshot.id, {
	extraction_json: JSON.stringify(result.extraction),
	sanity_verdict: result.sanity
		? result.sanity.pass
			? "pass"
			: `reject:${result.sanity.reason ?? "unknown"}`
		: null,
	verify_verdict: result.verify?.verdict ?? null,
	commit_status: commitStatus,
	extract_provider: result.llm.extract?.provider ?? null,
	extract_model: result.llm.extract?.model ?? null,
	verify_provider: result.llm.verify?.provider ?? null,
	verify_model: result.llm.verify?.model ?? null,
	fallback_used: computeFallbackFlag(result),
});

if (!result.proposed_commit || !result.extraction.envelope) {
	console.log(
		JSON.stringify(
			{
				snapshot_id: snapshot.id,
				commit_status: commitStatus,
				no_event_inserted: true,
				outage: result.outage,
			},
			null,
			2,
		),
	);
	process.exit(0);
}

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
			extract_provider: result.llm.extract?.provider,
			verify_provider: result.llm.verify?.provider,
		},
		null,
		2,
	),
);

// ─── Helpers ────────────────────────────────────────────────────────

function extractAuthorityFromSourceId(source_id: string): string {
	// "ma-habous-ramadan-1447" → "ma-habous"; heuristic for Session 3
	// when the outage path denies us the envelope.
	const parts = source_id.split("-");
	return parts.length >= 2 ? `${parts[0]}-${parts[1]}` : source_id;
}

function pickCommitStatus(
	result: PipelineJson,
	mode: CommitMode,
): string {
	if (result.outage) return "provider_outage";
	if (result.sanity && !result.sanity.pass) return "rejected_sanity";
	if (result.verify?.verdict === "reject") return "rejected_verify";
	if (!result.proposed_commit) return "skipped";
	return mode === "auto_dual" ? "committed_dual" : "committed_single";
}

function computeFallbackFlag(result: PipelineJson): number | null {
	const anyFallback =
		result.llm.extract?.fallback_used === true ||
		result.llm.verify?.fallback_used === true;
	if (result.llm.extract === null && result.llm.verify === null) return null;
	return anyFallback ? 1 : 0;
}
