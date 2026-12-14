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
 * Escapes text, then isolates every number (with its sign, %, R) left-to-right so a value
 * such as -0.55R is not reversed inside Arabic text.
 */
export function escNums(s: string): string {
	return esc(s).replace(
		/[-+−]?\d+(?:[.,:]\d+)*(?:%|R| USDT)?/g,
		(m) => `<span class="num">${m}</span>`,
	);
}

/** Seconds with one decimal, without a confusing "-0.0". */
export function seconds(ms: number): string {
	const v = Math.round(ms / 100) / 10;
	return (Object.is(v, -0) ? 0 : v).toFixed(1);
}
