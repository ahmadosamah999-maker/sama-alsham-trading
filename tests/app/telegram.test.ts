import { describe, expect, it } from "vitest";
import type { Signal } from "../../src/analysis/decide";
import {
	callTelegram,
	detectChatId,
	EMPTY_TELEGRAM,
	isValidChatId,
	isValidToken,
	markSent,
	parseTelegram,
	resultMessage,
	type SendFn,
	sendText,
	signalMessage,
} from "../../src/app/telegram";

const TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz0123456";
const SIG: Signal = {
	strategy: "trend_pullback",
	strategyVersion: "1.0.0",
	side: "long",
	index: 0,
	issuedAt: 0,
	reference: 4180,
	entryZone: [4175, 4185],
	stop: 4165,
	target: 4210,
	rr: 2,
	atr: 10,
	regime: "strong_uptrend",
	reasons: ["الاتجاه: ADX 30 <قوي>", "الزخم: RSI 55"],
	expiresAt: 3_600_001,
};

const json = (body: unknown, status = 200) =>
	({ status, json: async () => body }) as unknown as Response;

describe("validation and storage", () => {
	it("checks tokens and chat ids", () => {
		expect(isValidToken(TOKEN)).toBe(true);
		expect(isValidToken("123:short")).toBe(false);
		expect(isValidChatId("123456789")).toBe(true);
		expect(isValidChatId("-1001182736542")).toBe(true);
		expect(isValidChatId("@my_channel")).toBe(true);
		expect(isValidChatId("abc")).toBe(false);
	});
	it("parses stored settings safely and keeps the sent list short", () => {
		const s = { token: TOKEN, chatId: "1234", enabled: true, sent: ["a"] };
		expect(parseTelegram(JSON.stringify(s))).toEqual(s);
		expect(parseTelegram(null)).toEqual(EMPTY_TELEGRAM);
		expect(parseTelegram("{")).toEqual(EMPTY_TELEGRAM);
		expect(parseTelegram("{}")).toEqual(EMPTY_TELEGRAM);
		let t = EMPTY_TELEGRAM;
		for (let k = 0; k < 250; k++) t = markSent(t, String(k));
		t = markSent(t, "249");
		expect(t.sent).toHaveLength(200);
		expect(t.sent.at(-1)).toBe("249");
	});
});

describe("messages", () => {
	it("builds a clear signal message and escapes HTML", () => {
		const text = signalMessage({
			signal: SIG,
			timeframe: "ساعة",
			strategy: "ارتداد في اتجاه قوي",
			zone: ["4173.75", "4183.75"],
			stop: "4163.75",
			target: "4208.75",
			platform: "MT4 (معدّلة)",
			issued: "الاثنين 15:00",
			expires: "الاثنين 16:00",
		});
		expect(text.split("\n")[0]).toBe("🧪 <b>إشارة تجريبية: 🟢 شراء الذهب</b>");
		expect(text).toContain("📊 سجل هذا النوع: لا يوجد بعد (التعادل يحتاج 33% صفقات رابحة)");
		const withR = (odds: { p: number; n: number; r?: number }) =>
			signalMessage({
				signal: { ...SIG, odds },
				timeframe: "ساعة",
				strategy: "x",
				zone: ["1", "2"],
				stop: "0",
				target: "3",
				platform: "MT4",
				issued: "x",
				expires: "x",
			});
		expect(withR({ p: 0.4, n: 43, r: 0.12 })).toContain(
			"متوسط الصفقة <b>+0.12R</b> على 43 صفقة (عينة صغيرة: لا تثبت شيئاً بعد)",
		);
		expect(withR({ p: 0.4, n: 512, r: -0.05 })).toContain(
			"<b>-0.05R</b> على 512 صفقة · ⚠️ خاسر في الاختبار",
		);
		expect(withR({ p: 0.4, n: 9 })).toContain("9 صفقة سابقة، بلا متوسط محسوب");
		expect(text).not.toContain("معها");
		// Until the strategy passes on real data, every signal says it is experimental.
		expect(text).toContain("تجريبية، ليست توصية");
		expect(text).toContain("منطقة الدخول: <code>4173.75</code> – <code>4183.75</code>");
		expect(text).toContain("<code>4163.75</code>");
		expect(text).toContain("1:2.00");
		expect(text).toContain("&lt;قوي&gt;");
		expect(text).not.toContain("<قوي>");
		const short = signalMessage({
			...{ signal: { ...SIG, side: "short" as const } },
			timeframe: "5 دقائق",
			strategy: "x",
			zone: ["1", "2"],
			stop: "3",
			target: "0",
			platform: "Binance",
			issued: "a",
			expires: "b",
		});
		expect(short).toContain("🔴 بيع");
	});

	it("shows the tier, grade, reasons for and against, and the market context", () => {
		const text = signalMessage({
			signal: {
				...SIG,
				tier: "yellow",
				grade: "B",
				pattern: "قمة مزدوجة",
				factors: [
					{ key: "bias", text: "الفريمات الأكبر معك", weight: 1 },
					{ key: "session", text: "جلسة سيولة ضعيفة", weight: -1 },
					{ key: "history", text: "عينة صغيرة", weight: 0 },
				],
			},
			timeframe: "15 دقيقة",
			strategy: "نمط فني",
			zone: ["1", "2"],
			stop: "3",
			target: "0",
			platform: "MT4",
			issued: "a",
			expires: "b",
			context: ["الجلسة: لندن"],
		});
		expect(text).toContain("🔸 نمط فني · الدرجة B جيدة");
		expect(text).toContain("قمة مزدوجة");
		expect(text).toContain("<b>لماذا؟</b>\n✅ الفريمات الأكبر معك\n⚠️ جلسة سيولة ضعيفة");
		expect(text).toContain("<blockquote expandable>");
		expect(text).toContain("• عينة صغيرة");
		expect(text).toContain("الجلسة: لندن");
		expect(
			signalMessage({
				signal: { ...SIG, tier: "green" },
				timeframe: "",
				strategy: "",
				zone: ["1", "2"],
				stop: "",
				target: "",
				platform: "",
				issued: "",
				expires: "",
			}),
		).toContain("⭐ القواعد الأصلية");
	});
	it("formats results", () => {
		expect(resultMessage({ side: "long", timeframe: "ساعة", status: "ربح", r: 1.5 })).toContain(
			"✅",
		);
		expect(resultMessage({ side: "short", timeframe: "ساعة", status: "خسارة", r: -1 })).toContain(
			"<b>-1.00R</b>",
		);
	});
});

