#!/usr/bin/env node
import { runHijri } from "./pipeline.js";
import { envFromProcess } from "./llm.js";
import { ConsoleAlarmSink } from "./alarms.js";
import { InMemoryQuotaCounter } from "./quota.js";
import type { ProviderId } from "./providers/types.js";

/*
 * Session 2/3 CLI: one command.
 *
 *   veille extract --event=hijri_month_start --source=<source_id>
 *                  [--fixture=<path>]
 *                  [--offline-extraction=<path>] [--offline-verify]
 *                  [--force-outage=<provider_id>[,<provider_id>...]]
 *
 * On success, prints the pipeline result as JSON to stdout. Alarms
 * (provider_outage, correlation_violation, quota_80) go to stderr via
 * the ConsoleAlarmSink.
 */

function usage(): never {
	console.error(
		"usage: veille extract --event=<event_type> --source=<source_id>\n" +
			"                       [--fixture=<path>]\n" +
			"                       [--offline-extraction=<path>] [--offline-verify]\n" +
			"                       [--force-outage=<provider_id>[,...]]",
	);
	process.exit(2);
}

function parseArgs(argv: string[]): Map<string, string> {
	const map = new Map<string, string>();
	for (const arg of argv) {
		const eq = /^--([a-zA-Z_-]+)=(.*)$/.exec(arg);
		if (eq) {
			map.set(eq[1]!, eq[2]!);
			continue;
		}
		const flag = /^--([a-zA-Z_-]+)$/.exec(arg);
		if (flag) map.set(flag[1]!, "");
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
			`Session 2/3 wires event=hijri_month_start only. Got: ${event}`,
		);
		process.exit(2);
	}

	const offlineExtraction = args.get("offline-extraction");
	const offlineVerify = args.has("offline-verify");
	const pretendFamily = args.get("pretend-extract-family") as
		| "google"
		| "meta"
		| "anthropic"
		| undefined;
	const offline =
		offlineExtraction || offlineVerify || pretendFamily
			? {
					extraction_from_file: offlineExtraction,
					skip_verify: offlineVerify,
					pretend_extract_family: pretendFamily,
				}
			: undefined;

	const forceOutageArg = args.get("force-outage");
	const forceOutage = forceOutageArg
		? new Set(forceOutageArg.split(",").map((s) => s.trim() as ProviderId))
		: undefined;

	const alarms = new ConsoleAlarmSink();
	const quota = new InMemoryQuotaCounter(undefined, alarms);
	const env = envFromProcess({
		ALARMS: alarms,
		QUOTA: quota,
		...(forceOutage ? { FORCE_OUTAGE: forceOutage } : {}),
	});

	const result = await runHijri({
		source_id,
		fixture_path: args.get("fixture"),
		offline,
		env,
	});
	console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
	console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
	process.exit(1);
});
