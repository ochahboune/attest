import { z } from "zod";
import { callJson } from "./anthropic.js";
import type { Registry } from "@veille/prompts";

const VerifyOutput = z.object({
	quote_is_verbatim: z.boolean(),
	quote_supports_extraction: z.boolean(),
	date_or_amount_matches_quote: z.boolean(),
	verdict: z.enum(["confirm", "reject"]),
	reason: z.string().nullable(),
});

export type VerifyOutput = z.infer<typeof VerifyOutput>;

export interface VerifyInput {
	snapshot_text: string;
	extraction_json: string;
	registry: Registry;
}

export async function verifyAdversarial(
	input: VerifyInput,
): Promise<VerifyOutput> {
	const rendered = input.registry.render("verification.adversarial", {
		snapshot_text: input.snapshot_text,
		extraction_json: input.extraction_json,
	});
	const raw = await callJson({
		system: rendered.system,
		user: rendered.user,
		model_hint: rendered.model_hint,
		temperature: rendered.temperature,
		max_tokens: 512,
	});
	return VerifyOutput.parse(raw);
}
