/**
 * Spot gold closes for the weekend (about Friday 21:00 to Sunday 22:00 UTC, one hour
 * earlier in northern summer). The Binance contract keeps trading 24/7 but with thin
 * liquidity, so no signal is issued in a slightly wider, DST-safe window:
 * Friday 20:00 UTC up to Sunday 23:00 UTC.
 */
export function isWeekendWindow(utcMs: number): boolean {
	const d = new Date(utcMs);
	const day = d.getUTCDay();
	const hour = d.getUTCHours();
	if (day === 6) return true;
	if (day === 5) return hour >= 20;
	if (day === 0) return hour < 23;
	return false;
}

const nyClock = new Intl.DateTimeFormat("en-US", {
	timeZone: "America/New_York",
	hourCycle: "h23",
	hour: "2-digit",
	minute: "2-digit",
});

/**
 * MT4 brokers pause gold every day from 17:00 to 18:00 New York time (the CME break), and
 * spreads are wide around it. No signal whose issue time falls between 16:45 and 18:15
 * New York time: the trade could not be entered at a fair price. DST-safe.
 */
export function isBrokerBreak(utcMs: number): boolean {
	const p = Object.fromEntries(
		nyClock.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]),
	);
	const minutes = Number(p["hour"]) * 60 + Number(p["minute"]);
	return minutes >= 16 * 60 + 45 && minutes < 18 * 60 + 15;
}

/** Longest closure a holiday can explain (Christmas: early close, a closed day, reopen). */
const MAX_HOLIDAY_MS = 4 * 24 * 3600_000;

/**
 * True when the market was closed for the whole gap, so it is normal on broker data and not
 * a data fault: every missing candle falls in the weekend or the broker's daily break, or
 * the gap is a holiday early close (Thanksgiving, Christmas Eve...), which always resumes
 * at the session reopen, 18:00 New York time, within a few days.
 */
export function gapDuringClosedMarket(prevOpen: number, nextOpen: number, stepMs: number): boolean {
	if (nextOpen - prevOpen <= MAX_HOLIDAY_MS && isSessionReopen(nextOpen)) return true;
	for (let t = prevOpen + stepMs; t < nextOpen; t += stepMs) {
		if (!isWeekendWindow(t) && !isBrokerBreak(t)) return false;
	}
	return true;
}

/** 18:00 to 18:15 New York time: the first candles after the daily break. DST-safe. */
function isSessionReopen(utcMs: number): boolean {
	const p = Object.fromEntries(
		nyClock.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]),
	);
	const minutes = Number(p["hour"]) * 60 + Number(p["minute"]);
	return minutes >= 18 * 60 && minutes < 18 * 60 + 15;
}

const nyWeekday = new Intl.DateTimeFormat("en-US", {
	timeZone: "America/New_York",
	weekday: "short",
});
const nyHour = (utcMs: number): number =>
	Number(nyClock.formatToParts(new Date(utcMs)).find((x) => x.type === "hour")?.value);

/**
 * The market's close, during the hour that follows it (17:00 to 18:00 New York time, Monday to
 * Friday), or null. Friday's close lasts until Sunday 18:00 New York time. DST-safe; early
 * holiday closes are not known here.
 */
export function marketClose(
	utcMs: number,
): { readonly weekend: boolean; readonly closedAt: number; readonly reopensAt: number } | null {
	const day = nyWeekday.format(new Date(utcMs));
	if (nyHour(utcMs) !== 17 || day === "Sat" || day === "Sun") return null;
	const closedAt = Math.floor(utcMs / 3600_000) * 3600_000;
	let reopensAt = closedAt + 3600_000;
	while (nyHour(reopensAt) !== 18 || ["Fri", "Sat"].includes(nyWeekday.format(new Date(reopensAt))))
		reopensAt += 3600_000;
	return { weekend: day === "Fri", closedAt, reopensAt };
}
