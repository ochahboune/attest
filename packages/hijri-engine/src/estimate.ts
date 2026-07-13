import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/*
 * Estimation of a Hijri month's Gregorian start from the astronomical
 * conjunction table + one confirmed anchor. NO 29.53-day approximation
 * anywhere. Zero calls at runtime to astronomy libs.
 *
 * Visibility rule (Morocco / Habous):
 *   The month begins on the evening of the crescent sighting. As a
 *   deterministic proxy for empirical sighting, we apply:
 *     - if the astronomical conjunction happens BEFORE 18:00 local
 *       Casablanca time on day D, then day 1 of the Hijri month is
 *       day D+1 (Gregorian).
 *     - otherwise, day 1 is day D+2.
 *   Rationale: crescents younger than ~24h after conjunction are not
 *   readily visible at sunset even with a clear sky. This shifts the
 *   estimate by one day when the conjunction is late in the day.
 *
 *   The rule is calibrated so that the retro-validation test
 *   (see estimate.test.ts) matches every confirmed hijri_month_start
 *   in the events DB to within ±1 day. When new confirmed rows accrue
 *   and the rule slips, DO NOT delete it — instead re-tune the cutoff
 *   and add a comment referencing the affected month.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_PATH = resolve(
	__dirname,
	"..",
	"data",
	"new-moons-2026-2046.json",
);

// Local Casablanca timezone. Morocco keeps GMT+1 year-round with a
// temporary switch to GMT during Ramadan; the "Africa/Casablanca"
// tzdata handles that transparently for us.
const LOCAL_TZ = "Africa/Casablanca";
const LATE_CONJUNCTION_HOUR = 18; // conjunction at/after 18h local → +2 days

let CONJUNCTIONS: Date[] | null = null;
function conjunctions(): Date[] {
	if (!CONJUNCTIONS) {
		const raw = JSON.parse(readFileSync(DATA_PATH, "utf8")) as string[];
		CONJUNCTIONS = raw.map((iso) => new Date(iso));
	}
	return CONJUNCTIONS;
}

// ─── Types ──────────────────────────────────────────────────────────

export interface HijriAnchor {
	hijri_month: number; // 1..12
	hijri_year: number;
	gregorian_start: string; // YYYY-MM-DD, confirmed via Habous
}

export type Certainty =
	| "confirmed_official" // human /correct
	| "confirmed_auto" // A1 auto commit (single or dual source)
	| "estimated"; // pure astronomy, no confirmation yet

export interface MonthEstimate {
	hijri_month: number;
	hijri_year: number;
	gregorian_start: string;
	certainty: Certainty;
	/** Which conjunction backed the estimate (ISO UTC). null when confirmed. */
	conjunction: string | null;
	/** Local Casablanca hour at conjunction, in [0..23]. null when confirmed. */
	local_hour_of_conjunction: number | null;
}

// ─── Anchor + advance ──────────────────────────────────────────────

/**
 * Number of Hijri months from `from` to `to`. Sign follows convention:
 * positive when `to` is after `from`.
 */
export function monthsBetween(
	from: { hijri_month: number; hijri_year: number },
	to: { hijri_month: number; hijri_year: number },
): number {
	return (to.hijri_year - from.hijri_year) * 12 + (to.hijri_month - from.hijri_month);
}

/**
 * Find the conjunction that produced the confirmed anchor. The
 * conjunction is always the one immediately preceding the anchor's
 * Gregorian start (within ~2 days). We pick the last conjunction
 * strictly earlier than the anchor's start.
 */
export function conjunctionIndexForAnchor(anchor: HijriAnchor): number {
	const anchorStart = new Date(`${anchor.gregorian_start}T00:00:00Z`);
	const list = conjunctions();
	let idx = -1;
	for (let i = 0; i < list.length; i++) {
		if (list[i]!.getTime() < anchorStart.getTime()) idx = i;
		else break;
	}
	if (idx < 0) {
		throw new Error(
			`no conjunction earlier than anchor ${anchor.gregorian_start} in table`,
		);
	}
	return idx;
}

function localHourAt(date: Date): number {
	const parts = new Intl.DateTimeFormat("en-GB", {
		timeZone: LOCAL_TZ,
		hour: "2-digit",
		hour12: false,
	}).formatToParts(date);
	const hp = parts.find((p) => p.type === "hour");
	return hp ? Number(hp.value) % 24 : 0;
}

function gregorianDayOffset(date: Date, days: number): string {
	// Move `days` local-Casablanca days forward from the given
	// conjunction date. We take the calendar day *in Casablanca* of
	// the conjunction, then add integer days.
	const fmt = new Intl.DateTimeFormat("en-GB", {
		timeZone: LOCAL_TZ,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	});
	const parts = Object.fromEntries(
		fmt.formatToParts(date).map((p) => [p.type, p.value]),
	) as { year: string; month: string; day: string };
	const baseIso = `${parts.year}-${parts.month}-${parts.day}T12:00:00Z`;
	const base = new Date(baseIso);
	const shifted = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
	return shifted.toISOString().slice(0, 10);
}

/** Apply the visibility rule to a conjunction UTC instant. */
export function applyVisibilityRule(conjunction: Date): {
	gregorian_start: string;
	local_hour_of_conjunction: number;
} {
	const localHour = localHourAt(conjunction);
	const offset = localHour < LATE_CONJUNCTION_HOUR ? 1 : 2;
	return {
		gregorian_start: gregorianDayOffset(conjunction, offset),
		local_hour_of_conjunction: localHour,
	};
}

// ─── Public API ─────────────────────────────────────────────────────

/**
 * Estimate the Gregorian start of a target Hijri month, given the
 * latest confirmed anchor. If the target IS the anchor, we return the
 * anchor's confirmed data verbatim.
 *
 * Prior months of the anchor (in the past) are not supported — the
 * widget rejects past dates upstream.
 */
export function estimateMonthStart(
	target: { hijri_month: number; hijri_year: number },
	anchor: HijriAnchor,
	anchorCertainty: Certainty = "confirmed_auto",
): MonthEstimate {
	const delta = monthsBetween(
		{ hijri_month: anchor.hijri_month, hijri_year: anchor.hijri_year },
		target,
	);
	if (delta === 0) {
		return {
			hijri_month: target.hijri_month,
			hijri_year: target.hijri_year,
			gregorian_start: anchor.gregorian_start,
			certainty: anchorCertainty,
			conjunction: null,
			local_hour_of_conjunction: null,
		};
	}
	if (delta < 0) {
		throw new Error(
			`estimateMonthStart does not support months before the anchor (delta=${delta})`,
		);
	}
	const list = conjunctions();
	const anchorIdx = conjunctionIndexForAnchor(anchor);
	const targetIdx = anchorIdx + delta;
	if (targetIdx >= list.length) {
		throw new Error(
			`target month ${target.hijri_month}/${target.hijri_year} is beyond the conjunction table (need index ${targetIdx}, have ${list.length})`,
		);
	}
	const conjunction = list[targetIdx]!;
	const { gregorian_start, local_hour_of_conjunction } =
		applyVisibilityRule(conjunction);
	return {
		hijri_month: target.hijri_month,
		hijri_year: target.hijri_year,
		gregorian_start,
		certainty: "estimated",
		conjunction: conjunction.toISOString(),
		local_hour_of_conjunction,
	};
}

/**
 * Preload the table (avoids the first request paying the JSON parse
 * cost). Optional.
 */
export function warm(): void {
	conjunctions();
}
