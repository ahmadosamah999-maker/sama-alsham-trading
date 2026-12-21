import type { DeepDay, Rate } from "../analysis/deep-day";
import * as fmt from "../app/format";
import { wilson } from "../backtest/stats";
import type { Candle } from "../core/types";
import { type AiName, type AiResult, type AiVote, marketBrief } from "./ai";
import type { AskTf, MarketContext } from "./candle-analysis";

/**
 * 👥 Sama's council (docs/DECISIONS.md 4.18, 4.21): like a trading desk, each member sees a
 * DIFFERENT part of the market, so their opinions are not one opinion repeated:
 * - 📈 trend (AI): the 4-hour and daily candles and the 200-day average;
 * - ⚡ now (AI): the 5- and 15-minute candles;
 * - 💵 macro (AI): the dollar, silver, the high-impact news ahead and the hourly reading;
 * - 📊 stat (no AI): the broker's own past days (analysis/deep-day.ts), only with an edge;
 * - 🪤 liquidity (no AI): a break of yesterday's or Asia's high/low that came back inside;
 * - 😈 devil (AI, no vote): the strongest case against the council's majority;
 * - 🛡️ risk: FIXED RULES, with a veto; 👔 chief: one decision, answering the devil.
 * Every member votes each hour on the next candle; the votes are scored. After 30 scored votes
 * a vote weighs its hit rate; after 100, a member clearly below half is expelled.
 */

export type AiMember = "trend" | "now" | "macro";
export type RuleMember = "stat" | "liquidity";
export type Member = AiMember | RuleMember;
export const AI_MEMBERS: ReadonlyArray<AiMember> = ["trend", "now", "macro"];
export const RULE_MEMBERS: ReadonlyArray<RuleMember> = ["stat", "liquidity"];
export const MEMBERS: ReadonlyArray<Member> = [...AI_MEMBERS, ...RULE_MEMBERS];

export const MEMBER_LABEL: Record<Member, string> = {
	trend: "📈 محلل الاتجاه",
	now: "⚡ محلل اللحظة",
	macro: "💵 محلل الدولار والفضة",
	stat: "📊 الإحصائي",
	liquidity: "🪤 محلل السيولة",
};

export const MEMBER: Record<
	AiMember,
	{
		readonly label: string;
		readonly ai: AiName;
		readonly tfs: ReadonlyArray<AskTf>;
		readonly role: string;
	}
> = {
	trend: {
		label: MEMBER_LABEL.trend,
		ai: "groq",
		tfs: ["4h", "1d"],
		role: "أنت محلل الاتجاه الكبير في فريق تداول الذهب. ترى فقط فريمي 4 ساعات واليوم ومتوسط 200 يوم. أجب: إلى أين يذهب السوق الكبير، وما المستوى الذي يغيّر رأيك؟",
	},
	now: {
		label: MEMBER_LABEL.now,
		ai: "groq",
		tfs: ["5m", "15m"],
		role: "أنت محلل اللحظة في فريق تداول الذهب. ترى فقط فريمي 5 دقائق و15 دقيقة. أجب: ماذا يحدث الآن، وهل الحركة ممتدة أو تتعب، وما المستوى الأقرب المهم؟",
	},
	macro: {
		label: MEMBER_LABEL.macro,
		ai: "groq",
		tfs: ["1h"],
		role: "أنت محلل الدولار والفضة في فريق تداول الذهب. ترى قوة الدولار، وحركة الفضة (تسبق الذهب أحياناً)، والأخبار القوية القادمة، وقراءة فريم الساعة. أجب: هل يدعم الدولار والفضة والأخبار صعود الذهب أم نزوله اليوم، وهل يوجد خبر قد يقلب السوق؟",
	},
};

