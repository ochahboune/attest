import {
	FAMILY_OF,
	ProviderError,
	ProviderOutageError,
	type Family,
	type JsonCallInput,
	type LlmEnv,
	type LlmTask,
	type Provider,
	type ProviderId,
} from "./providers/types.js";
import {
	geminiFlash,
	geminiPro,
	workersAiLlama,
	anthropicHaiku,
	anthropicSonnet,
} from "./providers/index.js";

/*
 * Semantic → concrete provider router. Enforces:
 *   1. The A1 verrou-3 family disjointness between extract and verify
 *      of a single snapshot.
 *   2. Retry with exponential backoff (1s → 4s → 4s max).
 *   3. Fallback to the second provider on the routing list on
 *      persistent failure.
 *   4. Refusal to call anything if no valid provider satisfies the
 *      family constraint (throws ProviderOutageError; the pipeline
 *      surfaces this as commit_status='provider_outage' + alarm).
 */

// ─── Routing table ──────────────────────────────────────────────────
//
// Each task lists providers in preference order (primary, then
// fallback). The router walks this list and applies the family
// constraint on top.

const ROUTING: Record<LlmTask, Provider[]> = {
	extract: [geminiFlash, workersAiLlama],
	verify: [workersAiLlama, geminiFlash],
	generate: [geminiPro, geminiFlash],
};

// Available for emergency escalation (Anthropic-only path); referenced
// only when LLM_EMERGENCY_PAID is true AND the default table cannot
// produce a valid choice under the family constraint. Session 3 will
// wire the actual promotion logic; here we just make sure the objects
// are importable so the eval harness can score them.
export const EMERGENCY_PROVIDERS: Provider[] = [
	anthropicHaiku,
	anthropicSonnet,
];

// ─── Public API ─────────────────────────────────────────────────────

export interface CallOptions {
	/** For verify calls: the family already used for extract. Refused. */
	forbiddenFamily?: Family;
	/** Testing hook: cap the effective retry count. */
	maxAttemptsPerProvider?: number;
}

export interface LlmResult {
	json: unknown;
	provider: ProviderId;
	family: Family;
	model: string;
	latencyMs: number;
	fallbackUsed: boolean;
	inputTokens?: number;
	outputTokens?: number;
}

export async function callJson(
	task: LlmTask,
	input: JsonCallInput,
	env: LlmEnv,
	opts: CallOptions = {},
): Promise<LlmResult> {
	const attempted: ProviderId[] = [];
	const chain = selectChain(task, opts.forbiddenFamily);
	if (chain.length === 0) {
		const alarm = env.ALARMS;
		alarm?.emit(
			"correlation_violation",
			`No provider available for task=${task} under forbiddenFamily=${opts.forbiddenFamily}`,
			{ task, forbiddenFamily: opts.forbiddenFamily },
		);
		throw new ProviderOutageError(
			`no provider available for task=${task} respecting family constraint (forbidden=${opts.forbiddenFamily})`,
			task,
			[],
		);
	}

	let lastError: Error | null = null;
	for (let idx = 0; idx < chain.length; idx++) {
		const provider = chain[idx]!;
		attempted.push(provider.id);
		try {
			const result = await callWithRetry(provider, input, env, opts);
			return {
				...result,
				provider: provider.id,
				family: provider.family,
				fallbackUsed: idx > 0,
			};
		} catch (err) {
			lastError = err as Error;
			// Loop to next provider in the chain.
		}
	}

	env.ALARMS?.emit(
		"provider_outage",
		`task=${task} exhausted: ${attempted.join(", ")}. last error: ${lastError?.message ?? "unknown"}`,
		{
			task,
			attempted,
			forbiddenFamily: opts.forbiddenFamily,
			lastError: lastError?.message,
		},
	);
	throw new ProviderOutageError(
		`all providers exhausted for task=${task}: ${attempted.join(", ")}`,
		task,
		attempted,
	);
}

// ─── Internals ──────────────────────────────────────────────────────

function selectChain(
	task: LlmTask,
	forbiddenFamily: Family | undefined,
): Provider[] {
	const base = ROUTING[task];
	if (!forbiddenFamily) return [...base];
	return base.filter((p) => p.family !== forbiddenFamily);
}

const BACKOFFS_MS = [1000, 4000]; // 3 attempts total: 0 wait, 1s, 4s

async function callWithRetry(
	provider: Provider,
	input: JsonCallInput,
	env: LlmEnv,
	opts: CallOptions,
): Promise<{
	json: unknown;
	model: string;
	latencyMs: number;
	inputTokens?: number;
	outputTokens?: number;
}> {
	const totalAttempts = Math.min(
		BACKOFFS_MS.length + 1,
		opts.maxAttemptsPerProvider ?? BACKOFFS_MS.length + 1,
	);
	let lastError: Error | null = null;
	for (let attempt = 0; attempt < totalAttempts; attempt++) {
		if (attempt > 0) {
			const wait = BACKOFFS_MS[attempt - 1] ?? BACKOFFS_MS[BACKOFFS_MS.length - 1]!;
			await sleep(wait);
		}
		const start = Date.now();
		try {
			const out = await provider.call(input, env);
			return {
				json: out.json,
				model: out.model,
				latencyMs: Date.now() - start,
				inputTokens: out.inputTokens,
				outputTokens: out.outputTokens,
			};
		} catch (err) {
			lastError = err as Error;
			if (!isRetryable(err)) break;
		}
	}
	throw lastError ?? new ProviderError("unknown failure", "http");
}

function isRetryable(err: unknown): boolean {
	if (!(err instanceof ProviderError)) return false;
	if (err.kind === "config") return false;
	if (err.kind === "timeout") return true;
	if (err.kind === "invalid_json") return true; // one re-ask allowed
	if (err.kind === "http") {
		const s = err.status ?? 0;
		if (s === 429) return true;
		if (s >= 500) return true;
		return false; // 4xx non-429: don't retry
	}
	return false;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── Env helpers ────────────────────────────────────────────────────

/** Build an LlmEnv from Node process.env — used by the CLI. */
export function envFromProcess(overrides: Partial<LlmEnv> = {}): LlmEnv {
	return {
		GEMINI_API_KEY: process.env["GEMINI_API_KEY"],
		GEMINI_PAID_API_KEY: process.env["GEMINI_PAID_API_KEY"],
		CLOUDFLARE_ACCOUNT_ID: process.env["CLOUDFLARE_ACCOUNT_ID"],
		CLOUDFLARE_API_TOKEN: process.env["CLOUDFLARE_API_TOKEN"],
		ANTHROPIC_API_KEY: process.env["ANTHROPIC_API_KEY"],
		LLM_EMERGENCY_PAID: process.env["LLM_EMERGENCY_PAID"],
		...overrides,
	};
}

/** For eval harness or direct provider testing. */
export function providerById(id: ProviderId): Provider {
	const all: Provider[] = [
		geminiFlash,
		geminiPro,
		workersAiLlama,
		anthropicHaiku,
		anthropicSonnet,
	];
	const p = all.find((x) => x.id === id);
	if (!p) throw new Error(`unknown provider id: ${id}`);
	return p;
}
