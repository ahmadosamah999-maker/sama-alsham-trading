import Decimal from "decimal.js";

/**
 * Rounds a price to the exchange tick. Direction matters: rounding a stop or a target the
 * wrong way changes the risk. "down" = toward -infinity, "up" = toward +infinity.
 */
export function roundToTick(price: number, tickSize: string, direction: "down" | "up"): string {
	const tick = new Decimal(tickSize);
	if (!tick.isFinite() || tick.lte(0)) throw new RangeError("tickSize must be > 0");
	if (!Number.isFinite(price)) throw new RangeError("price must be finite");
	const steps = new Decimal(price).div(tick);
	const whole = direction === "down" ? steps.floor() : steps.ceil();
	return whole.mul(tick).toFixed(tick.decimalPlaces());
}

/**
 * Levels of a signal rounded so that they never look better than the rules allow:
 * the stop is rounded away from the entry (a little more risk, never less) and the
 * target toward the entry (a little less reward, never more).
 */
export function roundSignalLevels(
	side: "long" | "short",
	levels: {
		readonly stop: number;
		readonly target: number;
		readonly zone: readonly [number, number];
	},
	tickSize: string,
): { stop: string; target: string; zone: [string, string] } {
	const long = side === "long";
	return {
		stop: roundToTick(levels.stop, tickSize, long ? "down" : "up"),
		target: roundToTick(levels.target, tickSize, long ? "down" : "up"),
		zone: [
			roundToTick(levels.zone[0], tickSize, "up"),
			roundToTick(levels.zone[1], tickSize, "down"),
		],
	};
}