/** The part of the market one member sees. */
export function memberBrief(
	m: AiMember,
	sets: Partial<Record<AskTf, ReadonlyArray<Candle>>>,
	price: number,
	context: MarketContext,
): string | null {
	const only = (tfs: ReadonlyArray<AskTf>) =>
		Object.fromEntries(tfs.map((tf) => [tf, sets[tf] ?? []])) as Partial<
			Record<AskTf, ReadonlyArray<Candle>>
		>;
	if (m === "trend") return marketBrief(only(MEMBER.trend.tfs), price, { daily: context.daily });
	if (m === "now") return marketBrief(only(MEMBER.now.tfs), price, {});
	const brief = marketBrief(only(MEMBER.macro.tfs), price, {
		usd: context.usd,
		events: context.events,
		now: context.now,
	});
	const ag = context.silver;
	return brief && ag
		? `${brief}\nالفضة: ${ag.changePct >= 0 ? "+" : ""}${ag.changePct.toFixed(2)}% في آخر ${ag.hours} ساعة.`
		: brief;
}

const votesLine = (tfs: ReadonlyArray<AskTf>) => `VOTES ${tfs.map((tf) => `${tf}:up`).join(" ")}`;

/** A member's full answer: three short lines, then its vote line. */
export function memberRules(m: AiMember): string {
	return [
		MEMBER[m].role,
		"حلّل الأرقام المعطاة فقط، ولا تخترع شيئاً. لا نسب احتمال ولا وعود. عربية بسيطة.",
		"اكتب ثلاثة أسطر قصيرة على الأكثر، بلا Markdown، ثم سطراً أخيراً بالإنجليزية بهذا الشكل (up أو down أو flat للشمعة القادمة):",
		votesLine(MEMBER[m].tfs),
	].join("\n");
}

/** A member's silent hourly vote: the vote line only. */
export function memberVoteRules(m: AiMember): string {
	return [
		MEMBER[m].role,
		"لكل فريم: هل ستغلق الشمعة القادمة أعلى من افتتاحها (up) أم أدنى (down)؟ بلا رأي: flat.",
		"أجب بسطر واحد فقط بالإنجليزية بهذا الشكل بالضبط، دون أي كلمة أخرى:",
		votesLine(MEMBER[m].tfs),
	].join("\n");
}

export interface RiskFacts {
	readonly feedFresh: boolean;
	readonly weekend: boolean;
	readonly spread: number;
	/** The usual 15-minute candle size (ATR), to judge the spread against. */
	readonly atr15: number | null;
	readonly guard: string | null;
	readonly newsSoon: string | null;
	readonly shock: boolean;
	readonly openTrades: number;
}

/** 🛡️ The risk manager: fixed rules, no AI. Any reason is a veto (the decision is "wait"). */
export function riskCheck(f: RiskFacts): { readonly veto: boolean; readonly lines: string[] } {
	const why: string[] = [];
	if (!f.feedFresh) why.push("الأسعار لا تصل من MT4 الآن: لا قرار على أسعار قديمة.");
	if (f.weekend) why.push("السوق يغلق أو في استراحته.");
	if (f.guard) why.push(`حماية الحساب: ${f.guard}`);
	if (f.newsSoon) why.push(`خبر قوي خلال ساعتين: ${f.newsSoon}.`);
	if (f.shock) why.push("حركة مفاجئة قبل قليل: انتظر هدوء السوق.");
	if (f.atr15 !== null && f.spread > 0.25 * f.atr15)
		why.push(
			`السبريد ${f.spread.toFixed(2)}$ كبير مقارنة بحركة الشمعة المعتادة (${f.atr15.toFixed(2)}$).`,
		);
	const ok = [`السبريد ${f.spread.toFixed(2)}$`, `صفقات مفتوحة: ${f.openTrades}`].join(" · ");
	return why.length
		? {
				veto: true,
				lines: ["⛔️ <b>اعتراض</b>: لا تدخل الآن.", ...why.map((w) => `• ${fmt.esc(w)}`), ok],
			}
		: { veto: false, lines: ["✅ لا اعتراض من القواعد.", ok] };
}

