import { Controller, Inject } from "@tsed/di";
import { NotFound } from "@tsed/exceptions";
import { BodyParams, PathParams, QueryParams } from "@tsed/platform-params";
import { Delete, Enum, Get, Patch, Post } from "@tsed/schema";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { BlocklistItem } from "../../entities/blocklistItem.entity.js";
import { NamingConfig } from "../../entities/namingConfig.entity.js";
import { ReleaseHistory } from "../../entities/releaseHistory.entity.js";
import { RootFolder, type MediaDomain } from "../../entities/rootFolder.entity.js";

@Controller("/api/v1/settings")
export class SettingsController {
	constructor(@Inject(FetcherDataSource) private readonly ds: FetcherDataSource) {}

	@Get("/root-folders")
	async listRootFolders(@QueryParams("mediaType") @Enum("movie", "series", "music", "book") mediaType?: MediaDomain) {
		const repo = this.ds.getRepository(RootFolder);
		return mediaType ? repo.findBy({ mediaType }) : repo.find();
	}

	@Post("/root-folders")
	async createRootFolder(@BodyParams() body: Partial<RootFolder>) {
		const repo = this.ds.getRepository(RootFolder);
		return repo.save(repo.create(body));
	}

	@Delete("/root-folders/:id")
	async deleteRootFolder(@PathParams("id") id: string) {
		const res = await this.ds.getRepository(RootFolder).delete({ id });
		if ((res.affected ?? 0) === 0) throw new NotFound(`Root folder '${id}' not found`);
		return { deleted: true, id };
	}

	@Get("/naming")
	async listNaming() {
		return this.ds.getRepository(NamingConfig).find();
	}

	@Patch("/naming/:mediaType")
	async updateNaming(
		@PathParams("mediaType") @Enum("movie", "series", "music", "book") mediaType: MediaDomain,
		@BodyParams() body: Partial<NamingConfig>,
	) {
		const repo = this.ds.getRepository(NamingConfig);
		const existing = await repo.findOneBy({ mediaType });
		if (!existing) throw new NotFound(`Naming config for '${mediaType}' not found`);
		Object.assign(existing, body);
		return repo.save(existing);
	}

	@Get("/history")
	async listHistory(@QueryParams("limit") limit = 100) {
		return this.ds.getRepository(ReleaseHistory).find({
			order: { createdAt: "DESC" },
			take: Math.min(Number(limit) || 100, 500),
		});
	}

	@Get("/blocklist")
	async listBlocklist() {
		return this.ds.getRepository(BlocklistItem).find({ order: { createdAt: "DESC" } });
	}

	@Delete("/blocklist/:id")
	async removeBlocklist(@PathParams("id") id: string) {
		const res = await this.ds.getRepository(BlocklistItem).delete({ id });
		if ((res.affected ?? 0) === 0) throw new NotFound(`Blocklist item '${id}' not found`);
		return { deleted: true, id };
	}
}
