import { describe, expect, it, vi } from "vitest";

// The broker's daily break, forced on: a signal must be turned into "no trade".
vi.mock("../../src/analysis/session", async (orig) => ({
	...(await orig<typeof import("../../src/analysis/session")>()),
	isBrokerBreak: () => true,
}));

import { PARAMS_V1 } from "../../src/analysis/params";
import { buildSnapshot } from "../../src/app/snapshot";
import type { Candle } from "../../src/core/types";
import { syntheticCandles } from "../fixtures/synthetic";

describe("buildSnapshot during the broker's daily break", () => {
	it("never issues a signal", () => {
		const all = syntheticCandles(2000, 5, Date.UTC(2026, 10, 2));
		let checked = 0;
		for (let n = 1600; n < all.length && checked < 400; n++, checked++) {
			const c = all.slice(0, n);
			const s = buildSnapshot(c, "1h", PARAMS_V1, 0, (c.at(-1) as Candle).closeTime + 61_000);
			expect(s.decision.kind).toBe("no_trade");
			if (s.decision.kind === "no_trade" && s.decision.reason.includes("توقف الذهب اليومي")) return;
		}
		throw new Error("no signal found to block");
	});
});
