export type InputType = "string" | "integer" | "number" | "boolean";
export type LlmTask = "extract" | "verify" | "generate";

export interface PromptFrontmatter {
	id: string;
	purpose?: string;
	kind?: "system-block";
	/**
	 * Semantic task hint. The concrete model provider is chosen by
	 * `packages/agent/src/llm.ts` based on this field, so prompts stay
	 * provider-agnostic. `kind: system-block` files (shared/*) do not
	 * declare a task.
	 */
	task?: LlmTask;
	temperature?: number;
	response_format?: "json_object" | "text";
	system?: string; // e.g. "$shared/common-rules"
	inputs?: Record<string, InputType>;
	// Extra keys (`extra_rule`, etc.) are preserved on the raw object.
	[key: string]: unknown;
}

export interface PromptFile {
	frontmatter: PromptFrontmatter;
	body: string;
	path: string;
}

export interface RenderedPrompt {
	id: string;
	system: string;
	user: string;
	/**
	 * Semantic hint for the LLM router. `undefined` only for shared
	 * blocks, which are never rendered as a full prompt.
	 */
	task: LlmTask;
	temperature: number;
	response_format: "json_object" | "text";
}
