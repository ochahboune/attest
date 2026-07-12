import type { HijriMonthStartPayload } from "@veille/db";

export interface HijriSanityContext {
	// The window the caller (source config) says is astronomically
	// possible for this month. Both are ISO YYYY-MM-DD.
	date_a: string;
	date_b: string;
	hijri_year: number;
	hijri_month_name: string;
}

export type SanityVerdict =
	| { pass: true }
	| { pass: false; reason: string };

/**
 * Sanity check for hijri_month_start:
 *   - gregorian_start MUST match date_a or date_b (the two
 *     astronomically possible days).
 *   - hijri_year MUST match the expected year.
 *   - hijri_month_name MUST match the expected month (byte-equal on
 *     the Arabic string).
 *
 * Anything else = hard reject. No commit even if extraction and
 * verification passed.
 */
export function checkHijriMonthStart(
	payload: HijriMonthStartPayload,
	ctx: HijriSanityContext,
): SanityVerdict {
	if (payload.hijri_year !== ctx.hijri_year) {
		return {
			pass: false,
			reason: `hijri_year mismatch: got ${payload.hijri_year}, expected ${ctx.hijri_year}`,
		};
	}
	if (payload.hijri_month !== ctx.hijri_month_name) {
		return {
			pass: false,
			reason: `hijri_month mismatch: got "${payload.hijri_month}", expected "${ctx.hijri_month_name}"`,
		};
	}
	if (
		payload.gregorian_start !== ctx.date_a &&
		payload.gregorian_start !== ctx.date_b
	) {
		return {
			pass: false,
			reason: `gregorian_start ${payload.gregorian_start} outside astronomical window [${ctx.date_a}, ${ctx.date_b}]`,
		};
	}
	return { pass: true };
}
