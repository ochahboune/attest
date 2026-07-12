import { z } from "zod";
import {
	EVENT_TYPES,
	payloadSchemas,
	Confidence,
	QuoteLang,
	CountryCode,
	type EventType,
} from "@veille/db";

/**
 * Shape common to every "found: true" extraction envelope. The domain
 * payload is grafted on top via `payloadSchemas[event_type]`. Session 2
 * only exercises `hijri_month_start` end-to-end.
 */
const EnvelopeBase = z.object({
	found: z.literal(true),
	event: z.enum(EVENT_TYPES),
	country: CountryCode,
	authority: z.string().min(1),
	quote: z.string().min(1),
	quote_lang: QuoteLang,
	confidence: Confidence,
});

const NotFound = z.object({
	found: z.literal(false),
	note: z.string().optional(),
});

export type EnvelopeParsed = z.infer<typeof EnvelopeBase>;

export type ExtractionResult =
	| { found: true; envelope: EnvelopeParsed; payload: unknown }
	| { found: false; note?: string };

/**
 * Validates an extraction returned by the LLM against the strict shape
 * we expect for {event_type}. Throws on mismatch — the caller then
 * marks the snapshot `verify_verdict: reject:schema_mismatch`.
 */
export function parseExtraction(
	raw: unknown,
	event_type: EventType,
): ExtractionResult {
	if (typeof raw !== "object" || raw === null) {
		throw new Error(`extraction is not an object: ${typeof raw}`);
	}
	const asObj = raw as Record<string, unknown>;

	if (asObj["found"] === false) {
		return NotFound.parse(asObj);
	}

	const envelope = EnvelopeBase.parse(asObj);
	if (envelope.event !== event_type) {
		throw new Error(
			`event mismatch: expected ${event_type}, got ${envelope.event}`,
		);
	}

	// Payload = envelope minus the standard fields
	const {
		found: _f,
		event: _e,
		country: _c,
		authority: _a,
		quote: _q,
		quote_lang: _ql,
		confidence: _cf,
		note: _n,
		...payloadRaw
	} = asObj as Record<string, unknown>;

	const payload = payloadSchemas[event_type].parse(payloadRaw);

	return {
		found: true,
		envelope,
		payload,
	};
}
