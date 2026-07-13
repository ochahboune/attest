import {
	FAMILY_OF,
	ProviderError,
	type JsonCallInput,
	type JsonCallOutput,
	type LlmEnv,
	type Provider,
	type ProviderId,
} from "./types.js";

/*
 * Cloudflare Workers AI provider — used for VERIFICATION (adversarial
 * decorrelation from Gemini extraction). Two modes:
 *
 *   1. env.AI binding (inside a deployed Worker) — free 10k neurons/day
 *      quota, zero network hop, no auth. Preferred.
 *   2. REST via api.cloudflare.com — needed by the Node CLI / eval
 *      harness where the AI binding isn't available. Requires
 *      CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN.
 *
 * Model: `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (family: meta).
 */

const CF_MODEL_SLUG = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const TIMEOUT_MS = 20_000;

interface CfAiRestPayload {
	result?: {
		response?: string;
	};
	success?: boolean;
	errors?: Array<{ message?: string }>;
}

interface CfAiBindingPayload {
	response?: string;
}

async function callViaBinding(
	binding: NonNullable<LlmEnv["AI"]>,
	input: JsonCallInput,
): Promise<string> {
	const raw = (await binding.run(CF_MODEL_SLUG, {
		messages: [
			{ role: "system", content: input.system },
			{ role: "user", content: input.user },
		],
		temperature: input.temperature,
		max_tokens: input.maxTokens ?? 1024,
	})) as CfAiBindingPayload;
	if (!raw.response) {
		throw new ProviderError(
			"workers-ai binding returned no response",
			"invalid_json",
		);
	}
	return raw.response;
}

async function callViaRest(
	input: JsonCallInput,
	env: LlmEnv,
): Promise<string> {
	if (!env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_API_TOKEN) {
		throw new ProviderError(
			"workers-ai: neither env.AI binding nor CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN available",
			"config",
		);
	}
	const url = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${CF_MODEL_SLUG}`;
	const ac = new AbortController();
	const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
	let res: Response;
	try {
		res = await fetch(url, {
			method: "POST",
			signal: ac.signal,
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
			},
			body: JSON.stringify({
				messages: [
					{ role: "system", content: input.system },
					{ role: "user", content: input.user },
				],
				temperature: input.temperature,
				max_tokens: input.maxTokens ?? 1024,
			}),
		});
	} catch (err) {
		const anyErr = err as { name?: string; message?: string };
		const kind = anyErr.name === "AbortError" ? "timeout" : "http";
		throw new ProviderError(
			anyErr.message ?? "workers-ai fetch failed",
			kind,
		);
	} finally {
		clearTimeout(timer);
	}
	if (!res.ok) {
		const text = await res.text().catch(() => "");
		throw new ProviderError(
			`workers-ai ${res.status}: ${text.slice(0, 200)}`,
			"http",
			res.status,
		);
	}
	const payload = (await res.json()) as CfAiRestPayload;
	if (payload.success === false || !payload.result?.response) {
		throw new ProviderError(
			`workers-ai rest error: ${payload.errors?.[0]?.message ?? "no response"}`,
			"invalid_json",
		);
	}
	return payload.result.response;
}

const id: ProviderId = "workers-ai-llama-3.3-70b";

export const workersAiLlama: Provider = {
	id,
	family: FAMILY_OF[id],
	async call(input: JsonCallInput, env: LlmEnv): Promise<JsonCallOutput> {
		if (env.FORCE_OUTAGE?.has(id)) {
			throw new ProviderError(`forced outage for ${id}`, "http", 503);
		}
		const rawText = env.AI
			? await callViaBinding(env.AI, input)
			: await callViaRest(input, env);
		return {
			json: parseJson(rawText),
			model: CF_MODEL_SLUG,
		};
	},
};

function parseJson(text: string): unknown {
	// Llama doesn't have a native "responseMimeType: json" mode — the
	// system prompt (shared/common-rules) instructs it to emit JSON
	// only. We still strip fences defensively.
	const stripped = text
		.trim()
		.replace(/^```(?:json)?\s*/i, "")
		.replace(/\s*```$/i, "");
	try {
		return JSON.parse(stripped);
	} catch (e) {
		throw new ProviderError(
			`workers-ai invalid JSON: ${(e as Error).message}`,
			"invalid_json",
		);
	}
}
