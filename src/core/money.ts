import Decimal from "decimal.js";

/**
 * Money math uses decimal.js, never JavaScript floating point.
 * (0.1 + 0.2 !== 0.3 in floating point; with money that difference is not acceptable.)
 * Indicators stay in floating point: they are measurements, not amounts of money.
 */
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });

export type Side = "long" | "short";

export interface PositionSizeInput {
	/** Account balance in quote currency (USDT). */
	readonly balance: string;
	/** Fraction of balance to risk, e.g. "0.005" for 0.5%. */
	readonly riskFraction: string;
	readonly side: Side;
	readonly entry: string;
	readonly stop: string;
	/** Exchange quantity step, e.g. "0.001". Quantity is always rounded DOWN to it. */
	readonly quantityStep: string;
	/** Taker fee rate per side, e.g. "0.0005". Charged on entry and exit notional. */
	readonly feeRate: string;
}

export interface PositionSizeResult {
	readonly quantity: string;
	/** Loss if the stop is hit, fees included. Never above balance * riskFraction. */
	readonly lossAtStop: string;
	readonly notional: string;
}

export class RiskInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "RiskInputError";
	}
}

function dec(name: string, value: string): Decimal {
	let d: Decimal;
	try {
		d = new D(value);
	} catch {
		throw new RiskInputError(`${name}: not a number`);
	}
	if (!d.isFinite()) throw new RiskInputError(`${name}: not a finite number`);
	return d;
}

/** Hard ceiling from the constitution: never risk more than 1% on one signal. */
export const MAX_RISK_FRACTION = new D("0.01");

/**
 * Position size so that a stop-out, including entry and exit fees, loses at most
 * balance * riskFraction. Returns quantity 0 when even one step would exceed the risk.
 */
export function positionSize(input: PositionSizeInput): PositionSizeResult {
	const balance = dec("balance", input.balance);
	const risk = dec("riskFraction", input.riskFraction);
	const entry = dec("entry", input.entry);
	const stop = dec("stop", input.stop);
	const step = dec("quantityStep", input.quantityStep);
	const fee = dec("feeRate", input.feeRate);

	if (balance.lte(0)) throw new RiskInputError("balance must be > 0");
	if (risk.lte(0) || risk.gt(MAX_RISK_FRACTION)) {
		throw new RiskInputError("riskFraction must be > 0 and <= 0.01");
	}
	if (entry.lte(0) || stop.lte(0)) throw new RiskInputError("prices must be > 0");
	if (step.lte(0)) throw new RiskInputError("quantityStep must be > 0");
	if (fee.lt(0) || fee.gte("0.01")) throw new RiskInputError("feeRate must be in [0, 0.01)");
	if (input.side === "long" && !stop.lt(entry)) {
		throw new RiskInputError("long: stop must be below entry");
	}
	if (input.side === "short" && !stop.gt(entry)) {
		throw new RiskInputError("short: stop must be above entry");
	}

	const maxLoss = balance.mul(risk);
	// Loss per unit = price distance + fee on entry + fee on exit at the stop.
	const perUnit = entry.minus(stop).abs().plus(entry.mul(fee)).plus(stop.mul(fee));
	const raw = maxLoss.div(perUnit);
	const quantity = raw.div(step).floor().mul(step);
	return {
		quantity: quantity.toFixed(),
		lossAtStop: quantity.mul(perUnit).toFixed(),
		notional: quantity.mul(entry).toFixed(),
	};
}

/** Result of a trade in R (multiples of the initial risk). Fees reduce the result. */
export function resultInR(params: {
	readonly side: Side;
	readonly entry: string;
	readonly stop: string;
	readonly exit: string;
	readonly feeRate: string;
}): string {
	const entry = dec("entry", params.entry);
	const stop = dec("stop", params.stop);
	const exit = dec("exit", params.exit);
	const fee = dec("feeRate", params.feeRate);
	const risk = entry.minus(stop).abs();
	if (risk.isZero()) throw new RiskInputError("entry and stop must differ");
	const move = params.side === "long" ? exit.minus(entry) : entry.minus(exit);
	const fees = entry.mul(fee).plus(exit.mul(fee));
	return move.minus(fees).div(risk).toDecimalPlaces(6).toFixed();
}
