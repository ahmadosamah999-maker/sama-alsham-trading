import type { Timeframe } from "../core/types";

export const TF_AR: Record<Timeframe, string> = {
	"5m": "5 دقائق",
	"15m": "15 دقيقة",
	"1h": "ساعة",
};

export const STRATEGY_AR = {
	trend_pullback: "ارتداد في اتجاه قوي",
	mean_reversion: "ارتداد من حد Bollinger",
	pattern: "نمط فني",
	breakout: "اختراق مع وقف متحرك",
	day_setup: "فرصة ذهبية من مستويات اليوم",
} as const;

export const STATUS_AR = {
	win: "وصلت الهدف",
	loss: "ضربت وقف الخسارة",
	expired: "انتهت مدتها",
} as const;
