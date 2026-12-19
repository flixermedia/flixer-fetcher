import { PlatformFastify } from "@tsed/platform-fastify";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("Flixer Fetcher HTTP API", () => {
	let platform: Awaited<ReturnType<typeof PlatformFastify.bootstrap>>;
	let fastify: FastifyInstance;

	beforeAll(async () => {
		process.env.NODE_ENV = "test";
		process.env.SQLITE_PATH = ":memory:";
		const { Server } = await import("../server.js");
		platform = await PlatformFastify.bootstrap(Server, {
			httpPort: false,
			httpsPort: false,
		});
		fastify = platform.app.rawApp as unknown as FastifyInstance;
		await fastify.ready();
	});

	afterAll(async () => {
		if (platform) {
			await platform.stop();
		}
	});

	it("returns 200 on /healthz and /readyz", async () => {
		const health = await fastify.inject({ method: "GET", url: "/healthz" });
		expect(health.statusCode).toBe(200);
		expect(health.json()).toEqual({ status: "ok", service: "flixer-fetcher" });

		const ready = await fastify.inject({ method: "GET", url: "/readyz" });
		expect(ready.statusCode).toBe(200);
		expect(ready.json()).toEqual({ status: "ready", service: "flixer-fetcher" });
	});

	it("creates and lists tracked media, profiles, and hunting configs", async () => {
		const profilesRes = await fastify.inject({ method: "GET", url: "/api/v1/profiles" });
		expect(profilesRes.statusCode).toBe(200);
		expect(profilesRes.json().length).toBeGreaterThanOrEqual(4);

		const created = await fastify.inject({
			method: "POST",
			url: "/api/v1/media",
			payload: {
				mediaType: "movie",
				title: "Interstellar",
				year: 2014,
				externalIds: { tmdbId: 157336, imdbId: "tt0816692" },
			},
		});
		expect(created.statusCode).toBe(200);
		const media = created.json();
		expect(media.title).toBe("Interstellar");

		const listRes = await fastify.inject({ method: "GET", url: "/api/v1/media?mediaType=movie" });
		expect(listRes.statusCode).toBe(200);
		expect(listRes.json().some((m: { id: string }) => m.id === media.id)).toBe(true);

		const huntConfigs = await fastify.inject({ method: "GET", url: "/api/v1/hunting/configs" });
		expect(huntConfigs.statusCode).toBe(200);
		expect(huntConfigs.json()).toHaveLength(4);

		const defsRes = await fastify.inject({ method: "GET", url: "/api/v1/indexers/definitions" });
		expect(defsRes.statusCode).toBe(200);
		expect(defsRes.json().length).toBeGreaterThanOrEqual(13);
	});
});
