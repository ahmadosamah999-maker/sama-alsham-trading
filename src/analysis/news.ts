/**
 * News filter (constitution, section 9, level 1). Gold moves sharply around US rate decisions,
 * inflation (CPI) and jobs (NFP) releases. No new signal is issued from 30 minutes before such
 * an event until 60 minutes after it, nor when the event falls inside the candle the signal
 * would be entered on.
 *
 * The dates are built in from the official schedules, so the filter works without any outside
 * service. Sources (checked 2026-12-14):
 * - FOMC: federalreserve.gov, revised 2027 schedule announced 2026-11-12. Decisions at 2:00 pm
 *   ET on the second meeting day; the October 26-27, 2027 meeting announces no decision.
 * - CPI and Employment Situation: bls.gov release schedules, 8:30 am ET.
 * The calendar must be extended before it runs out (see CALENDAR_END).
 */

export type EventKind = "fomc" | "cpi" | "nfp";

export interface EconEvent {
	/** UTC ms. */
	readonly at: number;
	readonly kind: EventKind;
	readonly title: string;
}

export const NEWS_WINDOW = { beforeMs: 30 * 60_000, afterMs: 60 * 60_000 } as const;

const nyParts = new Intl.DateTimeFormat("en-US", {
	timeZone: "America/New_York",
	hourCycle: "h23",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
});

/** New York wall-clock time to UTC ms, correct across daylight-saving changes. */
export function newYorkToUtc(y: number, m: number, d: number, h: number, min: number): number {
	const wanted = Date.UTC(y, m - 1, d, h, min);
	// New York is UTC-5 or UTC-4: start from UTC-5 and correct by the observed difference.
	let guess = wanted + 5 * 3_600_000;
	for (let k = 0; k < 2; k++) {
		const p = Object.fromEntries(
			nyParts.formatToParts(new Date(guess)).map((x) => [x.type, x.value]),
		);
		const seen = Date.UTC(
			Number(p["year"]),
			Number(p["month"]) - 1,
			Number(p["day"]),
			Number(p["hour"]),
			Number(p["minute"]),
		);
		guess += wanted - seen;
	}
	return guess;
}

const TITLES: Record<EventKind, string> = {
	fomc: "قرار الفائدة الأمريكية (FOMC)",
	cpi: "التضخم الأمريكي (CPI)",
	nfp: "الوظائف الأمريكية (NFP)",
};

type Ymd = readonly [y: number, m: number, d: number];

const FOMC: ReadonlyArray<Ymd> = [
	[2026, 12, 9],
	[2027, 1, 27],
	[2027, 3, 17],
	[2027, 4, 28],
	[2027, 6, 9],
	[2027, 7, 28],
	[2027, 9, 15],
	[2027, 11, 17],
	[2028, 1, 26],
];
const CPI: ReadonlyArray<Ymd> = [
	[2026, 12, 10],
	[2027, 1, 13],
	[2027, 2, 11],
	[2027, 3, 10],
	[2027, 4, 13],
	[2027, 5, 12],
	[2027, 6, 10],
	[2027, 7, 14],
	[2027, 8, 11],
	[2027, 9, 14],
	[2027, 10, 14],
	[2027, 11, 10],
	[2027, 12, 10],
];
const NFP: ReadonlyArray<Ymd> = [
	[2026, 12, 4],
	[2027, 1, 8],
	[2027, 2, 5],
	[2027, 3, 5],
	[2027, 4, 2],
	[2027, 5, 7],
	[2027, 6, 4],
	[2027, 7, 2],
	[2027, 8, 6],
	[2027, 9, 3],
	[2027, 10, 8],
	[2027, 11, 5],
	[2027, 12, 3],
];

function build(kind: EventKind, dates: ReadonlyArray<Ymd>, h: number, min: number): EconEvent[] {
	return dates.map(([y, m, d]) => ({
		at: newYorkToUtc(y, m, d, h, min),
		kind,
		title: TITLES[kind],
	}));
}

export const EVENTS: ReadonlyArray<EconEvent> = [
	...build("fomc", FOMC, 14, 0),
	...build("cpi", CPI, 8, 30),
	...build("nfp", NFP, 8, 30),
].sort((a, b) => a.at - b.at);

/** After this time the built-in calendar has no more events and must be extended. */
export const CALENDAR_END = Date.UTC(2027, 11, 31);

/**
 * The event that blocks a signal issued at `issuedAt` for a candle of `stepMs`, or null.
 * Blocked if an event is within 60 min before the signal, or between the signal and the end
 * of its entry candle plus 30 min.
 */
export function blockingEvent(
	issuedAt: number,
	stepMs: number,
	events: ReadonlyArray<EconEvent> = EVENTS,
): EconEvent | null {
	const from = issuedAt - NEWS_WINDOW.afterMs;
	const to = issuedAt + Math.max(stepMs, 0) + NEWS_WINDOW.beforeMs;
	return events.find((e) => e.at >= from && e.at <= to) ?? null;
}

/** Events from `now` up to `days` ahead. */
export function upcomingEvents(
	now: number,
	days: number,
	events: ReadonlyArray<EconEvent> = EVENTS,
): EconEvent[] {
	return events.filter((e) => e.at >= now - NEWS_WINDOW.afterMs && e.at <= now + days * 86_400_000);
}

export function calendarExpired(now: number): boolean {
	return now > CALENDAR_END;
}
