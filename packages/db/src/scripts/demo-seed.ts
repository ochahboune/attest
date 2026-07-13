import { openDb } from "../index.js";

/*
 * Demo seed. NOT for production data. Inserts a synthetic
 * Muharram 1448 = 2026-07-04 row so that today's Hijri date on
 * sites/hijri lands on 10 Muharram (عاشوراء) — the demo the operator
 * asked for.
 *
 * The row is honest about its provenance:
 *   - confirmed_by: 'demo'
 *   - commit_mode:  'human'   (audit trail says a human seeded this)
 *   - source_url:   file:// path to the local synthetic fixture
 *
 * When a real ministerial announcement for Muharram 1448 gets
 * extracted by the pipeline, that row is inserted normally with
 * `supersedes` pointing at this demo row.
 */

const dbPath = process.argv[2];
if (!dbPath) {
	console.error("usage: demo-seed <db_path>");
	process.exit(2);
}

const client = openDb(dbPath);

const snapshot = client.insertSnapshot({
	event_type: "hijri_month_start",
	authority_id: "ma-habous",
	source_url:
		"file://evals/snapshots/hijri/muharram-1448-ma-habous.demo.html",
	storage_key:
		"evals/snapshots/hijri/muharram-1448-ma-habous.demo.html",
	captured_at: new Date().toISOString(),
});

client.updateSnapshotVerdicts(snapshot.id, {
	commit_status: "committed_single",
	sanity_verdict: "pass",
	verify_verdict: "skip:demo",
});

const event = client.insertEvent({
	event_type: "hijri_month_start",
	country_code: "MA",
	authority_id: "ma-habous",
	payload: {
		hijri_month: "مُحرَّم",
		hijri_year: 1448,
		gregorian_start: "2026-07-04",
	},
	quote:
		"تعلن وزارة الأوقاف والشؤون الإسلامية للمواطنين الكرام أن غد السبت 4 يوليو 2026 سيكون فاتح شهر مُحرَّم المبارك لعام 1448 هجرية.",
	quote_lang: "ar",
	source_url:
		"file://evals/snapshots/hijri/muharram-1448-ma-habous.demo.html",
	snapshot_id: snapshot.id,
	captured_at: new Date().toISOString(),
	confirmed_at: new Date().toISOString(),
	confirmed_by: "demo",
	commit_mode: "human",
	confidence: "high",
});

client.updateSnapshotVerdicts(snapshot.id, { event_id: event.id });

console.log(
	JSON.stringify(
		{
			seeded_event_id: event.id,
			snapshot_id: snapshot.id,
			hijri_month: "مُحرَّم",
			hijri_year: 1448,
			gregorian_start: "2026-07-04",
			note: "synthetic demo — replace by real Habous scrape when available",
		},
		null,
		2,
	),
);
