import { describe, expect, it } from "vitest";
import { extremeIdea, moveIdea, PRACTICE } from "../../src/analysis/practice";
import type { Candle } from "../../src/core/types";

const M15 = 15 * 60_000;
const T0 = Date.UTC(2026, 11, 16, 6);
const bar = (k: number, open: number, high: number, low: number, close: number): Candle => ({
	openTime: T0 + k * M15,
	closeTime: T0 + (k + 1) * M15 - 1,
	open,
	high,
	low,
	close,
	volume: 1,
});

describe("🧪 practice ideas: a clear move", () => {
	it("suggests selling with a 10$ drop within the hour, stop above the last two candles", () => {
		const c = [
			bar(0, 3687, 3688, 3682, 3683),
			bar(1, 3683, 3684, 3678, 3679),
			bar(2, 3679, 3680, 3672, 3673),
			bar(3, 3673, 3674, 3668, 3669),
		];
		const idea = moveIdea(c, 3, M15);
		expect(idea).toMatchObject({ kind: "move", from: 3688, move: 19 });
		// Stop: highest of the last two candles (3680) + 1 = 12$ above; target 1.5R; two hours.
		expect(idea?.signal).toMatchObject({ side: "short", stop: 3681, target: 3651, maxBars: 8 });
		expect(idea?.signal.entryZone).toEqual([3667, 3671]);
		expect(idea?.signal.strategyVersion).toBe("practice-move");
	});

	it("suggests buying with a rise, stop below the last two candles", () => {
		const c = [
			bar(0, 3650, 3651, 3649, 3650),
			bar(1, 3650, 3655, 3649.5, 3655),
			bar(2, 3655, 3658, 3656, 3657.5),
			bar(3, 3657.5, 3661, 3657, 3660.5),
		];
		const idea = moveIdea(c, 3, M15);
		expect(idea?.signal).toMatchObject({ side: "long", stop: 3655, target: 3668.75 });
	});

	it("stays quiet on small moves, against the candle, with a stop too wide, or too early", () => {
		const calm = [
			bar(0, 3650, 3652, 3648, 3651),
			bar(1, 3651, 3653, 3649, 3650),
			bar(2, 3650, 3654, 3649, 3652),
			bar(3, 3652, 3655, 3650, 3651),
		];
		expect(moveIdea(calm, 3, M15)).toBeNull();
		expect(moveIdea(calm, 1, M15)).toBeNull();
		// Down 12$ but the last candle closed up: no idea.
		const bounce = [
			bar(0, 3680, 3681, 3675, 3676),
			bar(1, 3676, 3677, 3670, 3671),
			bar(2, 3671, 3672, 3666, 3667),
			bar(3, 3667, 3670, 3666, 3669),
		];
		expect(moveIdea(bounce, 3, M15)).toBeNull();
		// A 30$ candle: the stop would be more than 15$ away.
		const crash = [
			bar(0, 3700, 3701, 3699, 3700),
			bar(1, 3700, 3701, 3699, 3700),
			bar(2, 3700, 3701, 3699, 3700),
			bar(3, 3700, 3701, 3670, 3671),
		];
		expect(moveIdea(crash, 3, M15)).toBeNull();
		const spike = [
			bar(0, 3640, 3641, 3639, 3640),
			bar(1, 3640, 3641, 3639, 3640),
			bar(2, 3640, 3641, 3639, 3640),
			bar(3, 3640, 3671, 3639, 3670),
		];
		expect(moveIdea(spike, 3, M15)).toBeNull();
		expect(PRACTICE.moveUsd).toBe(10);
		// A stop closer than 4$ is widened to 4$.
		const tight = [
			bar(0, 3650, 3650.5, 3649, 3650),
			bar(1, 3650, 3654, 3649.5, 3653),
			bar(2, 3657.6, 3658.7, 3657.5, 3658.6),
			bar(3, 3658.6, 3661, 3658.5, 3660),
		];
		expect(moveIdea(tight, 3, M15)?.signal).toMatchObject({
			side: "long",
			stop: 3656,
			target: 3666,
		});
	});
});

describe("🧪 practice ideas: a rejected day extreme", () => {
	it("suggests selling after a touch of today's high rejected by a long upper wick", () => {
		const c = [bar(0, 3690, 3698, 3689, 3691)];
		const idea = extremeIdea(c, 0, 3698.5, 3650, M15);
		expect(idea).toMatchObject({ kind: "extreme", from: 3698, move: 7 });
		expect(idea?.signal).toMatchObject({ side: "short", stop: 3699, target: 3679 });
	});

	it("suggests buying after a rejected touch of today's low", () => {
		const c = [bar(0, 3660, 3661, 3652, 3659)];
		expect(extremeIdea(c, 0, 3700, 3652, M15)?.signal.side).toBe("long");
	});

	it("needs both the touch and the wick", () => {
		expect(extremeIdea([bar(0, 3690, 3698, 3689, 3697)], 0, 3698, 3650, M15)).toBeNull();
		expect(extremeIdea([bar(0, 3690, 3694, 3689, 3690.5)], 0, 3698, 3650, M15)).toBeNull();
		expect(extremeIdea([bar(0, 3690, 3690, 3690, 3690)], 0, 3690, 3690, M15)).toBeNull();
		// Touch and wick, but a 30$ candle: stop too wide.
		expect(extremeIdea([bar(0, 3672, 3702, 3670, 3673)], 0, 3702, 3600, M15)).toBeNull();
		expect(extremeIdea([bar(0, 3698, 3700, 3632, 3699)], 0, 3800, 3632, M15)).toBeNull();
	});
});
