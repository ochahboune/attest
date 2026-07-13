import { monthMetaFromNumber } from "./months.js";
import { holidayOn, holidaysInMonth, type Holiday } from "./holidays.js";
import type { Certainty } from "./estimate.js";

/*
 * "Today" derivation from a set of confirmed hijri_month_start events.
 *
 * Key property (per operator decision): as long as we have the current
 * month's confirmed start, today's Hijri date is 100% certain. The
 * A1-`confirmed_auto` and `confirmed_official` states apply; the
 * `estimated` state never enters here — this module handles today,
 * the estimator handles future.
 *
 * The three "certainty" states here are shorter than the full Certainty
 * spectrum because for today itself, there is no astronomical proxy
 * involved: either we have the month announcement, or we do not.
 */

export type TodayCertainty =
	| "certain"                 // day 1..28 — we know today AND tomorrow
	| "sighting_tonight"        // day 29 — tonight decides tomorrow
	| "awaiting_next_month";    // day 30+ and no next-month announcement yet

export interface ConfirmedMonthStart {
	hijri_year: number;
	hijri_month: number; // 1..12
	gregorian_start: string; // YYYY-MM-DD
	quote: string;
	source_url: string;
	captured_at: string;
	authority_id: string;
	/** How the row was committed. Feeds the source badge on hero. */
	source_certainty: Certainty;
}

export interface HijriToday {
	year: number;
	month: number;
	month_name_ar: string;
	day: number;
	certainty: TodayCertainty;
	tomorrow_note_ar: string | null;
	holiday_today: Holiday | null;
	holidays_this_month: Holiday[];
	next_holiday_in_month: { holiday: Holiday; days_until: number } | null;
	source: ConfirmedMonthStart;
}

function daysBetween(fromIso: string, toIso: string): number {
	const from = new Date(`${fromIso}T00:00:00Z`).getTime();
	const to = new Date(`${toIso}T00:00:00Z`).getTime();
	return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

function todayIsoUtc(now: Date = new Date()): string {
	return now.toISOString().slice(0, 10);
}

/**
 * Given confirmed starts for one authority, derive today's Hijri
 * date. Returns null when no confirmed row covers today.
 */
export function deriveHijriToday(
	starts: ConfirmedMonthStart[],
	nowGregorian: string = todayIsoUtc(),
): HijriToday | null {
	if (starts.length === 0) return null;

	const applicable = starts
		.filter((s) => s.gregorian_start <= nowGregorian)
		.sort((a, b) => (a.gregorian_start < b.gregorian_start ? 1 : -1));

	const latest = applicable[0];
	if (!latest) return null;

	const daysSince = daysBetween(latest.gregorian_start, nowGregorian);
	const day = daysSince + 1;
	if (day < 1) return null;

	const meta = monthMetaFromNumber(latest.hijri_month);
	if (!meta) return null;

	const nextMonthNumber = latest.hijri_month === 12 ? 1 : latest.hijri_month + 1;
	const nextMonthMeta = monthMetaFromNumber(nextMonthNumber);

	let certainty: TodayCertainty;
	let tomorrow_note_ar: string | null = null;
	if (day <= 28) {
		certainty = "certain";
	} else if (day === 29) {
		certainty = "sighting_tonight";
		tomorrow_note_ar = `تحرّي هلال ${nextMonthMeta?.name_ar ?? ""} الليلة`;
	} else {
		certainty = "awaiting_next_month";
		tomorrow_note_ar = `اليوم إمّا 30 ${meta.name_ar} أو 1 ${
			nextMonthMeta?.name_ar ?? ""
		} — بانتظار البلاغ الرسمي`;
	}

	const holidays_this_month = holidaysInMonth(latest.hijri_month);
	const holiday_today = holidayOn(day, latest.hijri_month);
	const upcoming = holidays_this_month
		.filter((h) => h.day > day)
		.sort((a, b) => a.day - b.day);
	const next = upcoming[0]
		? { holiday: upcoming[0], days_until: upcoming[0].day - day }
		: null;

	return {
		year: latest.hijri_year,
		month: latest.hijri_month,
		month_name_ar: meta.name_ar,
		day,
		certainty,
		tomorrow_note_ar,
		holiday_today,
		holidays_this_month,
		next_holiday_in_month: next,
		source: latest,
	};
}

/** e.g. "10 مُحرَّم 1448 هـ" */
export function formatHijri(
	today: Pick<HijriToday, "day" | "month_name_ar" | "year">,
): string {
	return `${today.day} ${today.month_name_ar} ${today.year} هـ`;
}

/** e.g. "الاثنين، 13 يوليو 2026" */
export function formatGregorianFull(iso: string): string {
	return new Intl.DateTimeFormat("ar", {
		weekday: "long",
		year: "numeric",
		month: "long",
		day: "numeric",
	}).format(new Date(`${iso}T00:00:00Z`));
}
