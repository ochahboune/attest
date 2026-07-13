import { writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import astronomy from "astronomy-engine";

const { SearchMoonPhase, MakeTime } = astronomy;

/*
 * One-shot generator for the 20-year new-moon (conjunction) table
 * consumed by estimateMonthStart. Runs once at build time; the JSON
 * is committed to git; astronomy-engine never runs at runtime.
 *
 * Output: data/new-moons-2026-2046.json — RFC3339 UTC timestamps for
 * each new moon (astronomical conjunction, Moon-Sun ecliptic
 * longitude difference = 0°). Precision from astronomy-engine is
 * better than 1 minute; we round to the second.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_PATH = resolve(__dirname, "..", "data", "new-moons-2026-2046.json");

const START_UTC = new Date("2026-01-01T00:00:00Z");
const END_UTC = new Date("2046-12-31T00:00:00Z");
const SEARCH_WINDOW_DAYS = 40;

const conjunctions: string[] = [];
let cursor = MakeTime(START_UTC);

while (cursor.date < END_UTC) {
	const found = SearchMoonPhase(0, cursor, SEARCH_WINDOW_DAYS);
	if (!found) {
		console.error(
			`no conjunction found in window starting ${cursor.date.toISOString()}`,
		);
		break;
	}
	conjunctions.push(found.date.toISOString());
	// Advance ~1 day past the found conjunction to search for the next one.
	cursor = MakeTime(new Date(found.date.getTime() + 24 * 60 * 60 * 1000));
}

mkdirSync(dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, JSON.stringify(conjunctions, null, 2) + "\n", "utf8");
console.log(
	`wrote ${conjunctions.length} conjunctions from ${conjunctions[0]} to ${conjunctions[conjunctions.length - 1]} → ${OUT_PATH}`,
);
