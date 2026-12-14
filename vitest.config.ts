import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		environment: "node",
		include: ["tests/**/*.test.ts"],
		coverage: {
			provider: "v8",
			include: ["src/**/*.ts"],
			// The browser shell (DOM, chart, worker glue) is checked by the browser smoke test.
			exclude: [
				"src/app/main.ts",
				"src/app/chart.ts",
				"src/app/backtest.worker.ts",
				"src/app/format.ts",
			],
			thresholds: {
				// Money, indicator, strategy and backtest code must be fully exercised.
				"src/indicators/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
				"src/core/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
				"src/analysis/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
				"src/backtest/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
				"src/data/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
				"src/ml/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
				"src/learning/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
				"src/server/**.ts": { lines: 100, branches: 90, functions: 100, statements: 100 },
				"src/app/**.ts": { lines: 100, branches: 90, functions: 100, statements: 100 },
			},
		},
	},
});
