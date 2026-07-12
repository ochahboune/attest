import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ulid } from "ulid";

/**
 * Session 2: snapshots go to local FS under `snapshots/local/`.
 * Session 3 swaps this for an R2 upload keeping the same interface.
 */
const DEV_ROOT = process.env["SNAPSHOT_DEV_ROOT"] ?? "snapshots/local";

export interface StoredSnapshot {
	storage_key: string;
	raw_path: string;
	text_path: string;
}

export function storeSnapshotLocal(
	authority_id: string,
	raw_html: string,
	cleaned_text: string,
	captured_at: string,
): StoredSnapshot {
	const dayFolder = captured_at.slice(0, 10).replace(/-/g, "/");
	const id = ulid();
	const base = join(DEV_ROOT, dayFolder, `${authority_id}-${id}`);
	const raw_path = resolve(`${base}.html`);
	const text_path = resolve(`${base}.txt`);
	mkdirSync(dirname(raw_path), { recursive: true });
	writeFileSync(raw_path, raw_html, "utf8");
	writeFileSync(text_path, cleaned_text, "utf8");
	return {
		storage_key: `${base}`,
		raw_path,
		text_path,
	};
}
