import { createHash } from "node:crypto";

/*
 * Canonical hash for a payload — used by the Commit Worker (A1.2) to
 * decide whether two independent extractions from two source_id's
 * carry the same "value". Two extractions concord iff
 * canonicalHash(payload_a) === canonicalHash(payload_b).
 *
 * Implementation: recursively sort object keys, drop `quote` and
 * other free-text fields that vary between sources even for the same
 * fact, then hash the JSON. See test in schemas.test.ts for the exact
 * list of dropped fields per event type.
 */

const DROPPED_KEYS = new Set([
	"quote",
	"quote_lang",
	"confidence",
	"source_url",
	"captured_at",
	"official_link", // visa_rule: URL differs by source
	"procedure_note", // hajj_window: prose varies
	"in_kind_equivalent", // zakat: sometimes only monetary, sometimes only in-kind
]);

function sortKeys(value: unknown): unknown {
	if (value === null || typeof value !== "object") return value;
	if (Array.isArray(value)) return value.map(sortKeys);
	const entries = Object.entries(value as Record<string, unknown>)
		.filter(([k]) => !DROPPED_KEYS.has(k))
		.sort(([a], [b]) => a.localeCompare(b));
	const out: Record<string, unknown> = {};
	for (const [k, v] of entries) out[k] = sortKeys(v);
	return out;
}

export function canonicalHash(payload: unknown): string {
	const canonical = JSON.stringify(sortKeys(payload));
	return createHash("sha256").update(canonical).digest("hex");
}
