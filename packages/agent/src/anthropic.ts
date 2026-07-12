import Anthropic from "@anthropic-ai/sdk";

/*
 * Session 2 constraints:
 *   - Sonnet for extraction (Sonnet 4.6): fast, precise at temp 0
 *   - Opus for verification/generation (Opus 4.7): decorrelates errors
 *
 * We map the `model_hint` from prompt frontmatter to concrete model IDs
 * here — the prompt library stays model-family-agnostic.
 */
const MODEL_MAP: Record<string, string> = {
	"claude-sonnet-4-6": "claude-sonnet-4-6",
	"claude-opus-4-7": "claude-opus-4-7",
	"claude-haiku-4-5": "claude-haiku-4-5-20251001",
};

export function resolveModel(hint: string): string {
	const mapped = MODEL_MAP[hint];
	if (!mapped) {
		throw new Error(
			`unknown model_hint "${hint}". Add it to MODEL_MAP in packages/agent/src/anthropic.ts`,
		);
	}
	return mapped;
}

let clientInstance: Anthropic | null = null;

export function getClient(): Anthropic {
	if (!clientInstance) {
		const apiKey = process.env["ANTHROPIC_API_KEY"];
		if (!apiKey) {
			throw new Error(
				"ANTHROPIC_API_KEY missing. Set it in the environment before running the agent.",
			);
		}
		clientInstance = new Anthropic({ apiKey });
	}
	return clientInstance;
}

export interface JsonCallInput {
	system: string;
	user: string;
	model_hint: string;
	temperature: number;
	max_tokens?: number;
}

export async function callJson(input: JsonCallInput): Promise<unknown> {
	const client = getClient();
	const model = resolveModel(input.model_hint);
	const response = await client.messages.create({
		model,
		max_tokens: input.max_tokens ?? 1024,
		temperature: input.temperature,
		system: input.system,
		messages: [{ role: "user", content: input.user }],
	});

	// We expect a single text block. Anthropic's API returns an array of
	// content blocks; we join text ones (rare for JSON responses to be
	// split, but safe).
	const text = response.content
		.filter((b): b is Anthropic.TextBlock => b.type === "text")
		.map((b) => b.text)
		.join("");

	return parseJson(text);
}

function parseJson(text: string): unknown {
	const trimmed = text.trim();
	// Sonnet at temp 0 with our system prompt almost never emits fences,
	// but strip them defensively — a fenced payload is still valid JSON
	// once the fence is peeled off.
	const stripped = trimmed
		.replace(/^```(?:json)?\s*/i, "")
		.replace(/\s*```$/i, "");
	try {
		return JSON.parse(stripped);
	} catch (e) {
		throw new Error(
			`Model returned non-JSON: ${(e as Error).message}\n--- raw ---\n${text.slice(0, 500)}`,
		);
	}
}
