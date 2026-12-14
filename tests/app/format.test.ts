import { describe, expect, it } from "vitest";
import {
	countdown,
	esc,
	escNums,
	pct,
	price,
	r,
	seconds,
	shortDate,
	stamp,
} from "../../src/app/format";

describe("format", () => {
	it("escapes HTML", () => {
		expect(esc(`<b a="1">'&'</b>`)).toBe("&lt;b a=&quot;1&quot;&gt;&#39;&amp;&#39;&lt;/b&gt;");
	});
	it("isolates signed numbers so they are not reversed in Arabic text", () => {
		expect(escNums("التوقع -0.556R لكل صفقة")).toBe(
			'التوقع <span class="num">-0.556R</span> لكل صفقة',
		);
		expect(escNums("6.9% (الحد 15%)")).toBe(
			'<span class="num">6.9%</span> (الحد <span class="num">15%</span>)',
		);
		expect(escNums("<x>")).toBe("&lt;x&gt;");
		expect(escNums("44 صفقة (المطلوب 300 على الأقل)")).toBe(
			'<span class="num">44</span> صفقة (المطلوب <span class="num">300</span> على الأقل)',
		);
		expect(escNums("قيمة 12.5 USDT")).toBe('قيمة <span class="num">12.5 USDT</span>');
		// Latin terms keep their number on the same side (not "21EMA").
		expect(escNums("ارتداد إلى EMA21 بعد")).toBe('ارتداد إلى <span class="num">EMA21</span> بعد');
		expect(escNums("ADX 22.0: اتجاه")).toBe('<span class="num">ADX 22.0</span>: اتجاه');
		expect(stamp(Date.UTC(2026, 11, 14, 17, 52))).toBe("14/12 20:52");
	});
	it("formats values", () => {
		expect(price(4182.456)).toBe("4182.46");
		expect(pct(0.4567)).toBe("45.7%");
		expect(r(1.5)).toBe("+1.50R");
		expect(r(-1)).toBe("-1.00R");
		expect(countdown(125_900)).toBe("02:05");
		expect(countdown(-5)).toBe("00:00");
		expect(seconds(-40)).toBe("0.0");
		expect(seconds(1530)).toBe("1.5");
		expect(shortDate(Date.UTC(2026, 0, 15, 4))).toBe("15/01/26");
	});
});
