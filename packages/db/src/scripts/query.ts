import { openDb } from "../client.js";

const path = process.argv[2] ?? "data.db";
const client = openDb(path);
const db = client.rawDb();

const events = db
	.prepare(
		`SELECT id, event_type, country_code, authority_id, quote,
		        commit_mode, confidence, confirmed_at, supersedes
		 FROM events
		 ORDER BY created_at DESC
		 LIMIT 20`,
	)
	.all();
console.log(JSON.stringify(events, null, 2));
