import type {
	AlarmSink,
	ProviderId,
	QuotaCounter,
} from "./providers/types.js";

/*
 * Free-tier daily quota tracker. The number of calls per provider per
 * UTC day. When usage crosses 80% of the documented limit, emit a
 * `quota_80` alarm but do NOT block — the point is to alert the
 * operator before an outage, not to cause one.
 *
 * Two implementations:
 *   - InMemoryQuotaCounter: process-local, non-persistent. Used by
 *     the CLI and by tests. Resets on every restart.
 *   - KvQuotaCounter: persistent, backed by a Cloudflare KV
 *     namespace. Wired in Session 6 (this session ships the shape).
 */

export const DAILY_LIMITS: Partial<Record<ProviderId, number>> = {
	"gemini-2.5-flash": 1500, // AI Studio free tier
	"gemini-2.5-pro": 50,
	"workers-ai-llama-3.3-70b": 10_000, // 10k "neurons" ≈ 10k basic calls
};

export const WARN_THRESHOLD = 0.8;

interface Bucket {
	day: string;
	used: number;
}

export class InMemoryQuotaCounter implements QuotaCounter {
	private buckets = new Map<ProviderId, Bucket>();

	constructor(
		private now: () => Date = () => new Date(),
		private alarms?: AlarmSink,
	) {}

	async incrementAndCheck(
		providerId: ProviderId,
		dailyLimit: number,
	): Promise<{ used: number; limit: number; percent: number }> {
		const day = this.now().toISOString().slice(0, 10);
		const existing = this.buckets.get(providerId);
		const bucket: Bucket =
			existing?.day === day
				? { day, used: existing.used + 1 }
				: { day, used: 1 };
		this.buckets.set(providerId, bucket);
		const percent = bucket.used / dailyLimit;
		if (
			percent >= WARN_THRESHOLD &&
			(bucket.used === Math.ceil(dailyLimit * WARN_THRESHOLD) ||
				bucket.used === dailyLimit)
		) {
			this.alarms?.emit(
				"quota_80",
				`${providerId}: ${bucket.used}/${dailyLimit} (${Math.round(percent * 100)}%)`,
				{ providerId, used: bucket.used, limit: dailyLimit },
			);
		}
		return { used: bucket.used, limit: dailyLimit, percent };
	}

	/** Testing helper: force a specific used count. */
	seed(providerId: ProviderId, used: number, day?: string): void {
		this.buckets.set(providerId, {
			day: day ?? this.now().toISOString().slice(0, 10),
			used,
		});
	}
}

/**
 * A wrapper that increments the quota AFTER a successful call and
 * respects DAILY_LIMITS. Session 3+ wire this into the router's
 * post-success hook; here we expose it as a building block.
 */
export async function recordSuccessfulCall(
	counter: QuotaCounter | undefined,
	providerId: ProviderId,
): Promise<void> {
	if (!counter) return;
	const limit = DAILY_LIMITS[providerId];
	if (!limit) return;
	await counter.incrementAndCheck(providerId, limit);
}