/** A member's measured record: hit rate on its scored votes. */
export function memberRecord(
	votes: ReadonlyArray<AiVote>,
	m: Member,
): { readonly n: number; readonly p: number } {
	const done = votes.filter((v) => v.ai === m && typeof v.hit === "boolean");
	return { n: done.length, p: done.length ? done.filter((v) => v.hit).length / done.length : 0.5 };
}

/** A vote's weight: its measured hit rate after 30 scored votes, an even 0.5 before. */
export function memberWeight(votes: ReadonlyArray<AiVote>, m: Member): number {
	const r = memberRecord(votes, m);
	return r.n >= 30 ? r.p : 0.5;
}

/** Expelled: 100 scored votes or more, and the 95% interval of its hit rate wholly below half. */
export function isExpelled(votes: ReadonlyArray<AiVote>, m: Member): boolean {
	const r = memberRecord(votes, m);
	return r.n >= 100 && (wilson(Math.round(r.p * r.n), r.n)[1] as number) < 0.5;
}

/** The members still sitting. */
export const activeMembers = (votes: ReadonlyArray<AiVote>): Member[] =>
	MEMBERS.filter((m) => !isExpelled(votes, m));

export const expelledText = (m: Member, votes: ReadonlyArray<AiVote>) =>
	`🚪 <b>استُبعد ${MEMBER_LABEL[m]} من المجلس</b>: ${recordText(memberRecord(votes, m))}، وهذا أقل من النصف بوضوح. لم يعد صوته يُحسب.`;

export const recordText = (r: { n: number; p: number }) =>
	r.n < 30 ? `سجل قليل (${r.n} رأياً)` : `أصاب ${Math.round(r.p * 100)}% من ${r.n} رأياً`;

/** The edge a count shows: "yes" (clearly above half), "no" (clearly below), or none. */
function edgeOf(r: Rate): "yes" | "no" | null {
	if (r.n < 30) return null;
	const [lo, hi] = wilson(r.hits, r.n) as [number, number];
	return lo > 0.5 ? "yes" : hi < 0.5 ? "no" : null;
}

export interface RuleVote {
	readonly dir: "up" | "down";
	readonly why: string;
}

/**
 * 📊 The statistician: for each break that happened today (Asia's high/low, yesterday's
 * high/low), what the broker's past days say: the break held (vote its way) or failed (vote
 * against). Votes only with a clear edge, and only when all its edges agree.
 */
export function statVote(d: DeepDay | null): RuleVote | null {
	if (!d) return null;
	const found: Array<{ dir: "up" | "down"; why: string }> = [];
	const check = (r: Rate, way: "up" | "down", what: string) => {
		const e = edgeOf(r);
		if (!e) return;
		const pct = Math.round((100 * r.hits) / r.n);
		found.push(
			e === "yes"
				? { dir: way, why: `${what}: صمد الكسر حتى الإغلاق في ${pct}% من ${r.n} يوماً` }
				: {
						dir: way === "up" ? "down" : "up",
						why: `${what}: فشل الكسر في ${100 - pct}% من ${r.n} يوماً`,
					},
		);
	};
	const b = d.asiaBreak;
	if (b?.up && !b.down) check(d.asiaUpHeld, "up", "كُسرت قمة آسيا");
	if (b?.down && !b.up) check(d.asiaDownHeld, "down", "كُسر قاع آسيا");
	if (d.prevHigh !== null && d.prevLow !== null) {
		if (d.high > d.prevHigh && d.low >= d.prevLow) check(d.prevUpHeld, "up", "كُسرت قمة أمس");
		if (d.low < d.prevLow && d.high <= d.prevHigh) check(d.prevDownHeld, "down", "كُسر قاع أمس");
	}
	const first = found[0];
	if (!first || found.some((f) => f.dir !== first.dir)) return null;
	return { dir: first.dir, why: found.map((f) => f.why).join("؛ ") };
}

/**
 * 🪤 The liquidity reader: a break of yesterday's high or low, or of Asia's, that came back
 * inside is a trap for late traders: it votes the other way. Nothing else.
 */
