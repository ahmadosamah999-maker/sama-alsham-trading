// Bundles the always-on sender for Supabase Edge (Deno). Libraries are loaded by Deno from
// npm at the exact versions pinned in package.json, so the server runs the same code as the page.
import { readFileSync } from "node:fs";
import { build } from "esbuild";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const pinned = (name) => `npm:${name}@${pkg.dependencies[name]}`;

for (const name of ["edge", "research"])
	await build({
		entryPoints: [`server/${name}.ts`],
		bundle: true,
		format: "esm",
		platform: "neutral",
		target: "es2022",
		outfile: `server/dist/${name}.js`,
		plugins: [
			{
				name: "deno-npm",
				setup(b) {
					b.onResolve({ filter: /^(zod|decimal\.js)$/ }, (a) => ({
						path: pinned(a.path),
						external: true,
					}));
				},
			},
		],
	});
