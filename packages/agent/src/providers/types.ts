/*
 * Provider-facing types. Everything above this layer speaks in
 * semantic tasks (extract | verify | generate); everything below
 * speaks in concrete provider + model IDs. The router
 * (packages/agent/src/llm.ts) is the only place that crosses this
 * boundary.
 *
 * The `Family` grouping is what A1 verrou 3 uses to enforce
 * decorrelation: no snapshot may pass through two providers of the
 * same family in its extract → verify chain.
 */

export type LlmTask = "extract" | "verify" | "generate";

export type Family = "google" | "meta" | "anthropic";

export type ProviderId =
	| "gemini-2.5-flash"
	| "gemini-2.5-pro"
	| "workers-ai-llama-3.3-70b"
	| "anthropic-haiku-4-5"
	| "anthropic-sonnet-4-6";

export const FAMILY_OF: Record<ProviderId, Family> = {
	"gemini-2.5-flash": "google",
	"gemini-2.5-pro": "google",
	"workers-ai-llama-3.3-70b": "meta",
	"anthropic-haiku-4-5": "anthropic",
	"anthropic-sonnet-4-6": "anthropic",
};

/**
 * Environment surface. Node CLI populates from process.env; the
 * Cloudflare Worker gets it via the `env` argument. Fields are optional
 * so a partially-configured dev environment (e.g., GEMINI_API_KEY only)
 * still works with fallback constraints doing their job.
 */
export interface LlmEnv {
	GEMINI_API_KEY?: string;
	GEMINI_PAID_API_KEY?: string;
	CLOUDFLARE_API_TOKEN?: string;
	CLOUDFLARE_ACCOUNT_ID?: string;
	ANTHROPIC_API_KEY?: string;
	LLM_EMERGENCY_PAID?: string;
	/**
	 * Cloudflare Workers AI binding. Absent under Node CLI, in which
	 * case the workers-ai provider falls back to the REST API using
	 * CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN.
	 */
	AI?: {
		run(model: string, input: unknown): Promise<unknown>;
	};
	/** Rate-limit / quota counter (Session 6 will wire real KV). */
	QUOTA?: QuotaCounter;
	/** Alarm sink for provider outages and quota warnings. */
	ALARMS?: AlarmSink;
	/** Test hook: providers listed here always throw a 503. */
	FORCE_OUTAGE?: Set<ProviderId>;
}

export interface QuotaCounter {
	incrementAndCheck(
		providerId: ProviderId,
		dailyLimit: number,
	): Promise<{ used: number; limit: number; percent: number }>;
}

export interface AlarmSink {
	emit(kind: AlarmKind, message: string, meta?: Record<string, unknown>): void;
}

export type AlarmKind =
	| "provider_outage"
	| "quota_80"
	| "healthcheck_fail"
	| "correlation_violation";

export interface JsonCallInput {
	system: string;
	user: string;
	temperature: number;
	maxTokens?: number;
}

export interface JsonCallOutput {
	json: unknown;
	model: string;
	inputTokens?: number;
	outputTokens?: number;
}

/**
 * A concrete provider. Throws on 429 / 5xx / timeout / invalid JSON —
 * the router owns retries & fallback, not the provider.
 */
export interface Provider {
	readonly id: ProviderId;
	readonly family: Family;
	call(input: JsonCallInput, env: LlmEnv): Promise<JsonCallOutput>;
}

export class ProviderError extends Error {
	constructor(
		message: string,
		public readonly kind: "http" | "timeout" | "invalid_json" | "config",
		public readonly status?: number,
	) {
		super(message);
		this.name = "ProviderError";
	}
}

export class ProviderOutageError extends Error {
	constructor(
		message: string,
		public readonly task: LlmTask,
		public readonly attempted: ProviderId[],
	) {
		super(message);
		this.name = "ProviderOutageError";
	}
}
