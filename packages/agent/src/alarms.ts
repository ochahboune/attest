import type { AlarmKind, AlarmSink } from "./providers/types.js";

/*
 * Minimal alarm sinks. Session 3 wires a Telegram bot; here we ship
 * two shapes any caller can pick up:
 *
 *   - ConsoleAlarmSink: writes to stderr, useful in CLI and eval.
 *   - CapturingAlarmSink: records events in memory, useful in tests.
 *
 * The message format aligns with the Telegram templates in the
 * amendment (kept single-line so the eventual bot can wrap trivially).
 */

export interface AlarmRecord {
	kind: AlarmKind;
	message: string;
	meta?: Record<string, unknown>;
	at: string;
}

export class ConsoleAlarmSink implements AlarmSink {
	emit(
		kind: AlarmKind,
		message: string,
		meta?: Record<string, unknown>,
	): void {
		const emoji = ALARM_EMOJI[kind];
		const line = meta
			? `${emoji} ${kind} — ${message} — ${JSON.stringify(meta)}`
			: `${emoji} ${kind} — ${message}`;
		console.error(line);
	}
}

export class CapturingAlarmSink implements AlarmSink {
	public records: AlarmRecord[] = [];
	emit(
		kind: AlarmKind,
		message: string,
		meta?: Record<string, unknown>,
	): void {
		this.records.push({
			kind,
			message,
			...(meta === undefined ? {} : { meta }),
			at: new Date().toISOString(),
		});
	}
}

const ALARM_EMOJI: Record<AlarmKind, string> = {
	provider_outage: "🔴",
	correlation_violation: "🔴",
	quota_80: "🟡",
	healthcheck_fail: "🟠",
};
