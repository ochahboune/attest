import { z } from "zod";

/*
 * Payload schemas — one per event_type. These are the shape of the
 * `payload_json` column in the events table. The extraction pipeline
 * validates the model's JSON against these before offering it for
 * commit. Zod parse throws → snapshot rejected with `verify_verdict:
 * reject:schema_mismatch`.
 *
 * IMPORTANT: keep in sync with:
 *   - prompts/extraction/1.x-*.md    (output schema)
 *   - packages/db/schema.sql          (payload_json column)
 */

// ─── Shared primitives ──────────────────────────────────────────────

const ISODate = z.iso.date();
const ISODateOrDateTime = z.union([z.iso.date(), z.iso.datetime()]);
const Currency = z.string().length(3).regex(/^[A-Z]{3}$/, "ISO 4217");
const CountryCode = z.string().length(2).regex(/^[A-Z]{2}$/, "ISO alpha-2");
const Confidence = z.enum(["high", "medium"]);
const QuoteLang = z.enum(["ar", "fr", "en"]);

// ─── hijri_month_start ──────────────────────────────────────────────

export const HijriMonthStart = z.object({
	hijri_month: z.string().min(1),
	hijri_year: z.number().int().gte(1400).lte(1600),
	gregorian_start: ISODate,
});
export type HijriMonthStartPayload = z.infer<typeof HijriMonthStart>;

// ─── zakat_fitr_amount ──────────────────────────────────────────────

export const ZakatFitrAmount = z.object({
	hijri_year: z.number().int().gte(1400).lte(1600),
	amount: z.number().positive(),
	currency: Currency,
	in_kind_equivalent: z.string().nullable(),
});
export type ZakatFitrAmountPayload = z.infer<typeof ZakatFitrAmount>;

// ─── clock_change ───────────────────────────────────────────────────

export const ClockChange = z.object({
	change: z.enum(["to_gmt", "to_gmt_plus_1", "permanent_change"]),
	effective_datetime: ISODateOrDateTime,
	decree_ref: z.string().nullable(),
});
export type ClockChangePayload = z.infer<typeof ClockChange>;

// ─── fuel_price ─────────────────────────────────────────────────────

export const FuelPrice = z.object({
	effective_date: ISODate,
	prices: z
		.array(
			z.object({
				product: z.enum(["gasoil", "essence", "essence_super"]),
				price_mad_per_l: z.number().positive(),
				quote: z.string().min(1),
			}),
		)
		.min(1)
		.max(3),
});
export type FuelPricePayload = z.infer<typeof FuelPrice>;

// ─── holiday ────────────────────────────────────────────────────────

export const Holiday = z.object({
	year: z.number().int().gte(2020).lte(2100),
	holidays: z
		.array(
			z.object({
				name_local: z.string().min(1),
				name_en: z.string().nullable(),
				date: ISODate,
				quote: z.string().min(1),
			}),
		)
		.min(1),
	source_type: z.enum(["official_gazette", "ministry", "press_agency"]),
});
export type HolidayPayload = z.infer<typeof Holiday>;

// ─── hajj_window ────────────────────────────────────────────────────

export const HajjWindow = z.object({
	hajj_year: z.number().int().gte(1400).lte(1600),
	window_open: ISODate.nullable(),
	window_close: ISODate.nullable(),
	draw_date: ISODate.nullable(),
	official_cost: z.number().positive().nullable(),
	currency: Currency.nullable(),
	procedure_note: z.string().nullable(),
});
export type HajjWindowPayload = z.infer<typeof HajjWindow>;

// ─── visa_rule ──────────────────────────────────────────────────────

export const VisaRule = z.object({
	passport: CountryCode,
	destination: CountryCode,
	new_status: z.enum(["visa_free", "e_visa", "visa_on_arrival", "visa_required"]),
	max_stay_days: z.number().int().positive().nullable(),
	effective_date: ISODate.nullable(),
	official_link: z.url().nullable(),
});
export type VisaRulePayload = z.infer<typeof VisaRule>;

// ─── law_change ─────────────────────────────────────────────────────

export const LawChange = z.object({
	item: z.enum(["smig", "ir_brackets", "cnss_rate", "labor_article", "other"]),
	old_value: z.string().nullable(),
	new_value: z.string().min(1),
	effective_date: ISODate.nullable(),
	legal_ref: z.string().min(1),
});
export type LawChangePayload = z.infer<typeof LawChange>;

// ─── Registry ───────────────────────────────────────────────────────
// The extraction envelope adds `found`, `event`, country, authority,
// quote, quote_lang, confidence — those are validated by the
// ExtractionEnvelope in packages/agent, not here. Payload schemas
// cover the domain-specific fields only.

export const EVENT_TYPES = [
	"hijri_month_start",
	"zakat_fitr_amount",
	"clock_change",
	"fuel_price",
	"holiday",
	"hajj_window",
	"visa_rule",
	"law_change",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const payloadSchemas = {
	hijri_month_start: HijriMonthStart,
	zakat_fitr_amount: ZakatFitrAmount,
	clock_change: ClockChange,
	fuel_price: FuelPrice,
	holiday: Holiday,
	hajj_window: HajjWindow,
	visa_rule: VisaRule,
	law_change: LawChange,
} as const satisfies Record<EventType, z.ZodType>;

// Also exported for tests
export { QuoteLang, Confidence, CountryCode, Currency };
