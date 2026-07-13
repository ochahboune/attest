/*
 * Hijri month table and Arabic-name resolution. The single source of
 * truth for month numbers ↔ names across all packages.
 */

export interface HijriMonthMeta {
	number: number; // 1..12
	name_ar: string;
	name_translit: string;
}

export const HIJRI_MONTHS: HijriMonthMeta[] = [
	{ number: 1, name_ar: "مُحرَّم", name_translit: "Muharram" },
	{ number: 2, name_ar: "صَفَر", name_translit: "Safar" },
	{ number: 3, name_ar: "ربيع الأول", name_translit: "Rabi al-Awwal" },
	{ number: 4, name_ar: "ربيع الآخر", name_translit: "Rabi al-Thani" },
	{ number: 5, name_ar: "جُمادى الأولى", name_translit: "Jumada al-Awwal" },
	{ number: 6, name_ar: "جُمادى الآخرة", name_translit: "Jumada al-Thani" },
	{ number: 7, name_ar: "رَجَب", name_translit: "Rajab" },
	{ number: 8, name_ar: "شَعبان", name_translit: "Sha'ban" },
	{ number: 9, name_ar: "رَمَضان", name_translit: "Ramadan" },
	{ number: 10, name_ar: "شَوّال", name_translit: "Shawwal" },
	{ number: 11, name_ar: "ذو القِعدة", name_translit: "Dhu al-Qi'dah" },
	{ number: 12, name_ar: "ذو الحِجّة", name_translit: "Dhu al-Hijjah" },
];

const DIACRITICS_RE = /[ً-ْٰ]/g;
function normalizeArabic(s: string): string {
	return s.replace(DIACRITICS_RE, "").trim();
}

const NAME_INDEX = new Map<string, number>();
for (const m of HIJRI_MONTHS) {
	NAME_INDEX.set(normalizeArabic(m.name_ar), m.number);
}

/** Map an Arabic month name (with or without diacritics) to 1..12. */
export function monthNumberFromArabic(name: string): number | null {
	return NAME_INDEX.get(normalizeArabic(name)) ?? null;
}

export function monthMetaFromNumber(n: number): HijriMonthMeta | null {
	return HIJRI_MONTHS[n - 1] ?? null;
}
