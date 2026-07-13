import { readFileSync } from "node:fs";
import { loadRegistry, type Registry } from "@veille/prompts";
import { fetchPage } from "./fetch.js";
import { cleanHtml } from "./clean.js";
import { storeSnapshotLocal } from "./snapshot.js";
import { callJson, envFromProcess, type LlmResult } from "./llm.js";
import { parseExtraction, type ExtractionResult } from "./envelope.js";
import { verifyAdversarial, type VerifyOutput } from "./verify.js";
import { checkHijriMonthStart, type SanityVerdict } from "./sanity/hijri.js";
import { HIJRI_SOURCES } from "./sources/hijri.js";
import {
	ProviderOutageError,
	type LlmEnv,
	type ProviderId,
} from "./providers/types.js";

interface OfflineOverrides {
	extraction_from_file?: string; // canned LLM output on disk
	skip_verify?: boolean; // treat verify as confirm without calling LLM
	/**
	 * When `extraction_from_file` is set (no live LLM call), the
	 * pipeline has no real family to forbid on the verify step.
	 * Providing this asserts "pretend extraction ran on this family"
	 * so the router enforces verrou 3 as if it had. Used only for
	 * testing the correlation guard end-to-end.
	 */
	pretend_extract_family?: import("./providers/types.js").Family;
}

export interface LlmProvenance {
	provider: ProviderId;
	model: string;
	fallback_used: boolean;
	latency_ms: number;
}

export interface PipelineResult {
	source_id: string;
	source_url: string;
	captured_at: string;
	snapshot: { raw_path: string; text_path: string; storage_key: string };
	extraction: ExtractionResult;
	sanity: SanityVerdict | null;
	verify: VerifyOutput | null;
	proposed_commit: {
		payload: unknown;
		quote: string;
		quote_lang: string;
		confidence: string;
	} | null;
	/** A2 provider tracking, threaded into the snapshots row on commit. */
	llm: {
		extract: LlmProvenance | null;
		verify: LlmProvenance | null;
	};
	/**
	 * If the LLM router refused all providers, we still return a
	 * result — the CLI + insert-from-pipeline can persist a snapshot
	 * row with commit_status='provider_outage'.
	 */
	outage: {
		task: "extract" | "verify";
		attempted: ProviderId[];
		message: string;
	} | null;
}

export interface RunOptions {
	source_id: string;
	fixture_path?: string;
	registry?: Registry;
	offline?: OfflineOverrides;
	env?: LlmEnv;
}

