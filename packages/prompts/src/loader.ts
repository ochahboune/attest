import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import matter from "gray-matter";
import type { PromptFile, PromptFrontmatter, RenderedPrompt } from "./types.js";
import { interpolate } from "./interpolate.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

/*
 * The prompt library lives as .md files two directories above dist/:
 *   packages/prompts/{extraction,verification,generation,shared}/*.md
 *
 * In dev (tsx), __dirname points at packages/prompts/src.
 * In build (tsc), __dirname points at packages/prompts/dist.
 * Both resolve to packages/prompts once we go up one level.
 */
export const PROMPTS_ROOT = resolve(__dirname, "..");

const DEFAULTS = {
	temperature: 0,
	response_format: "json_object" as const,
};

function walk(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			// Skip src/ and dist/ — those are TypeScript, not prompts.
			if (entry === "src" || entry === "dist" || entry === "node_modules") continue;
			out.push(...walk(full));
		} else if (entry.endsWith(".md")) {
			out.push(full);
		}
	}
	return out;
}

function readPromptFile(path: string): PromptFile {
	const raw = readFileSync(path, "utf8");
	const parsed = matter(raw);
	const fm = parsed.data as Partial<PromptFrontmatter>;
	if (!fm.id) {
		throw new Error(`prompt at ${path} is missing frontmatter.id`);
	}
	return {
		frontmatter: fm as PromptFrontmatter,
		body: parsed.content.trim(),
		path,
	};
}

export interface Registry {
	get(id: string): PromptFile;
	render(id: string, vars: Record<string, unknown>): RenderedPrompt;
	all(): PromptFile[];
}

export function loadRegistry(root = PROMPTS_ROOT): Registry {
	const files = walk(root);
	const byId = new Map<string, PromptFile>();
	for (const path of files) {
		const file = readPromptFile(path);
		if (byId.has(file.frontmatter.id)) {
			const existing = byId.get(file.frontmatter.id)!;
			throw new Error(
				`duplicate prompt id "${file.frontmatter.id}" in ${file.path} and ${existing.path}`,
			);
		}
		byId.set(file.frontmatter.id, file);
	}

	function resolveSystem(ref: string | undefined): string {
		if (!ref) return "";
		// Format: "$shared/<name>" → look up prompt with id "shared.<name>"
		const match = /^\$shared\/(.+)$/.exec(ref);
		if (!match) {
			throw new Error(`unrecognized system reference: ${ref}`);
		}
		const id = `shared.${match[1]}`;
		const block = byId.get(id);
		if (!block) {
			throw new Error(`system block not found: ${id} (referenced as ${ref})`);
		}
		return block.body;
	}

	return {
		get(id) {
			const file = byId.get(id);
			if (!file) throw new Error(`prompt not found: ${id}`);
			return file;
		},
		render(id, vars) {
			const file = this.get(id);
			const fm = file.frontmatter;
			if (fm.kind === "system-block") {
				throw new Error(
					`cannot render shared/system block "${id}" as a full prompt`,
				);
			}
			if (!fm.task) {
				throw new Error(
					`prompt "${id}" is missing frontmatter.task (extract | verify | generate)`,
				);
			}
			const systemBase = resolveSystem(fm.system);
			const extraRule =
				typeof fm.extra_rule === "string" ? `\n\nADDITIONAL RULE: ${fm.extra_rule}` : "";
			const user = interpolate(file.body, vars);
			return {
				id: fm.id,
				system: systemBase + extraRule,
				user,
				task: fm.task,
				temperature: fm.temperature ?? DEFAULTS.temperature,
				response_format: fm.response_format ?? DEFAULTS.response_format,
			};
		},
		all() {
			return [...byId.values()];
		},
	};
}
