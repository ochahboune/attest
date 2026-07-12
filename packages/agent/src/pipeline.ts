import { readFileSync } from "node:fs";
import { loadRegistry, type Registry } from "@veille/prompts";
import { fetchPage } from "./fetch.js";
import { cleanHtml } from "./clean.js";
import { storeSnapshotLocal } from "./snapshot.js";
import { callJson } from "./anthropic.js";
import { parseExtraction, type ExtractionResult } from "./envelope.js";
import { verifyAdversarial, type VerifyOutput } from "./verify.js";
import { checkHijriMonthStart, type SanityVerdict } from "./sanity/hijri.js";
import { HIJRI_SOURCES } from "./sources/hijri.js";

interface OfflineOverrides {
	extraction_from_file?: string; // path to a JSON file with the pretended LLM output
	skip_verify?: boolean;         // treat verify as confirm without calling Opus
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
}

export interface RunOptions {
	source_id: string;
	// If provided, load HTML from this file instead of fetching. Session
	// 2 tests run entirely off fixtures.
	fixture_path?: string;
	registry?: Registry;
	// Session-2 test aid: bypass Anthropic calls when the API key is
	// not available. Do not use outside of tests / dev.
	offline?: OfflineOverrides;
}

export async function runHijri(opts: RunOptions): Promise<PipelineResult> {
	const src = HIJRI_SOURCES[opts.source_id];
	if (!src) {
		throw new Error(`unknown hijri source_id: ${opts.source_id}`);
	}
	const registry = opts.registry ?? loadRegistry();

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

	// 4. Extract
	let rawExtraction: unknown;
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
		rawExtraction = await callJson({
			system: rendered.system,
			user: rendered.user,
			model_hint: rendered.model_hint,
			temperature: rendered.temperature,
			max_tokens: 1024,
		});
	}
	const extraction = parseExtraction(rawExtraction, "hijri_month_start");

	// 5-7. Sanity + verify only run when the extraction found something
	if (extraction.found === false) {
		return {
			source_id: opts.source_id,
			source_url: src.source_url,
			captured_at: page.captured_at,
			snapshot: stored,
			extraction,
			sanity: null,
			verify: null,
			proposed_commit: null,
		};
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
		return {
			source_id: opts.source_id,
			source_url: src.source_url,
			captured_at: page.captured_at,
			snapshot: stored,
			extraction,
			sanity,
			verify: null,
			proposed_commit: null,
		};
	}

	const verify: VerifyOutput = opts.offline?.skip_verify
		? {
				quote_is_verbatim: true,
				quote_supports_extraction: true,
				date_or_amount_matches_quote: true,
				verdict: "confirm",
				reason: null,
			}
		: await verifyAdversarial({
				snapshot_text: cleaned,
				extraction_json: JSON.stringify(rawExtraction),
				registry,
			});

	if (verify.verdict === "reject") {
		return {
			source_id: opts.source_id,
			source_url: src.source_url,
			captured_at: page.captured_at,
			snapshot: stored,
			extraction,
			sanity,
			verify,
			proposed_commit: null,
		};
	}

	return {
		source_id: opts.source_id,
		source_url: src.source_url,
		captured_at: page.captured_at,
		snapshot: stored,
		extraction,
		sanity,
		verify,
		proposed_commit: {
			payload: extraction.payload,
			quote: extraction.envelope.quote,
			quote_lang: extraction.envelope.quote_lang,
			confidence: extraction.envelope.confidence,
		},
	};
}
