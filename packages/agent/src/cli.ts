#!/usr/bin/env node
import { runHijri } from "./pipeline.js";

/*
 * Session 2 CLI: minimal, one command.
 *
 *   veille extract --event=hijri_month_start --source=<source_id> [--fixture=<path>]
 *
 * On success, prints the full pipeline result as JSON to stdout. This
 * is what the human reviews at the end of session 2 before wiring the
 * Commit Worker in session 3.
 */

function usage(): never {
	console.error(
		"usage: veille extract --event=<event_type> --source=<source_id> \\\n" +
			"                       [--fixture=<path>] \\\n" +
			"                       [--offline-extraction=<path>] [--offline-verify]",
	);
	process.exit(2);
}

function parseArgs(argv: string[]): Map<string, string> {
	const map = new Map<string, string>();
	for (const arg of argv) {
		const eqMatch = /^--([a-zA-Z_-]+)=(.*)$/.exec(arg);
		if (eqMatch) {
			map.set(eqMatch[1]!, eqMatch[2]!);
			continue;
		}
		const flagMatch = /^--([a-zA-Z_-]+)$/.exec(arg);
		if (flagMatch) map.set(flagMatch[1]!, "");
	}
	return map;
}

async function main() {
	const [, , command, ...rest] = process.argv;
	if (command !== "extract") usage();
	const args = parseArgs(rest);
	const event = args.get("event");
	const source_id = args.get("source");
	if (!event || !source_id) usage();

	if (event !== "hijri_month_start") {
		console.error(
			`Session 2 only wires event=hijri_month_start. Got: ${event}`,
		);
		process.exit(2);
	}

	const offlineExtraction = args.get("offline-extraction");
	const offlineVerify = args.has("offline-verify");
	const offline =
		offlineExtraction || offlineVerify
			? {
					extraction_from_file: offlineExtraction,
					skip_verify: offlineVerify,
				}
			: undefined;
	const result = await runHijri({
		source_id,
		fixture_path: args.get("fixture"),
		offline,
	});
	console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
	console.error(err instanceof Error ? err.stack ?? err.message : String(err));
	process.exit(1);
});
