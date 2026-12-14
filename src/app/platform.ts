import Decimal from "decimal.js";
import { z } from "zod";
import type { Costs } from "../backtest/outcome";
import { positionSize, RiskInputError, type Side } from "../core/money";

/**
 * Where the user places trades by hand. Analysis always uses Binance prices; this setting
 * changes the costs used everywhere (backtest, model, journal) and how levels and sizes are
 * shown, so the numbers match the platform the user actually trades on.
 */
export type Platform =
	| {
			readonly kind: "mt4";
			/** Broker spread for gold in USD (e.g. 0.35). Paid once per round trip. */
			readonly spread: number;
			/** Price of gold on MT4 minus the Binance price, measured by the user. */
			readonly offset: number;
			/** When the offset was measured (UTC ms), or 0 if never. */
			readonly offsetAt: number;
	  }
	| { readonly kind: "binance"; readonly feeRate: number };

export const DEFAULT_PLATFORM: Platform = { kind: "mt4", spread: 0.35, offset: 0, offsetAt: 0 };
export const PLATFORM_STORAGE_KEY = "sama.platform.v1";
/** One standard gold lot on MT4 is 100 ounces at most brokers; 0.01 lot = 1 ounce. */
export const OUNCES_PER_LOT = 100;
/** An offset older than this is shown with a warning: spot and contract prices drift. */
export const OFFSET_MAX_AGE_MS = 24 * 3_600_000;

const schema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("mt4"),
		spread: z.number().min(0).max(10),
		offset: z.number().min(-200).max(200),
		offsetAt: z.number().int().min(0),
	}),
	z.object({ kind: z.literal("binance"), feeRate: z.number().min(0).max(0.005) }),
]);

export function parsePlatform(text: string | null): Platform {
	if (text === null) return DEFAULT_PLATFORM;
	try {
		const parsed = schema.safeParse(JSON.parse(text));
		return parsed.success ? parsed.data : DEFAULT_PLATFORM;
	} catch {
		return DEFAULT_PLATFORM;
	}
}

/**
 * Costs per side in the backtest's terms. MT4: the spread is paid as half on entry and half
 * on exit. Binance: taker fee each side plus a small slippage.
 */
export function costsFor(p: Platform): Costs {
	return p.kind === "mt4"
		? { feeRate: 0, slippage: p.spread / 2 }
		: { feeRate: p.feeRate, slippage: 0.1 };
}

/** A Binance price moved to the user's MT4 price, rounded to 2 decimals. */
export function toPlatformPrice(p: Platform, binancePrice: number): string {
	const v = p.kind === "mt4" ? binancePrice + p.offset : binancePrice;
	return v.toFixed(2);
}

export function offsetIsStale(p: Platform, now: number): boolean {
	return p.kind === "mt4" && (p.offsetAt === 0 || now - p.offsetAt > OFFSET_MAX_AGE_MS);
}

export interface PlatformSize {
	/** Ounces. */
	readonly quantity: string;
	/** MT4 lots (ounces / 100), or null on Binance. */
	readonly lots: string | null;
	readonly lossAtStop: string;
	readonly notional: string;
}

/**
 * Size so that a stop-out, costs included, loses at most balance x risk.
 * MT4: whole ounces (0.01 lot), spread added to the stop distance. Binance: exchange step.
 */
export function sizeFor(
	p: Platform,
	input: {
		readonly balance: string;
		readonly riskFraction: string;
		readonly side: Side;
		readonly entry: number;
		readonly stop: number;
		/** Binance quantity step, used only when trading on Binance. */
		readonly binanceStep: string;
	},
): PlatformSize {
	if (p.kind === "binance") {
		const r = positionSize({
			balance: input.balance,
			riskFraction: input.riskFraction,
			side: input.side,
			entry: String(input.entry),
			stop: String(input.stop),
			quantityStep: input.binanceStep,
			feeRate: String(p.feeRate),
		});
		return { ...r, lots: null };
	}
	// The spread is lost on the round trip: treat it as extra distance to the stop.
	const stop = input.side === "long" ? input.stop - p.spread : input.stop + p.spread;
	if (!(stop > 0)) throw new RiskInputError("stop must stay above zero after the spread");
	const r = positionSize({
		balance: input.balance,
		riskFraction: input.riskFraction,
		side: input.side,
		entry: String(input.entry),
		stop: String(stop),
		quantityStep: "1",
		feeRate: "0",
	});
	return { ...r, lots: new Decimal(r.quantity).div(OUNCES_PER_LOT).toFixed(2) };
}
