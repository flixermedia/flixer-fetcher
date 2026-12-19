import { Controller, Inject } from "@tsed/di";
import { NotFound } from "@tsed/exceptions";
import { BodyParams, PathParams } from "@tsed/platform-params";
import { Enum, Get, Patch, Post } from "@tsed/schema";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { HuntarrService } from "../../engine/huntarr/huntarrService.js";
import { HuntConfig } from "../../entities/huntConfig.entity.js";
import type { MediaDomain } from "../../entities/rootFolder.entity.js";

@Controller("/api/v1/hunting")
export class HuntingController {
	constructor(
		@Inject(FetcherDataSource) private readonly ds: FetcherDataSource,
		@Inject(HuntarrService) private readonly huntarr: HuntarrService,
	) {}

	@Get("/configs")
	async listConfigs() {
		return this.ds.getRepository(HuntConfig).find();
	}

	@Patch("/configs/:mediaType")
	async updateConfig(
		@PathParams("mediaType") @Enum("movie", "series", "music", "book") mediaType: MediaDomain,
		@BodyParams() body: Partial<HuntConfig>,
	) {
		const repo = this.ds.getRepository(HuntConfig);
		const existing = await repo.findOneBy({ mediaType });
		if (!existing) throw new NotFound(`Hunt config for '${mediaType}' not found`);
		Object.assign(existing, body);
		return repo.save(existing);
	}

	@Post("/run")
	async triggerRun(@BodyParams() body: { mode?: "missing" | "upgrade"; mediaType?: MediaDomain }) {
		return this.huntarr.runCycle(body?.mode ?? "missing", body?.mediaType);
	}
}
