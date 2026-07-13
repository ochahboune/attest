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
 * Gemini provider — REST v1beta, responseMimeType: application/json.
 * Uses GEMINI_API_KEY by default; if LLM_EMERGENCY_PAID === "true" and
 * GEMINI_PAID_API_KEY is set, uses that key instead (same endpoint —
 * this is the "flip a flag when a free tier collapses" path).
 */

const TIMEOUT_MS = 20_000;

const MODEL_ID: Record<Extract<ProviderId, `gemini-${string}`>, string> = {
	"gemini-2.5-flash": "gemini-2.5-flash",
	"gemini-2.5-pro": "gemini-2.5-pro",
};

function selectKey(env: LlmEnv): string {
	if (env.LLM_EMERGENCY_PAID === "true" && env.GEMINI_PAID_API_KEY) {
		return env.GEMINI_PAID_API_KEY;
	}
	if (env.GEMINI_API_KEY) return env.GEMINI_API_KEY;
	throw new ProviderError(
		"GEMINI_API_KEY missing (or LLM_EMERGENCY_PAID enabled but GEMINI_PAID_API_KEY unset)",
		"config",
	);
}

function makeProvider(
	id: Extract<ProviderId, `gemini-${string}`>,
): Provider {
	const model = MODEL_ID[id];
	return {
		id,
		family: FAMILY_OF[id],
		async call(input: JsonCallInput, env: LlmEnv): Promise<JsonCallOutput> {
			if (env.FORCE_OUTAGE?.has(id)) {
				throw new ProviderError(`forced outage for ${id}`, "http", 503);
			}
			const key = selectKey(env);
			const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;

			const body = {
				systemInstruction: input.system
					? { role: "system", parts: [{ text: input.system }] }
					: undefined,
				contents: [
					{ role: "user", parts: [{ text: input.user }] },
				],
				generationConfig: {
					temperature: input.temperature,
					maxOutputTokens: input.maxTokens ?? 1024,
					responseMimeType: "application/json",
				},
			};

			const ac = new AbortController();
			const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
			let res: Response;
			try {
				res = await fetch(url, {
					method: "POST",
					signal: ac.signal,
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				});
			} catch (err) {
				const anyErr = err as { name?: string; message?: string };
				const kind =
					anyErr.name === "AbortError" ? "timeout" : "http";
				throw new ProviderError(
					anyErr.message ?? "gemini fetch failed",
					kind,
				);
			} finally {
				clearTimeout(timer);
			}

			if (!res.ok) {
				const text = await res.text().catch(() => "");
				throw new ProviderError(
					`gemini ${res.status}: ${text.slice(0, 200)}`,
					"http",
					res.status,
				);
			}

			const payload = (await res.json()) as {
				candidates?: Array<{
					content?: { parts?: Array<{ text?: string }> };
				}>;
				usageMetadata?: {
					promptTokenCount?: number;
					candidatesTokenCount?: number;
				};
			};

			const text = payload.candidates?.[0]?.content?.parts
				?.map((p) => p.text ?? "")
				.join("");
			if (!text) {
				throw new ProviderError(
					"gemini returned no text",
					"invalid_json",
				);
			}
			return {
				json: parseJson(text),
				model,
				inputTokens: payload.usageMetadata?.promptTokenCount,
				outputTokens: payload.usageMetadata?.candidatesTokenCount,
			};
		},
	};
}

function parseJson(text: string): unknown {
	// responseMimeType: application/json makes the API return raw JSON
	// as the text part. Fences are unusual but strip defensively.
	const stripped = text
		.trim()
		.replace(/^```(?:json)?\s*/i, "")
		.replace(/\s*```$/i, "");
	try {
		return JSON.parse(stripped);
	} catch (e) {
		throw new ProviderError(
			`gemini invalid JSON: ${(e as Error).message}`,
			"invalid_json",
		);
	}
}

export const geminiFlash = makeProvider("gemini-2.5-flash");
export const geminiPro = makeProvider("gemini-2.5-pro");