describe("callTelegram", () => {
	it("refuses a bad token before any request", async () => {
		const send: SendFn = async () => {
			throw new Error("should not run");
		};
		expect(await callTelegram(send, "bad", "getMe", {})).toEqual({
			ok: false,
			error: "رمز البوت غير صحيح",
		});
	});

	it("sends a GET request with the parameters and reads the answer", async () => {
		let url = "";
		const send: SendFn = async (u) => {
			url = u;
			return json({ ok: true, result: { message_id: 7 } });
		};
		const r = await sendText(
			send,
			{ ...EMPTY_TELEGRAM, token: TOKEN, chatId: "1234" },
			"hi <b>x</b>",
		);
		expect(r).toEqual({ ok: true, confirmed: true, result: { message_id: 7 } });
		expect(url.startsWith(`https://api.telegram.org/bot${TOKEN}/sendMessage?`)).toBe(true);
		expect(new URL(url).searchParams.get("parse_mode")).toBe("HTML");
		expect(new URL(url).searchParams.get("text")).toBe("hi <b>x</b>");
	});

	it("reports Telegram errors", async () => {
		const send: SendFn = async () => json({ ok: false, description: "Unauthorized" }, 401);
		expect(await callTelegram(send, TOKEN, "getMe", {})).toEqual({
			ok: false,
			error: "Unauthorized",
		});
		const bare: SendFn = async () => json({ ok: false }, 400);
		expect(await callTelegram(bare, TOKEN, "getMe", {})).toEqual({ ok: false, error: "HTTP 400" });
	});

	it("falls back to a fire-and-forget request when the browser blocks the answer", async () => {
		const modes: (string | undefined)[] = [];
		const send: SendFn = async (_u, init) => {
			modes.push(init?.mode);
			if (init?.mode !== "no-cors") throw new TypeError("Failed to fetch");
			return json(null);
		};
		expect(await callTelegram(send, TOKEN, "sendMessage", {})).toEqual({
			ok: true,
			confirmed: false,
		});
		expect(modes).toEqual([undefined, "no-cors"]);
	});

	it("reports a network failure", async () => {
		const send: SendFn = async () => {
			throw new TypeError("offline");
		};
		expect(await callTelegram(send, TOKEN, "getMe", {})).toEqual({ ok: false, error: "offline" });
		const odd: SendFn = async () => {
			throw "x";
		};
		expect(await callTelegram(odd, TOKEN, "getMe", {})).toEqual({ ok: false, error: "x" });
	});

	it("refuses a bad chat id", async () => {
		const send: SendFn = async () => json({ ok: true });
		expect(
			await sendText(send, { ...EMPTY_TELEGRAM, token: TOKEN, chatId: "no" }, "t"),
		).toMatchObject({ ok: false });
	});
});

describe("detectChatId", () => {
	it("finds the chat of the latest message", async () => {
		const send: SendFn = async () =>
			json({
				ok: true,
				result: [
					{ update_id: 1, message: { chat: { id: 111 } } },
					{ update_id: 2 },
					{ update_id: 3, message: { chat: { id: 222 } } },
				],
			});
		expect(await detectChatId(send, TOKEN)).toBe("222");
	});
	it("returns null when nothing can be read", async () => {
		expect(await detectChatId(async () => json({ ok: true, result: [] }), TOKEN)).toBeNull();
		expect(await detectChatId(async () => json({ ok: true, result: "x" }), TOKEN)).toBeNull();
		expect(await detectChatId(async () => json({ ok: false }), TOKEN)).toBeNull();
	});
});
