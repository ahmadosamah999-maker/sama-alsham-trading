import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { positionSize, RiskInputError, resultInR } from "../../src/core/money";

const base = {
	balance: "1000",
	riskFraction: "0.005",
	side: "long" as const,
	entry: "4180",
	stop: "4170",
	quantityStep: "0.001",
	feeRate: "0.0005",
};

describe("positionSize", () => {
	it("sizes so a stop-out with fees loses no more than the risk budget", () => {
		// budget = 5 USDT ; per unit = 10 + 4180*0.0005 + 4170*0.0005 = 14.175
		// raw = 0.35273... -> floor to 0.352
		const r = positionSize(base);
		expect(r.quantity).toBe("0.352");
		expect(r.lossAtStop).toBe("4.9896");
		expect(new Decimal(r.lossAtStop).lte(5)).toBe(true);
		expect(r.notional).toBe("1471.36");
	});

	it("works for shorts", () => {
		const r = positionSize({ ...base, side: "short", stop: "4190" });
		// per unit = 10 + 2.09 + 2.095 = 14.185 -> 5/14.185 = 0.35248... -> 0.352
		expect(r.quantity).toBe("0.352");
	});

	it("returns zero when one step already exceeds the budget", () => {
		expect(positionSize({ ...base, balance: "1", quantityStep: "1" }).quantity).toBe("0");
	});

	it("never risks more than the budget over many random inputs", () => {
		let seed = 1;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		for (let i = 0; i < 2000; i++) {
			const entry = (1000 + rand() * 5000).toFixed(2);
			const dist = (0.5 + rand() * 50).toFixed(2);
			const long = rand() > 0.5;
			const stop = new Decimal(entry)[long ? "minus" : "plus"](dist).toFixed();
			const input = {
				balance: (50 + rand() * 100000).toFixed(2),
				riskFraction: "0.005",
				side: long ? ("long" as const) : ("short" as const),
				entry,
				stop,
				quantityStep: "0.001",
				feeRate: "0.0005",
			};
			const r = positionSize(input);
			const budget = new Decimal(input.balance).mul("0.005");
			expect(new Decimal(r.lossAtStop).lte(budget)).toBe(true);
		}
	});

	it("refuses unsafe or invalid input", () => {
		const bad: Array<Partial<typeof base>> = [
			{ riskFraction: "0.02" },
			{ riskFraction: "0" },
			{ balance: "0" },
			{ stop: "4190" },
			{ entry: "-1" },
			{ quantityStep: "0" },
			{ feeRate: "0.05" },
			{ feeRate: "-0.001" },
			{ balance: "abc" },
			{ balance: "Infinity" },
		];
		for (const b of bad) {
			expect(() => positionSize({ ...base, ...b })).toThrow(RiskInputError);
		}
		expect(() => positionSize({ ...base, side: "short", stop: "4170" })).toThrow(RiskInputError);
	});
});

describe("resultInR", () => {
	it("measures the result in multiples of risk, after fees", () => {
		// long 4180 -> 4195, risk 10: move 15, fees 2.09 + 2.0975 = 4.1875 -> 1.08125 R
		expect(
			resultInR({ side: "long", entry: "4180", stop: "4170", exit: "4195", feeRate: "0.0005" }),
		).toBe("1.08125");
		expect(
			resultInR({ side: "short", entry: "4180", stop: "4190", exit: "4190", feeRate: "0" }),
		).toBe("-1");
	});
	it("rejects zero risk", () => {
		expect(() =>
			resultInR({ side: "long", entry: "1", stop: "1", exit: "2", feeRate: "0" }),
		).toThrow(RiskInputError);
	});
});
