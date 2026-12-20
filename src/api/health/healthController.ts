import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Controller, Inject } from "@tsed/di";
import { ServiceUnavailable } from "@tsed/exceptions";
import { Get } from "@tsed/schema";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";

function resolvePackageVersion(): string {
	const envVersion = process.env.APP_VERSION?.trim() || process.env.FETCHER_VERSION?.trim();
	if (envVersion) return envVersion;
	try {
		const raw = readFileSync(resolve(process.cwd(), "package.json"), "utf8");
		const parsed = JSON.parse(raw) as { version?: string };
		if (typeof parsed.version === "string" && parsed.version.trim()) return parsed.version.trim();
	} catch {
		// fall back to default
	}
	return "0.1.0";
}

const APP_VERSION = resolvePackageVersion();

@Controller("/")
export class HealthController {
	constructor(@Inject(FetcherDataSource) private readonly ds: FetcherDataSource) {}

	@Get("/healthz")
	healthz() {
		return { status: "ok", service: "flixer-fetcher", version: APP_VERSION };
	}

	@Get("/readyz")
	readyz() {
		if (!this.ds.isInitialized) {
			throw new ServiceUnavailable("Database is not initialized");
		}
		return { status: "ready", service: "flixer-fetcher" };
	}
}
