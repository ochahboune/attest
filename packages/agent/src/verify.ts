import { z } from "zod";
import type { Registry } from "@veille/prompts";
import { callJson, type LlmResult } from "./llm.js";
import type { LlmEnv } from "./providers/types.js";

const VerifyOutputSchema = z.object({
	quote_is_verbatim: z.boolean(),
	quote_supports_extraction: z.boolean(),
	date_or_amount_matches_quote: z.boolean(),
	verdict: z.enum(["confirm", "reject"]),
	reason: z.string().nullable(),
});

export type VerifyOutput = z.infer<typeof VerifyOutputSchema>;

export interface VerifyInput {
	snapshot_text: string;
	extraction_json: string;
	registry: Registry;
	env: LlmEnv;
	/**
	 * A1 verrou-3: pass the family that already handled the extract so
	 * the router will not schedule verify on the same family.
	 */
	extract_family: import("./providers/types.js").Family;
}

export interface VerifyResult {
	verdict: VerifyOutput;
	llm: LlmResult;
}

export async function verifyAdversarial(input: VerifyInput): Promise<VerifyResult> {
	const rendered = input.registry.render("verification.adversarial", {
		snapshot_text: input.snapshot_text,
		extraction_json: input.extraction_json,
	});
	const llm = await callJson(
		rendered.task,
		{
			system: rendered.system,
			user: rendered.user,
			temperature: rendered.temperature,
			maxTokens: 512,
		},
		input.env,
		{ forbiddenFamily: input.extract_family },
	);
	return {
		verdict: VerifyOutputSchema.parse(llm.json),
		llm,
	};
}
