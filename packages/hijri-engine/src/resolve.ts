import { estimateMonthStart, type Certainty, type HijriAnchor } from "./estimate.js";
import { holidayBySlug, type Holiday } from "./holidays.js";
import type { ConfirmedMonthStart } from "./today.js";

/*
 * Given a target (holiday | free day/month) and a target Hijri year,
 * plus the set of confirmed month starts we hold, return the
 * Gregorian date + the honest certainty.
 *
 *   - If we have a confirmed row for the (month, year) that owns the
 *     target day → certainty inherits from that row.
 *   - Otherwise → estimate from the latest confirmed anchor. Certainty
 *     is "estimated".
 *
 * The widget and the "next holiday" section both feed on this.
 */

export interface ResolvedDate {
	gregorian: string; // YYYY-MM-DD
	certainty: Certainty;
	hijri_month: number;
	hijri_year: number;
	hijri_day: number;
	/** Which confirmed row covered this (null when we had to estimate). */
	covering_source: ConfirmedMonthStart | null;
	/** The anchor used when estimating (null when the row was direct). */
	estimated_from: ConfirmedMonthStart | null;
}

function addDays(iso: string, days: number): string {
	const d = new Date(`${iso}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/**
 * Pick the confirmed month start that owns (or immediately precedes)
 * the target (month, year). Direct match if we hold that (month,
 * year); otherwise the latest earlier anchor.
 */
function pickAnchor(
	target: { hijri_month: number; hijri_year: number },
	starts: ConfirmedMonthStart[],
): {
	direct: ConfirmedMonthStart | null;
	earlier_anchor: ConfirmedMonthStart | null;
} {
	const direct =
		starts.find(
			(s) =>
				s.hijri_month === target.hijri_month &&
				s.hijri_year === target.hijri_year,
		) ?? null;

	const earlier = starts
		.filter(
			(s) =>
				s.hijri_year * 12 + s.hijri_month <
				target.hijri_year * 12 + target.hijri_month,
		)
		.sort(
			(a, b) =>
				b.hijri_year * 12 + b.hijri_month - (a.hijri_year * 12 + a.hijri_month),
		);

	return { direct, earlier_anchor: earlier[0] ?? null };
}

/**
 * Resolve a specific Hijri (day, month, year) → Gregorian.
 */
export function resolveHijriDate(
	target: { hijri_day: number; hijri_month: number; hijri_year: number },
	starts: ConfirmedMonthStart[],
): ResolvedDate | null {
	const { direct, earlier_anchor } = pickAnchor(target, starts);

	if (direct) {
		const gregorian = addDays(direct.gregorian_start, target.hijri_day - 1);
		return {
			gregorian,
			certainty: direct.source_certainty,
			hijri_month: target.hijri_month,
			hijri_year: target.hijri_year,
			hijri_day: target.hijri_day,
			covering_source: direct,
			estimated_from: null,
		};
	}

	if (!earlier_anchor) return null;

	const anchor: HijriAnchor = {
		hijri_month: earlier_anchor.hijri_month,
		hijri_year: earlier_anchor.hijri_year,
		gregorian_start: earlier_anchor.gregorian_start,
	};
	const estimate = estimateMonthStart(
		{ hijri_month: target.hijri_month, hijri_year: target.hijri_year },
		anchor,
	);
	return {
		gregorian: addDays(estimate.gregorian_start, target.hijri_day - 1),
		certainty: "estimated",
		hijri_month: target.hijri_month,
		hijri_year: target.hijri_year,
		hijri_day: target.hijri_day,
		covering_source: null,
		estimated_from: earlier_anchor,
	};
}

export interface ResolvedHoliday {
	holiday: Holiday;
	hijri_year: number;
	resolved: ResolvedDate;
}

/**
 * Resolve a Holiday for a given Hijri year to its Gregorian date.
 */
export function resolveHoliday(
	holiday: Holiday,
	hijri_year: number,
	starts: ConfirmedMonthStart[],
): ResolvedHoliday | null {
	const resolved = resolveHijriDate(
		{
			hijri_day: holiday.day,
			hijri_month: holiday.month,
			hijri_year,
		},
		starts,
	);
	if (!resolved) return null;
	return { holiday, hijri_year, resolved };
}

/**
 * Find the next holiday coming up from `nowGregorian`, walking
 * upcoming Hijri years until one lands in the future.
 */
export function nextHoliday(
	nowGregorian: string,
	starts: ConfirmedMonthStart[],
	holidays: Holiday[],
	scanYearsForward = 3,
): ResolvedHoliday | null {
	if (starts.length === 0) return null;
	// Pick the current Hijri year from the latest applicable start.
	const applicable = starts
		.filter((s) => s.gregorian_start <= nowGregorian)
		.sort((a, b) => (a.gregorian_start < b.gregorian_start ? 1 : -1));
	const currentYear =
		applicable[0]?.hijri_year ??
		Math.max(...starts.map((s) => s.hijri_year));

	const candidates: ResolvedHoliday[] = [];
	for (let y = currentYear; y <= currentYear + scanYearsForward; y++) {
		for (const holiday of holidays) {
			const r = resolveHoliday(holiday, y, starts);
			if (r && r.resolved.gregorian > nowGregorian) {
				candidates.push(r);
			}
		}
	}
	candidates.sort((a, b) =>
		a.resolved.gregorian < b.resolved.gregorian ? -1 : 1,
	);
	return candidates[0] ?? null;
}

/**
 * True iff we are currently inside Ramadan of some Hijri year.
 * Uses the current active start on `nowGregorian`.
 */
export function isInsideRamadan(
	nowGregorian: string,
	starts: ConfirmedMonthStart[],
): { inside: boolean; day?: number; year?: number } {
	const applicable = starts
		.filter((s) => s.gregorian_start <= nowGregorian && s.hijri_month === 9)
		.sort((a, b) => (a.gregorian_start < b.gregorian_start ? 1 : -1));
	const latestRamadan = applicable[0];
	if (!latestRamadan) return { inside: false };
	const daysIn = Math.round(
		(new Date(`${nowGregorian}T00:00:00Z`).getTime() -
			new Date(`${latestRamadan.gregorian_start}T00:00:00Z`).getTime()) /
			(24 * 60 * 60 * 1000),
	);
	if (daysIn < 0 || daysIn > 29) return { inside: false };
	return {
		inside: true,
		day: daysIn + 1,
		year: latestRamadan.hijri_year,
	};
}

/**
 * Convenience: given a slug of a holiday and a target year, resolve.
 */
export function resolveHolidayBySlug(
	slug: string,
	hijri_year: number,
	starts: ConfirmedMonthStart[],
): ResolvedHoliday | null {
	const h = holidayBySlug(slug);
	if (!h) return null;
	return resolveHoliday(h, hijri_year, starts);
}