export function liquidityVote(d: DeepDay | null): RuleVote | null {
	if (!d) return null;
	if (d.sweep === "up") return { dir: "down", why: "كُسرت قمة أمس ثم عاد السعر تحتها" };
	if (d.sweep === "down") return { dir: "up", why: "كُسر قاع أمس ثم عاد السعر فوقه" };
	const b = d.asiaBreak;
	if (b?.up && !b.down && d.asiaHigh !== null && d.price < d.asiaHigh)
		return { dir: "down", why: "كُسرت قمة آسيا ثم عاد السعر داخل نطاقها" };
	if (b?.down && !b.up && d.asiaLow !== null && d.price > d.asiaLow)
		return { dir: "up", why: "كُسر قاع آسيا ثم عاد السعر داخل نطاقها" };
	return null;
}

export const ruleVotes = (d: DeepDay | null): Record<RuleMember, RuleVote | null> => ({
	stat: statVote(d),
	liquidity: liquidityVote(d),
});

/** 😈 The devil's advocate: the strongest case against the council's majority, no vote. */
export const DEVIL_RULES = [
	"أنت «محامي الشيطان» في فريق تداول الذهب. مهمتك الوحيدة: أقوى سبب يجعل رأي الأغلبية المذكور خطأ الآن.",
	"اعتمد فقط على الأرقام المعطاة، ولا تخترع شيئاً. لا نسب احتمال.",
	"سطران أو ثلاثة بالعربية البسيطة، بلا Markdown، وسطر أخير: «يتغير رأيي إذا: …» بمستوى سعر من الأرقام.",
].join("\n");

export function devilBrief(majority: string, market: string): string {
	return [`رأي الأغلبية الآن: ${majority}`, "", market].join("\n");
}

/** 👔 The chief's instructions. */
export const CHIEF_RULES = [
	"أنت رئيس فريق تداول الذهب. أمامك آراء المحللين (يرى كل منهم جزءاً مختلفاً من السوق)، وحكم الإحصائي ومحلل السيولة (قواعد ثابتة)، واعتراض محامي الشيطان، وحكم مدير المخاطر، وسجل أداء كل عضو.",
	"إذا اعترض مدير المخاطر فالقرار انتظار مهما قال الأعضاء.",
	"أعطِ وزناً أكبر لمن سجله أفضل من 50% على 30 رأياً أو أكثر، وتجاهل سجل أقل من ذلك.",
	"لا نسب احتمال، ولا وعود، ولا «ادخل الآن». عربية بسيطة، بلا Markdown، أقل من 800 حرف، بهذا الشكل:",
	"القرار: 🟢 ميل للصعود، أو 🔴 ميل للنزول، أو ⏳ انتظار.",
	"السبب: سطران.",
	"الرد على محامي الشيطان: سطر.",
	"ما الذي يغيّر القرار: سطر بمستوى سعر من الآراء.",
].join("\n");

export interface MemberAnswer {
	readonly member: AiMember;
	readonly result: AiResult;
}

type Risk = { readonly veto: boolean; readonly lines: ReadonlyArray<string> };

export interface CouncilExtras {
	readonly rules?: Partial<Record<RuleMember, RuleVote | null>> | undefined;
	readonly devil?: AiResult | undefined;
}

const ruleLine = (v: RuleVote | null | undefined) =>
	v ? `${v.dir === "up" ? "صاعد" : "نازل"}: ${v.why}` : "لا رأي: لا أفضلية واضحة الآن.";

