import {
	CandlestickSeries,
	ColorType,
	createChart,
	type IChartApi,
	type IPriceLine,
	type ISeriesApi,
	LineSeries,
	LineStyle,
	type UTCTimestamp,
} from "lightweight-charts";
import type { Signal } from "../analysis/decide";
import type { Features } from "../analysis/features";

const VISIBLE_BARS = 160;
const sec = (ms: number) => Math.floor(ms / 1000) as UTCTimestamp;

const timeFmt = new Intl.DateTimeFormat("ar-SY-u-nu-latn", {
	timeZone: "Asia/Damascus",
	day: "2-digit",
	month: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

/** Candles with EMA21/50/200 and the signal's levels as price lines. */
export class GoldChart {
	private readonly chart: IChartApi;
	private readonly candles: ISeriesApi<"Candlestick">;
	private readonly lines: ISeriesApi<"Line">[];
	private priceLines: IPriceLine[] = [];

	constructor(container: HTMLElement) {
		this.chart = createChart(container, {
			autoSize: true,
			layout: {
				background: { type: ColorType.Solid, color: "#15241c" },
				textColor: "#9fb0a5",
				fontFamily: "IBM Plex Sans Arabic, system-ui, sans-serif",
			},
			grid: { vertLines: { color: "#1c2e23" }, horzLines: { color: "#1c2e23" } },
			rightPriceScale: { borderColor: "#24382c" },
			timeScale: { borderColor: "#24382c", timeVisible: true, secondsVisible: false },
			localization: {
				timeFormatter: (t: number) => timeFmt.format(new Date(t * 1000)),
				priceFormatter: (p: number) => p.toFixed(2),
			},
		});
		this.candles = this.chart.addSeries(CandlestickSeries, {
			upColor: "#2fbf71",
			downColor: "#ef5b5b",
			borderVisible: false,
			wickUpColor: "#2fbf71",
			wickDownColor: "#ef5b5b",
		});
		this.lines = ["#6fb7ff", "#d9a92b", "#c58cff"].map((color) =>
			this.chart.addSeries(LineSeries, {
				color,
				lineWidth: 2,
				priceLineVisible: false,
				lastValueVisible: false,
				crosshairMarkerVisible: false,
			}),
		);
	}

	setData(f: Features): void {
		const bars = f.candles;
		this.candles.setData(
			bars.map((c) => ({
				time: sec(c.openTime),
				open: c.open,
				high: c.high,
				low: c.low,
				close: c.close,
			})),
		);
		const series = [f.ema21, f.ema50, f.ema200];
		this.lines.forEach((line, k) => {
			const values = series[k] ?? [];
			const data: { time: UTCTimestamp; value: number }[] = [];
			values.forEach((v, i) => {
				const c = bars[i];
				if (v !== null && c !== undefined) data.push({ time: sec(c.openTime), value: v });
			});
			line.setData(data);
		});
		const n = bars.length;
		if (n > 0) {
			this.chart
				.timeScale()
				.setVisibleLogicalRange({ from: Math.max(0, n - VISIBLE_BARS), to: n + 3 });
		}
	}

	setSignal(signal: Signal | null, levels?: { stop: string; target: string }): void {
		for (const p of this.priceLines) this.candles.removePriceLine(p);
		this.priceLines = [];
		if (signal === null) return;
		const add = (price: number, color: string, title: string) =>
			this.priceLines.push(
				this.candles.createPriceLine({
					price,
					color,
					lineWidth: 2,
					lineStyle: LineStyle.Dashed,
					axisLabelVisible: true,
					title,
				}),
			);
		add(signal.reference, "#f3d27a", "دخول");
		add(Number(levels?.stop ?? signal.stop), "#ef5b5b", "وقف");
		add(Number(levels?.target ?? signal.target), "#2fbf71", "هدف");
	}
}
