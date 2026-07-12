const TOKEN_RE = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;

/**
 * Strict {{var}} interpolation. Every `{{name}}` in `template` must have
 * a corresponding entry in `vars` — a missing variable throws. This is
 * intentional: silent fallback to `undefined` in a prompt is how
 * hallucinations get shipped.
 */
export function interpolate(
	template: string,
	vars: Record<string, unknown>,
): string {
	const missing = new Set<string>();
	const rendered = template.replace(TOKEN_RE, (_match, name: string) => {
		if (!(name in vars)) {
			missing.add(name);
			return "";
		}
		const value = vars[name];
		if (value === null || value === undefined) {
			missing.add(name);
			return "";
		}
		return String(value);
	});
	if (missing.size > 0) {
		throw new Error(
			`interpolate: missing variables: ${[...missing].sort().join(", ")}`,
		);
	}
	return rendered;
}