/** What the chief reads: each member's text and record, the devil, and the risk verdict. */
export function chiefBrief(
	answers: ReadonlyArray<MemberAnswer>,
	risk: Risk,
	votes: ReadonlyArray<AiVote>,
	extras: CouncilExtras = {},
): string {
	return [
		...answers.map(
			(a) =>
				`${MEMBER_LABEL[a.member]} (${recordText(memberRecord(votes, a.member))}):\n${a.result.ok ? a.result.text : "لم يرد."}`,
		),
		...Object.entries(extras.rules ?? {}).map(
			([m, v]) =>
				`${MEMBER_LABEL[m as RuleMember]} (${recordText(memberRecord(votes, m as RuleMember))}): ${ruleLine(v)}`,
		),
		...(extras.devil?.ok ? [`😈 محامي الشيطان:\n${extras.devil.text}`] : []),
		`🛡️ مدير المخاطر: ${risk.veto ? "اعتراض" : "لا اعتراض"}. ${risk.lines.slice(1).join(" ")}`.replace(
			/<[^>]+>/g,
			"",
		),
	].join("\n\n");
}

const DIR_AR = { up: "🟢 صاعد", down: "🔴 نازل", flat: "⚪ لا رأي" } as const;

/** A member's lean from its vote line: the most common direction among its timeframes. */
export function leanOf(text: string): "up" | "down" | "flat" {
	const ups = (text.match(/:\s*up\b/gi) ?? []).length;
	const downs = (text.match(/:\s*down\b/gi) ?? []).length;
	return ups > downs ? "up" : downs > ups ? "down" : "flat";
}

const stripVotes = (text: string) => text.replace(/VOTES[^\n]*/gi, "").trim();

/** Weighted agreement: each lean weighs its member's record (memberWeight). */
function agreement(
	leans: ReadonlyArray<{ readonly m: Member; readonly lean: "up" | "down" | "flat" }>,
	votes: ReadonlyArray<AiVote>,
): { readonly side: "up" | "down" | null; readonly pct: number; readonly count: number } {
	let wUp = 0;
	let wDown = 0;
	let wAll = 0;
	for (const { m, lean } of leans) {
		const w = memberWeight(votes, m);
		wAll += w;
		if (lean === "up") wUp += w;
		if (lean === "down") wDown += w;
	}
	const side = wUp > wDown ? "up" : wDown > wUp ? "down" : null;
	const count = leans.filter((l) => l.lean === side).length;
	return {
		side,
		pct: side && wAll > 0 ? Math.round((100 * Math.max(wUp, wDown)) / wAll) : 0,
		count,
	};
}

/** 👥 The council's message in Telegram. */
export function councilText(
	answers: ReadonlyArray<MemberAnswer>,
	risk: Risk,
	chief: AiResult,
	votes: ReadonlyArray<AiVote>,
	extras: CouncilExtras = {},
): string {
	const lines = ["👥 <b>مجلس سما</b>", ""];
	const leans: Array<{ m: Member; lean: "up" | "down" | "flat" }> = [];
	for (const a of answers) {
		const rec = recordText(memberRecord(votes, a.member));
		const lean = a.result.ok ? leanOf(a.result.text) : "flat";
		leans.push({ m: a.member, lean });
		lines.push(
			`<b>${MEMBER_LABEL[a.member]}</b> · ${a.result.ok ? DIR_AR[lean] : "⚠️ لم يرد"} · <i>${fmt.esc(rec)}</i>`,
			a.result.ok ? fmt.esc(stripVotes(a.result.text).slice(0, 600)) : "",
			"",
		);
	}
	for (const [m, v] of Object.entries(extras.rules ?? {}) as Array<[RuleMember, RuleVote | null]>) {
		const lean = v ? v.dir : "flat";
		leans.push({ m, lean });
		lines.push(
			`<b>${MEMBER_LABEL[m]}</b> (قواعد ثابتة) · ${DIR_AR[lean]} · <i>${fmt.esc(recordText(memberRecord(votes, m)))}</i>`,
			fmt.esc(v ? v.why : "لا أفضلية واضحة في تاريخ وسيطك الآن، فلا يصوّت."),
			"",
		);
	}
	if (extras.devil)
		lines.push(
			"<b>😈 محامي الشيطان</b> (لا يصوّت)",
			extras.devil.ok ? fmt.esc(extras.devil.text.slice(0, 500)) : "⚠️ لم يرد.",
			"",
		);
	lines.push("<b>🛡️ مدير المخاطر</b> (قواعد ثابتة)", ...risk.lines, "");
	const up = leans.filter((l) => l.lean === "up").length;
	const down = leans.filter((l) => l.lean === "down").length;
	const ag = agreement(leans, votes);
	lines.push(
		`🗳 التصويت: ${up} صاعد · ${down} نازل · ${leans.length - up - down} بلا رأي`,
		ag.side
			? `↳ اتفاق موزون بالأداء: ${ag.pct}% على ${ag.side === "up" ? "الصعود" : "النزول"}`
			: "↳ لا اتفاق",
	);
	lines.push(
		"",
		"<b>👔 الرئيس</b>",
		risk.veto
			? "القرار: ⏳ انتظار، لأن مدير المخاطر اعترض."
			: chief.ok
				? fmt.esc(stripVotes(chief.text).slice(0, 900))
				: "⚠️ الرئيس لم يرد الآن. اقرأ آراء الأعضاء أعلاه.",
		"",
		"<i>آراء مبنية على أرقام النظام، تُقاس نتائجها في /board، وليست توصية.</i>",
	);
	return lines.filter((l, i, all) => !(l === "" && all[i - 1] === "")).join("\n");
}

