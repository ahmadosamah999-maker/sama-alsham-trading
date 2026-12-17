import { describe, expect, it } from "vitest";
import { successOdds } from "../../src/analysis/pattern-prior";

describe("the record of a signal family", () => {
	it("gives the average result per trade over the research years and the broker's recent record", () => {
		expect(successOdds(null)).toBeNull();
		// 512 research trades at -0.05R: shown as -0.05R, not as a chance of success.
		expect(successOdds([512, 194, -0.05])).toMatchObject({ n: 512, r: -0.05 });
		// 40 research trades at +0.2R and 10 recent at -0.3R: (8 - 3) / 50 = +0.1R.
		const both = successOdds([40, 18, 0.2], { trades: 10, wins: 3, expectancyR: -0.3 });
		expect(both?.n).toBe(50);
		expect(both?.r).toBeCloseTo(0.1);
		expect(successOdds(null, { trades: 4, wins: 2 })).toMatchObject({ n: 4, r: 0 });
	});
});
