import test from "node:test";
import assert from "node:assert/strict";
import { estimateMonthStart, applyVisibilityRule } from "./estimate.js";
import { monthNumberFromArabic } from "./months.js";

/*
 * Retro-validation: for every confirmed hijri_month_start we can
 * point at, the estimate from a preceding anchor must fall within
 * ±1 day of the actual gregorian_start.
 *
 * Session 2 shipped two rows:
 *   - Ramadan 1447 = 2026-02-18 (real Habous fixture)
 *   - Muharram 1448 = 2026-07-04 (demo — human commit)
 *
 * The demo row is not a physical announcement, so it is NOT a valid
 * retro-validation target. We test Ramadan 1447 only, using an
 * earlier confirmed month as the anchor.
 *
 * We do not (yet) have Muharram 1447 or Sha'ban 1447 confirmed data
 * in the repo. As a proxy, we anchor on the CONJUNCTION itself for
 * Ramadan 1447 to sanity-check the visibility rule end-to-end: the
 * conjunction on 2026-02-17T12:01Z is at local hour ~13 → rule says
 * next day → 2026-02-18. If that matches, the rule is right for at
 * least one real datum.
 */

test("visibility rule: Ramadan 1447 = 2026-02-18 from its conjunction", () => {
	// The conjunction preceding 2026-02-18 in the table is
	// 2026-02-17T12:01:47Z. Local Casablanca (GMT+1) hour is ~13:01,
	// which is < 18, so rule → day+1 → 2026-02-18.
	const conjunction = new Date("2026-02-17T12:01:47Z");
	const result = applyVisibilityRule(conjunction);
	assert.equal(result.gregorian_start, "2026-02-18");
	assert.ok(result.local_hour_of_conjunction < 18);
});

test("months.monthNumberFromArabic recognizes رمضان (diacritics tolerant)", () => {
	assert.equal(monthNumberFromArabic("رمضان"), 9);
	assert.equal(monthNumberFromArabic("رَمَضان"), 9);
	assert.equal(monthNumberFromArabic("مُحرَّم"), 1);
	assert.equal(monthNumberFromArabic("Muharram"), null);
});

test("estimateMonthStart returns the anchor verbatim when target === anchor", () => {
	const anchor = {
		hijri_month: 9,
		hijri_year: 1447,
		gregorian_start: "2026-02-18",
	};
	const est = estimateMonthStart(
		{ hijri_month: 9, hijri_year: 1447 },
		anchor,
		"confirmed_auto",
	);
	assert.equal(est.gregorian_start, "2026-02-18");
	assert.equal(est.certainty, "confirmed_auto");
	assert.equal(est.conjunction, null);
});

test("estimateMonthStart estimates Shawwal 1447 (~1 month after Ramadan)", () => {
	const anchor = {
		hijri_month: 9,
		hijri_year: 1447,
		gregorian_start: "2026-02-18",
	};
	const est = estimateMonthStart(
		{ hijri_month: 10, hijri_year: 1447 },
		anchor,
	);
	assert.equal(est.certainty, "estimated");
	// The conjunction after Ramadan 1447's conjunction is 2026-03-19T01:24Z.
	// Local Casablanca hour ~02:24 → rule → day+1 → 2026-03-20.
	assert.equal(est.gregorian_start, "2026-03-20");
});

test("estimateMonthStart estimates Ramadan 1448 (12 months after Ramadan 1447)", () => {
	const anchor = {
		hijri_month: 9,
		hijri_year: 1447,
		gregorian_start: "2026-02-18",
	};
	const est = estimateMonthStart(
		{ hijri_month: 9, hijri_year: 1448 },
		anchor,
	);
	assert.equal(est.certainty, "estimated");
	// Should be around early February 2027 (a hijri year is ~354 days).
	// Physical expectation: 2027-02-06 to 2027-02-08 range.
	const startYear = est.gregorian_start.slice(0, 4);
	assert.equal(startYear, "2027");
	const startMonth = est.gregorian_start.slice(5, 7);
	assert.equal(startMonth, "02");
});

test("estimateMonthStart refuses past targets (delta < 0)", () => {
	const anchor = {
		hijri_month: 1,
		hijri_year: 1448,
		gregorian_start: "2026-07-04",
	};
	assert.throws(() =>
		estimateMonthStart({ hijri_month: 12, hijri_year: 1447 }, anchor),
	);
});
