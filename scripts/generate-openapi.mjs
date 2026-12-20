import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PlatformFastify } from "@tsed/platform-fastify";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://flixer:flixer@postgres:5432/flixer";

const { Server } = await import("../dist/server.js");
const platform = await PlatformFastify.bootstrap(Server);
try {
	const spec = platform.app.raw.swagger?.() ?? {
		openapi: "3.1.0",
		info: { title: "Flixer Fetcher API", version: "0.1.0" },
		paths: {},
	};
	writeFileSync(resolve("packages/flixer-fetcher-client/openapi.json"), JSON.stringify(spec, null, 2));
} finally {
	await platform.stop();
}
