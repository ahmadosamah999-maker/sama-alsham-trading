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