/** Each sitting member's lean in its latest batch (within 2 hours). */
export function latestLeans(
	votes: ReadonlyArray<AiVote>,
	now: number,
): {
	readonly at: number;
	readonly leans: Array<{ m: Member; lean: "up" | "down" | "flat" }>;
} | null {
	const sitting = activeMembers(votes);
	const fresh = votes.filter(
		(v) => v.at <= now && now - v.at < 2 * 3_600_000 && sitting.includes(v.ai as Member),
	);
	if (!fresh.length) return null;
	const at = Math.max(...fresh.map((v) => v.at));
	const leans: Array<{ m: Member; lean: "up" | "down" | "flat" }> = [];
	for (const m of sitting) {
		const mine = fresh.filter((v) => v.ai === m && v.at === at);
		if (!mine.length) continue;
		const u = mine.filter((v) => v.dir === "up").length;
		const d = mine.filter((v) => v.dir === "down").length;
		leans.push({ m, lean: u > d ? "up" : d > u ? "down" : "flat" });
	}
	return { at, leans };
}

/** The weighted majority of the latest batch, or null without one (filters.ts uses it). */
export function weightedMajority(votes: ReadonlyArray<AiVote>, now: number): "up" | "down" | null {
	const l = latestLeans(votes, now);
	if (!l) return null;
	const ag = agreement(l.leans, votes);
	return ag.side && ag.pct > 50 ? ag.side : null;
}

/**
 * 👥 The council's latest hourly votes in one line, added to every analysis the bot sends:
 * each member's lean, its measured hit rate, and how much of the council agrees, each vote
 * weighed by its member's record. The percentages are counts, never a "chance of rising".
 */
export function councilLine(votes: ReadonlyArray<AiVote>, now: number): string[] {
	const l = latestLeans(votes, now);
	if (!l) return [];
	const parts = l.leans.map(({ m, lean }) => {
		const rec = memberRecord(votes, m);
		return `${MEMBER_LABEL[m].split(" ")[0]} ${DIR_AR[lean]}${rec.n >= 30 ? ` (أصاب ${Math.round(rec.p * 100)}%)` : ""}`;
	});
	const ag = agreement(l.leans, votes);
	return [
		`👥 <b>المجلس</b> (${fmt.esc(fmt.clock(l.at))}): ${parts.join(" · ")}`,
		ag.side
			? `↳ اتفاق ${ag.pct}% على ال${ag.side === "up" ? "صعود" : "نزول"} (${ag.count} من ${l.leans.length})`
			: "↳ المجلس منقسم: لا اتفاق",
	];
}
