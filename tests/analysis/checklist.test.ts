import { describe, expect, it } from "vitest";
import { checklistAt } from "../../src/analysis/checklist";
import { decideAt } from "../../src/analysis/decide";
import { PARAMS_V1 as P } from "../../src/analysis/params";
import { DOWNTREND, I, RANGE_HIGH, RANGE_LOW, type Scene, scene, UPTREND } from "./helpers";

const check = (s: Scene) => {
	const c = checklistAt(scene(s), I, P);
	if (c === null) throw new Error("checklist missing");
	return c;
};
const allOk = (s: Scene) => check(s).groups.every((g) => g.items.every((x) => x.ok));

describe("checklistAt", () => {
	it("shows every condition met when the rules give a signal", () => {
		for (const s of [UPTREND, DOWNTREND, RANGE_LOW]) {
			expect(decideAt(scene(s), I, P).kind).toBe("signal");
		}
		expect(allOk(UPTREND)).toBe(true);
		expect(allOk(DOWNTREND)).toBe(true);
		expect(check(UPTREND).groups[1]?.title).toBe("شراء مع الاتجاه");
		expect(check(DOWNTREND).groups[1]?.title).toBe("بيع مع الاتجاه");
	});

	it("names the missing condition and the price we wait for", () => {
		const s = { ...UPTREND, bar: { open: 4010, high: 4015, low: 4008, close: 4012 } };
		const pull = check(s).groups[1]?.items.find((x) => x.label.startsWith("ارتداد"));
		expect(pull?.ok).toBe(false);
		expect(pull?.detail).toContain("4003.00"); // EMA21 4000 + 0.3 x ATR 10
		const h4 = check({ ...UPTREND, h4: null }).groups[1]?.items.find((x) =>
			x.label.includes("الإطار"),
		);
		expect(h4).toMatchObject({ ok: false, detail: "غير متاح بعد" });
		const flat = check({ ...UPTREND, h4: "flat" }).groups[1]?.items.find((x) =>
			x.label.includes("الإطار"),
		);
		expect(flat?.detail).toContain("مستوٍ");
		const down = check({ ...DOWNTREND, h4: "up" }).groups[1]?.items.find((x) =>
			x.label.includes("الإطار"),
		);
		expect(down?.detail).toContain("صاعد");
	});

	it("shows both range setups in a ranging market", () => {
		const low = check(RANGE_LOW);
		expect(low.regime).toBe("ranging");
		expect(low.groups.map((g) => g.title)).toEqual([
			"حالة السوق",
			"شراء من القاع (سوق عرضي)",
			"بيع من القمة (سوق عرضي)",
		]);
		expect(low.groups[1]?.items.every((x) => x.ok)).toBe(true);
		expect(low.groups[2]?.items.filter((x) => !x.ok).length).toBeGreaterThan(0);
		expect(check(RANGE_HIGH).groups[2]?.items.every((x) => x.ok)).toBe(true);
	});

	it("explains the unclear zone between the ADX thresholds", () => {
		const c = check({ ...UPTREND, adx: 22 });
		expect(c.regime).toBe("unclear");
		expect(c.groups[0]?.items[3]?.ok).toBe(false);
		expect(c.groups[1]?.items[0]?.detail).toContain("22.0");
	});

	it("flags volatility and the weekend", () => {
		const v = check({ ...UPTREND, atrPct: 0.99 });
		expect(v.groups[0]?.items[2]?.ok).toBe(false);
		const w = check({ ...UPTREND, openTime: Date.UTC(2026, 11, 12, 10) });
		expect(w.groups[0]?.items[0]?.ok).toBe(false);
	});

	it("adds the news condition when asked", () => {
		const ev = { at: 0, kind: "cpi" as const, title: "التضخم الأمريكي (CPI)" };
		const blocked = checklistAt(scene(UPTREND), I, P, { event: ev });
		expect(blocked?.groups[0]?.items[2]).toMatchObject({
			ok: false,
			detail: expect.stringContaining("CPI"),
		});
		const clear = checklistAt(scene(UPTREND), I, P, { event: null });
		expect(clear?.groups[0]?.items[2]?.ok).toBe(true);
		expect(checklistAt(scene(UPTREND), I, P)?.groups[0]?.items).toHaveLength(4);
	});

	it("flags the broker's daily gold break", () => {
		// The bar closes at 22:00 UTC on a December Tuesday = 17:00 New York.
		const b = check({ ...UPTREND, openTime: Date.UTC(2026, 11, 15, 21) });
		expect(b.groups[0]?.items[1]).toMatchObject({
			label: "ليست ساعة توقف الوسيط اليومية",
			ok: false,
		});
		expect(check(UPTREND).groups[0]?.items[1]?.ok).toBe(true);
	});

	it("is null while indicators warm up", () => {
		expect(checklistAt(scene({ ...UPTREND, adx: null }), I, P)).toBeNull();
		const f = scene(UPTREND);
		expect(checklistAt({ ...f, ema21: f.ema21.map(() => null) }, I, P)).toBeNull();
		expect(checklistAt({ ...f, bbLower: f.bbLower.map(() => null) }, I, P)).toBeNull();
	});
});
