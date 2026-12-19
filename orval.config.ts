import { defineConfig } from "orval";

export default defineConfig({
	flixerFetcher: {
		input: {
			target: "./packages/flixer-fetcher-client/openapi.json",
		},
		output: {
			target: "./packages/flixer-fetcher-client/src/generated.ts",
			client: "axios",
			mode: "single",
			schemas: false,
			clean: false,
		},
	},
});
