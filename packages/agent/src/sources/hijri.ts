/*
 * Hijri sources — one entry per (authority × month) window. Session 2
 * hardcodes a single MA/Habous entry for the Ramadan 1447 fixture.
 * Later sessions extend this to a full YAML config resolved at runtime.
 */

export interface HijriSource {
	authority_id: string;
	authority_name: string;
	country: string;
	country_code: string;
	source_url: string;
	// Astronomically possible start dates for this specific month/year.
	// Precomputed by the pipeline scheduler; here for reference.
	date_a: string;
	date_b: string;
	hijri_month_name: string;
	hijri_year: number;
	language: "ar" | "fr" | "en";
}

export const HIJRI_SOURCES: Record<string, HijriSource> = {
	"ma-habous-ramadan-1447": {
		authority_id: "ma-habous",
		authority_name: "وزارة الأوقاف والشؤون الإسلامية",
		country: "المغرب",
		country_code: "MA",
		source_url: "https://habous.gov.ma/2026/02/16/communique-ramadan-1447/",
		date_a: "2026-02-17",
		date_b: "2026-02-18",
		hijri_month_name: "رمضان",
		hijri_year: 1447,
		language: "ar",
	},
};
