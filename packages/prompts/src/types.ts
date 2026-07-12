export type InputType = "string" | "integer" | "number" | "boolean";

export interface PromptFrontmatter {
	id: string;
	purpose?: string;
	kind?: "system-block";
	model_hint?: string;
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
	system: string; // resolved (shared block content + optional extra rule)
	user: string; // interpolated body
	model_hint: string;
	temperature: number;
	response_format: "json_object" | "text";
}
