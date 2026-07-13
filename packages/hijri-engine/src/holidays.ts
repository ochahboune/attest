export interface Holiday {
	slug: string; // stable, used in widget URLs
	day: number; // 1..30
	month: number; // 1..12
	name_ar: string;
	note_ar?: string;
	kind: "religious" | "national_islamic";
}

/*
 * "Standard" holidays used across hero (today), next-holiday, ramadan
 * section, and the widget. All are anchored to a fixed (day, month)
 * of the Hijri calendar. `slug` is the stable URL key
 * (?holiday=<slug>&year=<Y>).
 */
export const HOLIDAYS: Holiday[] = [
	{
		slug: "new-year",
		day: 1,
		month: 1,
		name_ar: "رأس السنة الهجرية",
		kind: "religious",
	},
	{
		slug: "ashura",
		day: 10,
		month: 1,
		name_ar: "عاشوراء",
		kind: "religious",
	},
	{
		slug: "mawlid",
		day: 12,
		month: 3,
		name_ar: "المولد النبوي الشريف",
		kind: "religious",
	},
	{
		slug: "isra-miraj",
		day: 27,
		month: 7,
		name_ar: "الإسراء والمعراج",
		kind: "religious",
	},
	{
		slug: "nisf-shaban",
		day: 15,
		month: 8,
		name_ar: "ليلة النصف من شعبان",
		kind: "religious",
	},
	{
		slug: "ramadan-start",
		day: 1,
		month: 9,
		name_ar: "أول رمضان",
		note_ar: "بداية شهر الصيام",
		kind: "religious",
	},
	{
		slug: "laylat-al-qadr",
		day: 27,
		month: 9,
		name_ar: "ليلة القدر (المرجَّحة)",
		note_ar: "أرجح ليالي العشر الأواخر من رمضان",
		kind: "religious",
	},
	{
		slug: "eid-al-fitr",
		day: 1,
		month: 10,
		name_ar: "عيد الفطر",
		kind: "religious",
	},
	{
		slug: "arafah",
		day: 9,
		month: 12,
		name_ar: "يوم عرفة",
		kind: "religious",
	},
	{
		slug: "eid-al-adha",
		day: 10,
		month: 12,
		name_ar: "عيد الأضحى",
		kind: "religious",
	},
];

export function holidayBySlug(slug: string): Holiday | null {
	return HOLIDAYS.find((h) => h.slug === slug) ?? null;
}

export function holidaysInMonth(month: number): Holiday[] {
	return HOLIDAYS.filter((h) => h.month === month);
}

export function holidayOn(day: number, month: number): Holiday | null {
	return HOLIDAYS.find((h) => h.day === day && h.month === month) ?? null;
}
