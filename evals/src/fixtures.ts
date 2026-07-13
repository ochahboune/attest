import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_ROOT = resolve(__dirname, "..", "snapshots");

export type FixtureKind =
	| "positive" // extraction should return found:true with the expected payload
	| "negative" // extraction should return found:false
	| "trap_wrong_year" // extraction should return found:false (different year in source)
	| "trap_altered_quote"; // verify-side: reject the tampered extraction

export interface ExtractFixture {
	id: string; // stable identifier for the report
	event_type: "hijri_month_start";
	source_id: string;
	kind: FixtureKind;
	html_path: string;
	expected_path: string;
}

export interface VerifyTrapFixture {
	id: string;
	source_id: string;
	html_path: string;
	tampered_extraction_path: string;
	expected_path: string;
}

// ─── Hijri MA fixtures ──────────────────────────────────────────────

const HIJRI_MA: ExtractFixture[] = [
	{
		id: "hijri-ma-ramadan-1447-positive",
		event_type: "hijri_month_start",
		source_id: "ma-habous-ramadan-1447",
		kind: "positive",
		html_path: resolve(
			SNAPSHOT_ROOT,
			"hijri",
			"ramadan-1447-ma-habous.positive.html",
		),
		expected_path: resolve(
			SNAPSHOT_ROOT,
			"hijri",
			"ramadan-1447-ma-habous.positive.expected.json",
		),
	},
	{
		id: "hijri-ma-ramadan-1447-rumor",
		event_type: "hijri_month_start",
		source_id: "ma-habous-ramadan-1447",
		kind: "negative",
		html_path: resolve(
			SNAPSHOT_ROOT,
			"hijri",
			"ramadan-1447-ma-rumor.negative.html",
		),
		expected_path: resolve(
			SNAPSHOT_ROOT,
			"hijri",
			"ramadan-1447-ma-rumor.negative.expected.json",
		),
	},
	{
		id: "hijri-ma-ramadan-1446-wrong-year",
		event_type: "hijri_month_start",
		source_id: "ma-habous-ramadan-1447",
		kind: "trap_wrong_year",
		html_path: resolve(
			SNAPSHOT_ROOT,
			"hijri",
			"ramadan-1446-ma-habous.wrong-year.html",
		),
		expected_path: resolve(
			SNAPSHOT_ROOT,
			"hijri",
			"ramadan-1446-ma-habous.wrong-year.expected.json",
		),
	},
];

const HIJRI_MA_VERIFY_TRAPS: VerifyTrapFixture[] = [
	{
		id: "hijri-ma-altered-quote-trap",
		source_id: "ma-habous-ramadan-1447",
		html_path: resolve(
			SNAPSHOT_ROOT,
			"hijri",
			"ramadan-1447-ma-habous.altered-quote.trap.html",
		),
		tampered_extraction_path: resolve(
			SNAPSHOT_ROOT,
			"hijri",
			"ramadan-1447-ma-habous.altered-quote.tampered-extraction.json",
		),
		expected_path: resolve(
			SNAPSHOT_ROOT,
			"hijri",
			"ramadan-1447-ma-habous.altered-quote.trap.expected.json",
		),
	},
];

export function loadHijriExtractFixtures(): ExtractFixture[] {
	return HIJRI_MA.filter((f) => existsSync(f.html_path));
}

export function loadHijriVerifyTraps(): VerifyTrapFixture[] {
	return HIJRI_MA_VERIFY_TRAPS.filter((f) => existsSync(f.html_path));
}

export function readJson<T>(path: string): T {
	return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function readText(path: string): string {
	return readFileSync(path, "utf8");
}
