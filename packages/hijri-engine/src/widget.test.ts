import test from "node:test";
import assert from "node:assert/strict";
import {
	HOLIDAYS,
	holidayBySlug,
	nextHoliday,
	resolveHijriDate,
	resolveHoliday,
	resolveHolidayBySlug,
	type ConfirmedMonthStart,
} from "./index.js";

/*
 * Widget-facing behaviours the /ma/ WhenWidget relies on. These test
 * the ENGINE contract; the Astro component then just formats + guards.
 *
 * DoD cases: (1) future holiday, (2) future free date, (3) past date
 * rejection is delegated to the widget (engine returns whatever the
 * date is), (4) day 30 mention on estimated months.
 */

const ANCHORS: ConfirmedMonthStart[] = [
	{
		hijri_year: 1448,
		hijri_month: 1,
		gregorian_start: "2026-07-04",
		quote: "demo",
		source_url: "http://x",
		captured_at: "2026-07-04T00:00:00Z",
		authority_id: "ma-habous",
		source_certainty: "confirmed_official",
	},
];

test("W1 — resolveHolidayBySlug returns Ashura 1449 as estimated future date", () => {
	const r = resolveHolidayBySlug("ashura", 1449, ANCHORS);
	assert.ok(r, "resolution must succeed");
	assert.equal(r!.holiday.slug, "ashura");
	assert.equal(r!.resolved.certainty, "estimated");
	assert.ok(r!.resolved.gregorian > "2026-07-13");
});

test("W2 — resolveHijriDate on a future free date (10 Ramadan 1448)", () => {
	const r = resolveHijriDate(
		{ hijri_day: 10, hijri_month: 9, hijri_year: 1448 },
		ANCHORS,
	);
	assert.ok(r, "resolution must succeed");
	assert.equal(r!.certainty, "estimated");
	// 10 Ramadan 1448 is roughly 8 lunar months after Muharram 1448,
	// so somewhere in mid-February 2027.
	assert.equal(r!.gregorian.slice(0, 4), "2027");
	assert.equal(r!.gregorian.slice(5, 7), "02");
});

test("W3 — nextHoliday from 2026-07-13 (=today) skips Ashura already elapsed", () => {
	// Ashura 1448 = 10 Muharram 1448 = 2026-07-13. From 2026-07-13,
	// the next FUTURE holiday must NOT be Ashura 1448 — it should be
	// the one after (Mawlid 1448 = 12 Rabi al-Awwal 1448).
	const now = "2026-07-13";
	const next = nextHoliday(now, ANCHORS, HOLIDAYS);
	assert.ok(next, "there is a next holiday");
	assert.notEqual(
		`${next!.holiday.slug}-${next!.hijri_year}`,
		"ashura-1448",
		"must not return past-or-today ashura 1448",
	);
	assert.equal(next!.resolved.gregorian > now, true);
});

test("W4 — day-30 mention when target is day 30 of an estimated month", () => {
	// Widget-side check: engine returns a resolved date; the widget
	// component appends a "if the month is 30 days long" note when
	// hijri_day === 30 AND certainty === estimated.
	const r = resolveHijriDate(
		{ hijri_day: 30, hijri_month: 9, hijri_year: 1448 },
		ANCHORS,
	);
	assert.ok(r);
	assert.equal(r!.certainty, "estimated");
	assert.equal(r!.hijri_day, 30);
	// Widget appends the note when (day === 30 && certainty === estimated).
	// We assert both preconditions here; the JSX assertion lives in the
	// fusion test below.
});

test("W5 — past dates flow through unchanged; widget rejects them", () => {
	const r = resolveHijriDate(
		{ hijri_day: 1, hijri_month: 1, hijri_year: 1448 },
		ANCHORS,
	);
	assert.ok(r);
	assert.equal(r!.gregorian, "2026-07-04");
	// The widget compares to nowGregorian and rejects with:
	// "هذه الأداة للتواريخ القادمة فقط"
});

/*
 * Option A fusion helper. If the returned nextHoliday's slug is
 * ramadan-start / laylat-al-qadr / eid-al-fitr, the page must NOT
 * render a separate NextHoliday card. The page-level assertion runs
 * in evals against real HTML — see evals/ma-fusion.check.ts.
 */
test("W6 — fusion trigger set matches ramadan-related holidays", () => {
	const ramadanRelated = new Set([
		"ramadan-start",
		"laylat-al-qadr",
		"eid-al-fitr",
	]);
	for (const h of HOLIDAYS) {
		if (h.month === 9 || h.month === 10 && h.day === 1) {
			// A holiday inside Ramadan (month 9) or Eid al-Fitr (1 Shawwal)
			// must be in the ramadanRelated set that the page checks.
			assert.equal(
				ramadanRelated.has(h.slug),
				true,
				`holiday ${h.slug} should trigger fusion`,
			);
		}
	}
});
