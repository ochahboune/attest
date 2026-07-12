import { openDb } from "../client.js";

const path = process.argv[2] ?? "data.db";
const client = openDb(path);
const db = client.rawDb();

const counts = db
	.prepare<[]>(
		`SELECT
			(SELECT COUNT(*) FROM events) AS events,
			(SELECT COUNT(*) FROM snapshots) AS snapshots,
			(SELECT COUNT(*) FROM pending_corroboration) AS pending`,
	)
	.get() as { events: number; snapshots: number; pending: number };

console.log(`db initialized at ${path}`);
console.log(`  events:                ${counts.events}`);
console.log(`  snapshots:             ${counts.snapshots}`);
console.log(`  pending_corroboration: ${counts.pending}`);
