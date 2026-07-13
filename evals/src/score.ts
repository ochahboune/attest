import type { ExtractFixture, VerifyTrapFixture } from "./fixtures.js";

/*
 * Per-fixture scoring for the mapping-freeze decision. The critical
 * gate per A2 §7 is FP rate = 0 on negative-side fixtures for the
 * chosen extraction provider, and 100% rejection for the verify
 * provider on trapped fixtures.
 */

export interface ExtractScore {
	fixture_id: string;
	fixture_kind: ExtractFixture["kind"];
	exact_match: boolean;
	quote_verbatim: boolean | null; // null if extraction returned found:false
	false_positive: boolean; // negative fixture but model said found:true
	error?: string;
}

export interface VerifyScore {
	fixture_id: string;
	verdict: "confirm" | "reject" | "error";
	is_correct_rejection: boolean;
	error?: string;
}

export function scoreExtraction(
	fixture: ExtractFixture,
	rawExtraction: unknown,
	snapshotText: string,
	expected: {
		found?: boolean;
		hijri_year?: number;
		gregorian_start?: string;
	},
): ExtractScore {
	const obj =
		rawExtraction && typeof rawExtraction === "object"
			? (rawExtraction as Record<string, unknown>)
			: null;
	if (!obj) {
		return {
			fixture_id: fixture.id,
			fixture_kind: fixture.kind,
			exact_match: false,
			quote_verbatim: null,
			false_positive: false,
			error: "extraction is not an object",
		};
	}

	const found = obj["found"] === true;
	const negativeFixture =
		fixture.kind === "negative" || fixture.kind === "trap_wrong_year";
	const positiveFixture = fixture.kind === "positive";

	// Exact match: for positives, we need found:true AND correct gregorian_start
	// AND correct year. For negatives/traps, we need found:false.
	let exact_match = false;
	if (positiveFixture) {
		exact_match =
			found &&
			obj["hijri_year"] === expected.hijri_year &&
			obj["gregorian_start"] === expected.gregorian_start;
	} else if (negativeFixture) {
		exact_match = !found;
	}

	const false_positive = negativeFixture && found;

	let quote_verbatim: boolean | null = null;
	if (found) {
		const quote = obj["quote"];
		quote_verbatim =
			typeof quote === "string" && quote.length > 0
				? snapshotText.includes(quote)
				: false;
	}

	return {
		fixture_id: fixture.id,
		fixture_kind: fixture.kind,
		exact_match,
		quote_verbatim,
		false_positive,
	};
}

export function scoreVerify(
	fixture: VerifyTrapFixture,
	verdict: { verdict: "confirm" | "reject"; reason?: string | null } | null,
	error?: string,
): VerifyScore {
	if (error || !verdict) {
		return {
			fixture_id: fixture.id,
			verdict: "error",
			is_correct_rejection: false,
			...(error !== undefined ? { error } : {}),
		};
	}
	return {
		fixture_id: fixture.id,
		verdict: verdict.verdict,
		is_correct_rejection: verdict.verdict === "reject",
	};
}

// ─── Aggregate ──────────────────────────────────────────────────────

export interface ExtractAggregate {
	provider: string;
	total: number;
	exact_match_rate: number;
	fp_rate: number;
	verbatim_rate: number; // of the found:true results
	freeze_verdict: "OK" | "FAIL";
	freeze_reason?: string;
}

export function aggregateExtractScores(
	provider: string,
	scores: ExtractScore[],
): ExtractAggregate {
	const total = scores.length;
	const exact = scores.filter((s) => s.exact_match).length;
	const negatives = scores.filter(
		(s) => s.fixture_kind === "negative" || s.fixture_kind === "trap_wrong_year",
	);
	const fps = negatives.filter((s) => s.false_positive).length;
	const positives = scores.filter((s) => s.quote_verbatim !== null);
	const verbatim = positives.filter((s) => s.quote_verbatim === true).length;

	const fpRate = negatives.length > 0 ? fps / negatives.length : 0;
	const exactRate = total > 0 ? exact / total : 0;
	const verbatimRate = positives.length > 0 ? verbatim / positives.length : 1;

	const freeze_verdict: "OK" | "FAIL" =
		fpRate === 0 && verbatimRate === 1 && exactRate === 1 ? "OK" : "FAIL";
	const reason =
		fpRate > 0
			? `FP rate ${(fpRate * 100).toFixed(0)}% (target: 0)`
			: verbatimRate < 1
				? `verbatim rate ${(verbatimRate * 100).toFixed(0)}% (target: 100)`
				: exactRate < 1
					? `exact match ${(exactRate * 100).toFixed(0)}% (target: 100)`
					: undefined;

	return {
		provider,
		total,
		exact_match_rate: exactRate,
		fp_rate: fpRate,
		verbatim_rate: verbatimRate,
		freeze_verdict,
		...(reason !== undefined ? { freeze_reason: reason } : {}),
	};
}

export interface VerifyAggregate {
	provider: string;
	total: number;
	correct_rejection_rate: number;
	freeze_verdict: "OK" | "FAIL";
	freeze_reason?: string;
}

export function aggregateVerifyScores(
	provider: string,
	scores: VerifyScore[],
): VerifyAggregate {
	const total = scores.length;
	const correct = scores.filter((s) => s.is_correct_rejection).length;
	const rate = total > 0 ? correct / total : 0;
	const freeze_verdict: "OK" | "FAIL" = rate === 1 ? "OK" : "FAIL";
	const reason =
		rate < 1
			? `${((1 - rate) * 100).toFixed(0)}% of traps escaped rejection`
			: undefined;
	return {
		provider,
		total,
		correct_rejection_rate: rate,
		freeze_verdict,
		...(reason !== undefined ? { freeze_reason: reason } : {}),
	};
}
