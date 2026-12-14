import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import {
	costsFor,
	DEFAULT_PLATFORM,
	offsetIsStale,
	parsePlatform,
	sizeFor,
	toPlatformPrice,
} from "../../src/app/platform";
import { RiskInputError } from "../../src/core/money";

const MT4 = { kind: "mt4" as const, spread: 0.4, offset: -1.25, offsetAt: 1000 };
const BIN = { kind: "binance" as const, feeRate: 0.0005 };

describe("platform", () => {
	it("turns the platform into backtest costs", () => {
		expect(costsFor(MT4)).toEqual({ feeRate: 0, slippage: 0.2 });
		expect(costsFor(BIN)).toEqual({ feeRate: 0.0005, slippage: 0.1 });
	});

	it("moves Binance prices to MT4 prices", () => {
		expect(toPlatformPrice(MT4, 4182.5)).toBe("4181.25");
		expect(toPlatformPrice(BIN, 4182.5)).toBe("4182.50");
	});

	it("warns when the MT4 offset is missing or old", () => {
		expect(offsetIsStale(DEFAULT_PLATFORM, 5)).toBe(true);
		expect(offsetIsStale(MT4, 1000 + 3_600_000)).toBe(false);
		expect(offsetIsStale(MT4, 1000 + 25 * 3_600_000)).toBe(true);
		expect(offsetIsStale(BIN, 0)).toBe(false);
	});

	it("sizes MT4 trades in whole ounces with the spread counted as risk", () => {
		// budget 1000 x 0.5% = 5 ; distance 10 + spread 0.4 = 10.4 per ounce -> 0 oz (0.48 rounds down)
		const small = sizeFor(MT4, {
			balance: "1000",
			riskFraction: "0.005",
			side: "long",
			entry: 4180,
			stop: 4170,
			binanceStep: "0.001",
		});
		expect(small).toMatchObject({ quantity: "0", lots: "0.00" });
		// budget 50000 x 0.5% = 250 ; 250 / 10.4 = 24.03 -> 24 oz = 0.24 lot ; loss 249.6
		const r = sizeFor(MT4, {
			balance: "50000",
			riskFraction: "0.005",
			side: "short",
			entry: 4180,
			stop: 4190,
			binanceStep: "0.001",
		});
		expect(r).toMatchObject({ quantity: "24", lots: "0.24", lossAtStop: "249.6" });
		expect(new Decimal(r.lossAtStop).lte(250)).toBe(true);
	});

	it("sizes Binance trades with the exchange step", () => {
		const r = sizeFor(BIN, {
			balance: "1000",
			riskFraction: "0.005",
			side: "long",
			entry: 4180,
			stop: 4170,
			binanceStep: "0.001",
		});
		expect(r).toMatchObject({ quantity: "0.352", lots: null });
	});

	it("refuses a stop that the spread pushes below zero", () => {
		expect(() =>
			sizeFor(
				{ ...MT4, spread: 5 },
				{
					balance: "1000",
					riskFraction: "0.005",
					side: "long",
					entry: 6,
					stop: 3,
					binanceStep: "1",
				},
			),
		).toThrow(RiskInputError);
	});

	it("reads stored settings and falls back to safe defaults", () => {
		expect(parsePlatform(JSON.stringify(MT4))).toEqual(MT4);
		expect(parsePlatform(JSON.stringify(BIN))).toEqual(BIN);
		expect(parsePlatform(null)).toEqual(DEFAULT_PLATFORM);
		expect(parsePlatform("{")).toEqual(DEFAULT_PLATFORM);
		expect(parsePlatform(JSON.stringify({ kind: "binance", feeRate: 0.5 }))).toEqual(
			DEFAULT_PLATFORM,
		);
	});
});
