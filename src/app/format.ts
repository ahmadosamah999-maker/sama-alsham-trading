/** Display helpers. Prices keep Latin digits, as on every trading screen. */

const damascus = new Intl.DateTimeFormat("ar-SY-u-nu-latn", {
	timeZone: "Asia/Damascus",
	weekday: "short",
	day: "2-digit",
	month: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});
const damascusSec = new Intl.DateTimeFormat("ar-SY-u-nu-latn", {
	timeZone: "Asia/Damascus",
	weekday: "short",
	day: "2-digit",
	month: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hour12: false,
});
/** Damascus date and time to the second, for signals and fills. */
export const dateTimeSec = (ms: number) => damascusSec.format(new Date(ms));
const clockFmt = new Intl.DateTimeFormat("en-GB", {
	timeZone: "Asia/Damascus",
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hour12: false,
});

export const price = (x: number) => x.toFixed(2);
export const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;
export const r = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;
export const dateTime = (ms: number) => damascus.format(new Date(ms));
const shortFmt = new Intl.DateTimeFormat("en-GB", {
	timeZone: "Asia/Damascus",
	day: "2-digit",
	month: "2-digit",
	year: "2-digit",
});
export const shortDate = (ms: number) => shortFmt.format(new Date(ms));
export const clock = (ms: number) => `${clockFmt.format(new Date(ms))} دمشق`;

export function countdown(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	const m = Math.floor(s / 60);
	return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Escapes text before it is placed inside an HTML string. */
export function esc(s: string | number): string {
	return String(s).replace(
		/[&<>"']/g,
		(ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string,
	);
}

/**
 * Escapes text, then isolates every number (with its sign, %, R) and every Latin term with
 * its number (EMA21, ADX 22.0) left-to-right, so they are not reversed inside Arabic text.
 */
export function escNums(s: string): string {
	// Matched on the raw text (not the escaped one) so entities such as &lt; are never split.
	const token = /[A-Za-z]{2,}[A-Za-z0-9]*(?: \d+(?:\.\d+)?)?|[-+−]?\d+(?:[.,:]\d+)*(?:%|R| USDT)?/g;
	let out = "";
	let last = 0;
	for (const m of s.matchAll(token)) {
		out += `${esc(s.slice(last, m.index))}<span class="num">${esc(m[0])}</span>`;
		last = m.index + m[0].length;
	}
	return out + esc(s.slice(last));
}

/** Seconds with one decimal, without a confusing "-0.0". */
const stampFmt = new Intl.DateTimeFormat("en-GB", {
	timeZone: "Asia/Damascus",
	day: "2-digit",
	month: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	hourCycle: "h23",
});
/** Compact Damascus time for tables: 14/12 20:52. */
export const stamp = (ms: number) => stampFmt.format(new Date(ms)).replace(",", "");

export function seconds(ms: number): string {
	const v = Math.round(ms / 100) / 10;
	return (Object.is(v, -0) ? 0 : v).toFixed(1);
}
