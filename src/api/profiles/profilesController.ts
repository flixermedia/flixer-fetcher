import { Controller, Inject } from "@tsed/di";
import { NotFound } from "@tsed/exceptions";
import { BodyParams, PathParams, QueryParams } from "@tsed/platform-params";
import { Delete, Enum, Get, Patch, Post } from "@tsed/schema";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { CustomFormat, type CustomFormatSpec } from "../../entities/customFormat.entity.js";
import { QualityProfile } from "../../entities/qualityProfile.entity.js";
import { ReleaseProfile } from "../../entities/releaseProfile.entity.js";
import type { MediaDomain } from "../../entities/rootFolder.entity.js";

@Controller("/api/v1/profiles")
export class ProfilesController {
	constructor(@Inject(FetcherDataSource) private readonly ds: FetcherDataSource) {}

	@Get("/")
	async listProfiles(@QueryParams("mediaType") @Enum("movie", "series", "music", "book") mediaType?: MediaDomain) {
		const repo = this.ds.getRepository(QualityProfile);
		return mediaType ? repo.findBy({ mediaType }) : repo.find();
	}

	@Post("/")
	async createProfile(@BodyParams() body: Partial<QualityProfile>) {
		const repo = this.ds.getRepository(QualityProfile);
		return repo.save(repo.create(body));
	}

	@Patch("/:id")
	async updateProfile(@PathParams("id") id: string, @BodyParams() body: Partial<QualityProfile>) {
		const repo = this.ds.getRepository(QualityProfile);
		const existing = await repo.findOneBy({ id });
		if (!existing) throw new NotFound(`Quality profile '${id}' not found`);
		Object.assign(existing, body);
		return repo.save(existing);
	}

	@Delete("/:id")
	async deleteProfile(@PathParams("id") id: string) {
		const res = await this.ds.getRepository(QualityProfile).delete({ id });
		if ((res.affected ?? 0) === 0) throw new NotFound(`Quality profile '${id}' not found`);
		return { deleted: true, id };
	}

	@Get("/custom-formats")
	async listCustomFormats(@QueryParams("mediaType") @Enum("movie", "series", "music", "book") mediaType?: MediaDomain) {
		const repo = this.ds.getRepository(CustomFormat);
		return mediaType ? repo.findBy({ mediaType }) : repo.find();
	}

	@Post("/custom-formats")
	async createCustomFormat(@BodyParams() body: Partial<CustomFormat>) {
		const repo = this.ds.getRepository(CustomFormat);
		return repo.save(repo.create(body));
	}

	@Post("/custom-formats/import-trash")
	async importTrashFormat(
		@BodyParams()
		body: {
			mediaType?: MediaDomain;
			name: string;
			includeCustomFormatWhenRenaming?: boolean;
			specifications: CustomFormatSpec[];
		},
	) {
		const repo = this.ds.getRepository(CustomFormat);
		return repo.save(
			repo.create({
				name: body.name,
				mediaType: body.mediaType ?? "movie",
				includeWhenRenaming: Boolean(body.includeCustomFormatWhenRenaming),
				specifications: body.specifications ?? [],
			}),
		);
	}

	@Delete("/custom-formats/:id")
	async deleteCustomFormat(@PathParams("id") id: string) {
		const res = await this.ds.getRepository(CustomFormat).delete({ id });
		if ((res.affected ?? 0) === 0) throw new NotFound(`Custom format '${id}' not found`);
		return { deleted: true, id };
	}

	@Get("/release-profiles")
	async listReleaseProfiles(@QueryParams("mediaType") @Enum("movie", "series", "music", "book") mediaType?: MediaDomain) {
		const repo = this.ds.getRepository(ReleaseProfile);
		return mediaType ? repo.findBy({ mediaType }) : repo.find();
	}

	@Post("/release-profiles")
	async createReleaseProfile(@BodyParams() body: Partial<ReleaseProfile>) {
		const repo = this.ds.getRepository(ReleaseProfile);
		return repo.save(repo.create(body));
	}

	@Patch("/release-profiles/:id")
	async updateReleaseProfile(@PathParams("id") id: string, @BodyParams() body: Partial<ReleaseProfile>) {
		const repo = this.ds.getRepository(ReleaseProfile);
		const existing = await repo.findOneBy({ id });
		if (!existing) throw new NotFound(`Release profile '${id}' not found`);
		Object.assign(existing, body);
		return repo.save(existing);
	}

	@Delete("/release-profiles/:id")
	async deleteReleaseProfile(@PathParams("id") id: string) {
		const res = await this.ds.getRepository(ReleaseProfile).delete({ id });
		if ((res.affected ?? 0) === 0) throw new NotFound(`Release profile '${id}' not found`);
		return { deleted: true, id };
	}
}
