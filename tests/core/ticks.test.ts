import { describe, expect, it } from "vitest";
import { roundSignalLevels, roundToTick } from "../../src/core/ticks";

describe("roundToTick", () => {
	it("rounds in the requested direction without float noise", () => {
		expect(roundToTick(4182.456, "0.01", "down")).toBe("4182.45");
		expect(roundToTick(4182.451, "0.01", "up")).toBe("4182.46");
		expect(roundToTick(4182.45, "0.01", "up")).toBe("4182.45");
		expect(roundToTick(0.1 + 0.2, "0.1", "down")).toBe("0.3");
		expect(roundToTick(4182.7, "0.5", "down")).toBe("4182.5");
	});
	it("rejects bad input", () => {
		expect(() => roundToTick(1, "0", "down")).toThrow(RangeError);
		expect(() => roundToTick(Number.NaN, "0.01", "down")).toThrow(RangeError);
	});
});

describe("roundSignalLevels", () => {
	it("never makes a long look better: stop down, target down, zone inward", () => {
		expect(
			roundSignalLevels(
				"long",
				{ stop: 3990.004, target: 4035.009, zone: [4000.001, 4009.999] },
				"0.01",
			),
		).toEqual({
			stop: "3990.00",
			target: "4035.00",
			zone: ["4000.01", "4009.99"],
		});
	});
	it("never makes a short look better: stop up, target up", () => {
		expect(
			roundSignalLevels("short", { stop: 4010.001, target: 3965.001, zone: [3990, 4000] }, "0.01"),
		).toEqual({
			stop: "4010.01",
			target: "3965.01",
			zone: ["3990.00", "4000.00"],
		});
	});
});
