import { builtinModules } from "node:module";
import { defineConfig } from "vitest/config";

export default defineConfig({
	appType: "custom",
	test: {
		include: ["src/**/*.spec.ts"],
		testTimeout: 20_000,
		hookTimeout: 20_000,
		server: {
			deps: {
				inline: [/@tsed\//, "content-disposition"],
			},
		},
		coverage: {
			provider: "v8",
			include: ["src/**/*.ts"],
			exclude: ["src/**/*.spec.ts", "src/migrations/**"],
		},
	},
	build: {
		outDir: "dist",
		target: "node22",
		ssr: "src/index.ts",
		sourcemap: true,
		minify: false,
		rollupOptions: {
			external: [...builtinModules, ...builtinModules.map((m) => `node:${m}`), "better-sqlite3", "webtorrent", "pg", "pg-boss"],
			output: {
				entryFileNames: "index.js",
				format: "es",
			},
		},
	},
});