export async function runHijri(opts: RunOptions): Promise<PipelineResult> {
	const src = HIJRI_SOURCES[opts.source_id];
	if (!src) {
		throw new Error(`unknown hijri source_id: ${opts.source_id}`);
	}
	const registry = opts.registry ?? loadRegistry();
	const env = opts.env ?? envFromProcess();

	// 1-3. Fetch (or read fixture) + clean + snapshot
	const page = opts.fixture_path
		? {
				url: src.source_url,
				status: 200,
				html: readFileSync(opts.fixture_path, "utf8"),
				captured_at: new Date().toISOString(),
			}
		: await fetchPage(src.source_url);

	const cleaned = cleanHtml(page.html, src.source_url);
	const stored = storeSnapshotLocal(
		src.authority_id,
		page.html,
		cleaned,
		page.captured_at,
	);

	const base = {
		source_id: opts.source_id,
		source_url: src.source_url,
		captured_at: page.captured_at,
		snapshot: stored,
	};

	// 4. Extract (offline or via router)
	let rawExtraction: unknown;
	let extractLlm: LlmResult | null = null;
	if (opts.offline?.extraction_from_file) {
		rawExtraction = JSON.parse(
			readFileSync(opts.offline.extraction_from_file, "utf8"),
		);
	} else {
		const rendered = registry.render("extraction.hijri-month", {
			hijri_month_name: src.hijri_month_name,
			hijri_year: src.hijri_year,
			authority_name: src.authority_name,
			authority_id: src.authority_id,
			country: src.country,
			country_code: src.country_code,
			date_a: src.date_a,
			date_b: src.date_b,
			captured_at: page.captured_at,
			source_url: src.source_url,
			snapshot_text: cleaned,
		});
		try {
			extractLlm = await callJson(
				rendered.task,
				{
					system: rendered.system,
					user: rendered.user,
					temperature: rendered.temperature,
					maxTokens: 1024,
				},
				env,
			);
			rawExtraction = extractLlm.json;
		} catch (err) {
			return outageResult(base, "extract", err);
		}
	}

	const extraction = parseExtraction(rawExtraction, "hijri_month_start");

	// 5-7. Sanity + verify only run when extraction found something.
	if (extraction.found === false) {
		return finalize(base, {
			extraction,
			sanity: null,
			verify: null,
			extractLlm,
			verifyLlm: null,
			proposed_commit: null,
		});
	}

	const sanity = checkHijriMonthStart(
		extraction.payload as {
			hijri_month: string;
			hijri_year: number;
			gregorian_start: string;
		},
		{
			date_a: src.date_a,
			date_b: src.date_b,
			hijri_year: src.hijri_year,
			hijri_month_name: src.hijri_month_name,
		},
	);

	if (!sanity.pass) {
		return finalize(base, {
			extraction,
			sanity,
			verify: null,
			extractLlm,
			verifyLlm: null,
			proposed_commit: null,
		});
	}

	// Verify (offline shortcut, or LLM router)
	let verify: VerifyOutput;
	let verifyLlm: LlmResult | null = null;
	if (opts.offline?.skip_verify) {
		verify = {
			quote_is_verbatim: true,
			quote_supports_extraction: true,
			date_or_amount_matches_quote: true,
			verdict: "confirm",
			reason: null,
		};
	} else {
		const forbidFamily =
			extractLlm?.family ?? opts.offline?.pretend_extract_family;
		if (!forbidFamily) {
			throw new Error(
				"offline extraction + live verify requires --pretend-extract-family (google | meta | anthropic) so verrou 3 can be enforced. Or pass --offline-verify.",
			);
		}
		try {
			const result = await verifyAdversarial({
				snapshot_text: cleaned,
				extraction_json: JSON.stringify(rawExtraction),
				registry,
				env,
				extract_family: forbidFamily,
			});
			verify = result.verdict;
			verifyLlm = result.llm;
		} catch (err) {
			return outageResult(base, "verify", err, {
				extraction,
				sanity,
				extractLlm: extractLlm ?? undefined,
			});
		}
	}

	if (verify.verdict === "reject") {
		return finalize(base, {
			extraction,
			sanity,
			verify,
			extractLlm,
			verifyLlm,
			proposed_commit: null,
		});
	}

	return finalize(base, {
		extraction,
		sanity,
		verify,
		extractLlm,
		verifyLlm,
		proposed_commit: {
			payload: extraction.payload,
			quote: extraction.envelope.quote,
			quote_lang: extraction.envelope.quote_lang,
			confidence: extraction.envelope.confidence,
		},
	});
}

// ─── Result builders ────────────────────────────────────────────────

interface Base {
	source_id: string;
	source_url: string;
	captured_at: string;
	snapshot: { raw_path: string; text_path: string; storage_key: string };
}

interface FinalizeInput {
	extraction: ExtractionResult;
	sanity: SanityVerdict | null;
	verify: VerifyOutput | null;
	extractLlm: LlmResult | null;
	verifyLlm: LlmResult | null;
	proposed_commit: PipelineResult["proposed_commit"];
}

function finalize(base: Base, r: FinalizeInput): PipelineResult {
	return {
		...base,
		extraction: r.extraction,
		sanity: r.sanity,
		verify: r.verify,
		proposed_commit: r.proposed_commit,
		llm: {
			extract: r.extractLlm ? toProvenance(r.extractLlm) : null,
			verify: r.verifyLlm ? toProvenance(r.verifyLlm) : null,
		},
		outage: null,
	};
}

function outageResult(
	base: Base,
	task: "extract" | "verify",
	err: unknown,
	partial: {
		extraction?: ExtractionResult;
		sanity?: SanityVerdict | null;
		extractLlm?: LlmResult;
	} = {},
): PipelineResult {
	const attempted =
		err instanceof ProviderOutageError ? err.attempted : [];
	const message =
		err instanceof Error ? err.message : "unknown provider failure";
	const extractLlm = partial.extractLlm ?? null;
	return {
		...base,
		extraction:
			partial.extraction ??
			({ found: false, note: `provider_outage:${task}` } as ExtractionResult),
		sanity: partial.sanity ?? null,
		verify: null,
		proposed_commit: null,
		llm: {
			extract: extractLlm ? toProvenance(extractLlm) : null,
			verify: null,
		},
		outage: {
			task,
			attempted,
			message,
		},
	};
}

function toProvenance(l: LlmResult): LlmProvenance {
	return {
		provider: l.provider,
		model: l.model,
		fallback_used: l.fallbackUsed,
		latency_ms: l.latencyMs,
	};
}
