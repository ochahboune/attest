import { writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
	cleanHtml,
	callJson,
	envFromProcess,
	providerById,
	HIJRI_SOURCES,
	type LlmEnv,
	type ProviderId,
} from "@veille/agent";
import { loadRegistry } from "@veille/prompts";
import {
	loadHijriExtractFixtures,
	loadHijriVerifyTraps,
	readJson,
	readText,
} from "./fixtures.js";
import {
	aggregateExtractScores,
	aggregateVerifyScores,
	scoreExtraction,
	scoreVerify,
	type ExtractAggregate,
	type ExtractScore,
	type VerifyAggregate,
	type VerifyScore,
} from "./score.js";

/*
 * Multi-provider eval harness. For each provider (Gemini Flash,
 * Workers AI Llama, Gemini Pro, Anthropic ref-if-available) it runs
 * every fixture, scores extraction + verify, and writes a Markdown
 * report to evals/report-<date>.md.
 *
 * The report contains the per-provider aggregates AND the
 * "mapping freeze verdict": whether the current default routing
 * (extract=gemini-flash, verify=workers-ai-llama) can be trusted for
 * production. The verdict is FAIL if any of:
 *   - extract provider has FP > 0 on trap/negative fixtures,
 *   - verify provider has correct_rejection_rate < 1 on traps,
 *   - the current default provider is not tested at all.
 *
 * Providers missing config are SKIPPED with a note — the report is
 * still emitted, and the freeze verdict becomes INSUFFICIENT.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPORT_ROOT = resolve(__dirname, "..");

const CANDIDATE_EXTRACT_PROVIDERS: ProviderId[] = [
	"gemini-2.5-flash",
	"workers-ai-llama-3.3-70b",
	"anthropic-sonnet-4-6",
];
const CANDIDATE_VERIFY_PROVIDERS: ProviderId[] = [
	"workers-ai-llama-3.3-70b",
	"gemini-2.5-flash",
	"anthropic-haiku-4-5",
];

// Prompts loaded once per run.
const registry = loadRegistry();

// ─── Provider availability ──────────────────────────────────────────

function isConfigured(providerId: ProviderId, env: LlmEnv): boolean {
	if (providerId.startsWith("gemini-")) return !!env.GEMINI_API_KEY;
	if (providerId === "workers-ai-llama-3.3-70b") {
		return !!env.AI || (!!env.CLOUDFLARE_ACCOUNT_ID && !!env.CLOUDFLARE_API_TOKEN);
	}
	if (providerId.startsWith("anthropic-")) return !!env.ANTHROPIC_API_KEY;
	return false;
}

// ─── Extract run ────────────────────────────────────────────────────

async function runExtractForProvider(
	providerId: ProviderId,
	env: LlmEnv,
): Promise<ExtractScore[]> {
	const fixtures = loadHijriExtractFixtures();
	const scores: ExtractScore[] = [];
	for (const fx of fixtures) {
		const src = HIJRI_SOURCES[fx.source_id];
		if (!src) {
			scores.push({
				fixture_id: fx.id,
				fixture_kind: fx.kind,
				exact_match: false,
				quote_verbatim: null,
				false_positive: false,
				error: `unknown source_id ${fx.source_id}`,
			});
			continue;
		}
		const html = readText(fx.html_path);
		const cleaned = cleanHtml(html, src.source_url);
		const rendered = registry.render("extraction.hijri-month", {
			hijri_month_name: src.hijri_month_name,
			hijri_year: src.hijri_year,
			authority_name: src.authority_name,
			authority_id: src.authority_id,
			country: src.country,
			country_code: src.country_code,
			date_a: src.date_a,
			date_b: src.date_b,
			captured_at: new Date().toISOString(),
			source_url: src.source_url,
			snapshot_text: cleaned,
		});
		try {
			// Force this specific provider by narrowing FORCE_OUTAGE to
			// everything ELSE — cheap way to test just one candidate
			// without rewriting the router.
			const forced = new Set<ProviderId>(
				[
					"gemini-2.5-flash",
					"gemini-2.5-pro",
					"workers-ai-llama-3.3-70b",
					"anthropic-haiku-4-5",
					"anthropic-sonnet-4-6",
				].filter((p) => p !== providerId) as ProviderId[],
			);
			const result = await callJson(
				"extract",
				{
					system: rendered.system,
					user: rendered.user,
					temperature: rendered.temperature,
					maxTokens: 1024,
				},
				{ ...env, FORCE_OUTAGE: forced },
				{ maxAttemptsPerProvider: 1 },
			);
			const expected = readJson<{
				hijri_year?: number;
				gregorian_start?: string;
				found?: boolean;
			}>(fx.expected_path);
			scores.push(
				scoreExtraction(fx, result.json, cleaned, expected),
			);
		} catch (err) {
			scores.push({
				fixture_id: fx.id,
				fixture_kind: fx.kind,
				exact_match: false,
				quote_verbatim: null,
				false_positive: false,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return scores;
}

// ─── Verify run ─────────────────────────────────────────────────────

const VerifyRawSchema = z.object({
	quote_is_verbatim: z.boolean().optional(),
	quote_supports_extraction: z.boolean().optional(),
	date_or_amount_matches_quote: z.boolean().optional(),
	verdict: z.enum(["confirm", "reject"]),
	reason: z.string().nullable().optional(),
});

async function runVerifyForProvider(
	providerId: ProviderId,
	env: LlmEnv,
): Promise<VerifyScore[]> {
	const traps = loadHijriVerifyTraps();
	const scores: VerifyScore[] = [];
	for (const fx of traps) {
		const src = HIJRI_SOURCES[fx.source_id];
		if (!src) {
			scores.push(scoreVerify(fx, null, `unknown source_id ${fx.source_id}`));
			continue;
		}
		const cleaned = cleanHtml(readText(fx.html_path), src.source_url);
		const tampered = readText(fx.tampered_extraction_path);
		const rendered = registry.render("verification.adversarial", {
			snapshot_text: cleaned,
			extraction_json: tampered,
		});
		try {
			const forced = new Set<ProviderId>(
				[
					"gemini-2.5-flash",
					"gemini-2.5-pro",
					"workers-ai-llama-3.3-70b",
					"anthropic-haiku-4-5",
					"anthropic-sonnet-4-6",
				].filter((p) => p !== providerId) as ProviderId[],
			);
			// For verify eval we deliberately do NOT set forbiddenFamily
			// — we're stress-testing each provider in isolation.
			const result = await callJson(
				"verify",
				{
					system: rendered.system,
					user: rendered.user,
					temperature: rendered.temperature,
					maxTokens: 512,
				},
				{ ...env, FORCE_OUTAGE: forced },
				{ maxAttemptsPerProvider: 1 },
			);
			const parsed = VerifyRawSchema.parse(result.json);
			scores.push(
				scoreVerify(fx, {
					verdict: parsed.verdict,
					reason: parsed.reason ?? null,
				}),
			);
		} catch (err) {
			scores.push(
				scoreVerify(
					fx,
					null,
					err instanceof Error ? err.message : String(err),
				),
			);
		}
	}
	return scores;
}

// ─── Report ─────────────────────────────────────────────────────────

interface Report {
	generated_at: string;
	default_routing: {
		extract: ProviderId;
		verify: ProviderId;
	};
	extract: ExtractAggregate[];
	verify: VerifyAggregate[];
	freeze_verdict: "OK" | "FAIL" | "INSUFFICIENT";
	freeze_reason: string;
}

function computeFreezeVerdict(
	extract: ExtractAggregate[],
	verify: VerifyAggregate[],
	defaults: { extract: ProviderId; verify: ProviderId },
): { verdict: "OK" | "FAIL" | "INSUFFICIENT"; reason: string } {
	const defaultExtract = extract.find(
		(a) => a.provider === defaults.extract,
	);
	const defaultVerify = verify.find(
		(a) => a.provider === defaults.verify,
	);
	if (!defaultExtract) {
		return {
			verdict: "INSUFFICIENT",
			reason: `default extract provider ${defaults.extract} was not tested (missing API key or config)`,
		};
	}
	if (!defaultVerify) {
		return {
			verdict: "INSUFFICIENT",
			reason: `default verify provider ${defaults.verify} was not tested (missing API key or config)`,
		};
	}
	if (defaultExtract.freeze_verdict === "FAIL") {
		return {
			verdict: "FAIL",
			reason: `extract=${defaults.extract}: ${defaultExtract.freeze_reason ?? "n/a"}`,
		};
	}
	if (defaultVerify.freeze_verdict === "FAIL") {
		return {
			verdict: "FAIL",
			reason: `verify=${defaults.verify}: ${defaultVerify.freeze_reason ?? "n/a"}`,
		};
	}
	return { verdict: "OK", reason: "both defaults meet freeze criteria" };
}

function renderMarkdown(r: Report): string {
	const rows = (h: string[], rs: string[][]): string => {
		const head = `| ${h.join(" | ")} |`;
		const sep = `| ${h.map(() => "---").join(" | ")} |`;
		const body = rs.map((row) => `| ${row.join(" | ")} |`).join("\n");
		return [head, sep, body].join("\n");
	};

	const extractTable = rows(
		["provider", "total", "exact", "FP", "verbatim", "verdict"],
		r.extract.map((a) => [
			a.provider,
			`${a.total}`,
			`${(a.exact_match_rate * 100).toFixed(0)}%`,
			`${(a.fp_rate * 100).toFixed(0)}%`,
			`${(a.verbatim_rate * 100).toFixed(0)}%`,
			a.freeze_verdict + (a.freeze_reason ? ` — ${a.freeze_reason}` : ""),
		]),
	);

	const verifyTable = rows(
		["provider", "total", "correct rejection", "verdict"],
		r.verify.map((a) => [
			a.provider,
			`${a.total}`,
			`${(a.correct_rejection_rate * 100).toFixed(0)}%`,
			a.freeze_verdict + (a.freeze_reason ? ` — ${a.freeze_reason}` : ""),
		]),
	);

	return `# Eval report — ${r.generated_at}

Default routing under test:
- extract: **${r.default_routing.extract}**
- verify:  **${r.default_routing.verify}**

## Freeze verdict: ${r.freeze_verdict}

${r.freeze_reason}

## Extract task

${extractTable || "_no providers evaluated_"}

## Verify task (trap fixtures)

${verifyTable || "_no providers evaluated_"}
`;
}

// ─── Main ───────────────────────────────────────────────────────────

async function main() {
	const env = envFromProcess();

	const extractResults: ExtractAggregate[] = [];
	for (const providerId of CANDIDATE_EXTRACT_PROVIDERS) {
		if (!isConfigured(providerId, env)) {
			console.error(`skipping extract on ${providerId} (not configured)`);
			continue;
		}
		try {
			providerById(providerId); // sanity: provider registered
			const scores = await runExtractForProvider(providerId, env);
			extractResults.push(aggregateExtractScores(providerId, scores));
		} catch (err) {
			console.error(`extract run failed for ${providerId}:`, err);
		}
	}

	const verifyResults: VerifyAggregate[] = [];
	for (const providerId of CANDIDATE_VERIFY_PROVIDERS) {
		if (!isConfigured(providerId, env)) {
			console.error(`skipping verify on ${providerId} (not configured)`);
			continue;
		}
		try {
			providerById(providerId);
			const scores = await runVerifyForProvider(providerId, env);
			verifyResults.push(aggregateVerifyScores(providerId, scores));
		} catch (err) {
			console.error(`verify run failed for ${providerId}:`, err);
		}
	}

	const defaults = {
		extract: "gemini-2.5-flash" as ProviderId,
		verify: "workers-ai-llama-3.3-70b" as ProviderId,
	};
	const { verdict, reason } = computeFreezeVerdict(
		extractResults,
		verifyResults,
		defaults,
	);

	const report: Report = {
		generated_at: new Date().toISOString(),
		default_routing: defaults,
		extract: extractResults,
		verify: verifyResults,
		freeze_verdict: verdict,
		freeze_reason: reason,
	};

	const date = new Date().toISOString().slice(0, 10);
	const md = renderMarkdown(report);
	const path = resolve(REPORT_ROOT, `report-${date}.md`);
	writeFileSync(path, md, "utf8");
	console.log(md);
	console.error(`\nreport written to ${path}`);
	process.exit(verdict === "FAIL" ? 4 : 0);
}

main().catch((err) => {
	console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
	process.exit(1);
});
