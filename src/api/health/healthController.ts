import { Controller, Inject } from "@tsed/di";
import { ServiceUnavailable } from "@tsed/exceptions";
import { Get } from "@tsed/schema";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";

@Controller("/")
export class HealthController {
	constructor(@Inject(FetcherDataSource) private readonly ds: FetcherDataSource) {}

	@Get("/healthz")
	healthz() {
		return { status: "ok", service: "flixer-fetcher" };
	}

	@Get("/readyz")
	readyz() {
		if (!this.ds.isInitialized) {
			throw new ServiceUnavailable("Database is not initialized");
		}
		return { status: "ready", service: "flixer-fetcher" };
	}
}
