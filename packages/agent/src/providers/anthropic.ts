import Anthropic from "@anthropic-ai/sdk";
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
 * Anthropic provider — kept intact per A2 requirement. Not part of the
 * default free-tier routing; available as (a) eval reference model,
 * (b) LLM_EMERGENCY_PAID override target if a free tier collapses.
 */

const MODEL_MAP: Record<string, string> = {
	"anthropic-haiku-4-5": "claude-haiku-4-5-20251001",
	"anthropic-sonnet-4-6": "claude-sonnet-4-6",
};

const TIMEOUT_MS = 20_000;

function makeProvider(id: ProviderId): Provider {
	return {
		id,
		family: FAMILY_OF[id],
		async call(input: JsonCallInput, env: LlmEnv): Promise<JsonCallOutput> {
			if (env.FORCE_OUTAGE?.has(id)) {
				throw new ProviderError(`forced outage for ${id}`, "http", 503);
			}
			const apiKey = env.ANTHROPIC_API_KEY;
			if (!apiKey) {
				throw new ProviderError("ANTHROPIC_API_KEY missing", "config");
			}
			const client = new Anthropic({ apiKey, timeout: TIMEOUT_MS });
			const model = MODEL_MAP[id];
			if (!model) {
				throw new ProviderError(
					`no model mapping for provider ${id}`,
					"config",
				);
			}
			try {
				const response = await client.messages.create({
					model,
					max_tokens: input.maxTokens ?? 1024,
					temperature: input.temperature,
					system: input.system,
					messages: [{ role: "user", content: input.user }],
				});
				const text = response.content
					.filter((b): b is Anthropic.TextBlock => b.type === "text")
					.map((b) => b.text)
					.join("");
				return {
					json: parseJson(text),
					model,
					inputTokens: response.usage?.input_tokens,
					outputTokens: response.usage?.output_tokens,
				};
			} catch (err) {
				if (err instanceof ProviderError) throw err;
				const anyErr = err as { status?: number; message?: string };
				const status = anyErr.status;
				if (typeof status === "number") {
					throw new ProviderError(
						anyErr.message ?? "anthropic http error",
						"http",
						status,
					);
				}
				throw new ProviderError(
					anyErr.message ?? "anthropic call failed",
					"http",
				);
			}
		},
	};
}

function parseJson(text: string): unknown {
	const stripped = text
		.trim()
		.replace(/^```(?:json)?\s*/i, "")
		.replace(/\s*```$/i, "");
	try {
		return JSON.parse(stripped);
	} catch (e) {
		throw new ProviderError(
			`invalid JSON: ${(e as Error).message}`,
			"invalid_json",
		);
	}
}

export const anthropicHaiku = makeProvider("anthropic-haiku-4-5");
export const anthropicSonnet = makeProvider("anthropic-sonnet-4-6");
