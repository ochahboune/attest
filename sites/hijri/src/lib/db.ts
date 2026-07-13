import { openDb, type Client, type EventRow, type EventType } from "@veille/db";
import { resolve } from "node:path";
import { existsSync } from "node:fs";

/*
 * Session 2: local SQLite lookup. The DB file lives at the workspace
 * root (../../data.db) so both the agent CLI and Astro read the same
 * store. Session 3 swaps this for a D1 REST client.
 */
const DB_PATH = process.env["VEILLE_DB_PATH"]
	? resolve(process.env["VEILLE_DB_PATH"])
	: resolve(process.cwd(), "../../data.db");

let client: Client | null = null;

function getClient(): Client {
	if (!client) {
		if (!existsSync(DB_PATH)) {
			throw new Error(
				`veille db not found at ${DB_PATH}. Run \`pnpm --filter @veille/db exec tsx src/scripts/init.ts data.db\` from the workspace root, then insert an event.`,
			);
		}
		client = openDb(DB_PATH);
	}
	return client;
}

export function getLatestActive(
	event_type: EventType,
	country_code: string,
	authority_id: string,
): EventRow | null {
	return getClient().latestActiveEvent(event_type, country_code, authority_id);
}

/**
 * All active (non-superseded) events of a type for a (country,
 * authority) pair, ordered by created_at DESC. Used by the Hijri
 * today derivation to walk every confirmed month start we hold.
 */
export function getAllActive(
	event_type: EventType,
	country_code: string,
	authority_id: string,
): EventRow[] {
	const db = getClient().rawDb();
	return db
		.prepare<[string, string, string]>(
			`SELECT * FROM events
			 WHERE event_type = ?
			   AND country_code = ?
			   AND authority_id = ?
			   AND supersedes IS NULL
			 ORDER BY created_at DESC`,
		)
		.all(event_type, country_code, authority_id) as EventRow[];
}

export function parsePayload<T>(row: EventRow): T {
	return JSON.parse(row.payload_json) as T;
}
