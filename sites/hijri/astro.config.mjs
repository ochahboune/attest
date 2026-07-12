import { defineConfig } from "astro/config";

/*
 * Server-rendered because the events DB can update between builds
 * (agent cron writes new rows). Session 2 uses the local SQLite DB;
 * Session 3 swaps for D1 REST reads.
 */
export default defineConfig({
	output: "server",
	trailingSlash: "ignore",
});
