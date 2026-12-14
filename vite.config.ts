import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		environment: "node",
		include: ["tests/**/*.test.ts"],
		coverage: {
			provider: "v8",
			include: ["src/**/*.ts"],
			thresholds: {
				// Money and indicator code must be fully exercised.
				"src/indicators/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
				"src/core/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
				"src/analysis/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
				"src/backtest/**.ts": { lines: 100, branches: 95, functions: 100, statements: 100 },
			},
		},
	},
});
