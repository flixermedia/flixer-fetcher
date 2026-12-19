import { Controller, Inject } from "@tsed/di";
import { NotFound } from "@tsed/exceptions";
import { BodyParams, PathParams, QueryParams } from "@tsed/platform-params";
import { Res } from "@tsed/platform-http";
import { Delete, Enum, Get, Patch, Post } from "@tsed/schema";
import type { FastifyReply } from "fastify";
import { IndexerService } from "../../engine/indexers/indexerService.js";
import { buildTorznabXml } from "../../engine/indexers/torznabClient.js";
import type { Indexer } from "../../entities/indexer.entity.js";
import type { MediaDomain } from "../../entities/rootFolder.entity.js";

@Controller("/api/v1/indexers")
export class IndexersController {
	constructor(@Inject(IndexerService) private readonly indexers: IndexerService) {}

	@Get("/")
	async list() {
		return this.indexers.list();
	}

	@Get("/definitions")
	definitions() {
		return this.indexers.getAvailableDefinitions();
	}

	@Post("/")
	async create(@BodyParams() body: Partial<Indexer>) {
		return this.indexers.create(body);
	}

	@Patch("/:id")
	async update(@PathParams("id") id: string, @BodyParams() body: Partial<Indexer>) {
		const updated = await this.indexers.update(id, body);
		if (!updated) throw new NotFound(`Indexer '${id}' not found`);
		return updated;
	}

	@Delete("/:id")
	async remove(@PathParams("id") id: string) {
		const ok = await this.indexers.remove(id);
		if (!ok) throw new NotFound(`Indexer '${id}' not found`);
		return { deleted: true, id };
	}

	@Post("/:id/test")
	async test(@PathParams("id") id: string) {
		return this.indexers.testIndexer(id);
	}

	@Get("/search")
	async search(
		@QueryParams("q") q = "",
		@QueryParams("mediaType") @Enum("movie", "series", "music", "book") mediaType: MediaDomain = "movie",
		@QueryParams("limit") limit?: number,
	) {
		return this.indexers.search({ query: q, mediaType, limit }, "interactive");
	}

	@Get("/:id/torznab")
	async torznabProxy(
		@PathParams("id") id: string,
		@QueryParams("q") q = "",
		@QueryParams("t") type = "search",
		@Res() reply: FastifyReply,
	) {
		const indexer = await this.indexers.getById(id);
		if (!indexer) throw new NotFound(`Indexer '${id}' not found`);
		const mediaType: MediaDomain =
			type === "tvsearch" ? "series" : type === "music" ? "music" : type === "book" ? "book" : "movie";
		const results = await this.indexers.querySingleIndexer(indexer, { mediaType, query: q });
		const xml = buildTorznabXml(results, indexer.name);
		return reply.type("application/xml").send(xml);
	}
}
