import { Controller, Inject } from "@tsed/di";
import { NotFound } from "@tsed/exceptions";
import { BodyParams, PathParams, QueryParams } from "@tsed/platform-params";
import { Delete, Enum, Get, Patch, Post } from "@tsed/schema";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { CustomFormat } from "../../entities/customFormat.entity.js";
import { QualityProfile } from "../../entities/qualityProfile.entity.js";
import type { MediaDomain } from "../../entities/rootFolder.entity.js";
import { TrackedAlbum } from "../../entities/trackedAlbum.entity.js";
import { TrackedBook } from "../../entities/trackedBook.entity.js";
import { TrackedEpisode } from "../../entities/trackedEpisode.entity.js";
import { TrackedMedia, type ExternalMediaIds } from "../../entities/trackedMedia.entity.js";
import { IndexerService } from "../../engine/indexers/indexerService.js";
import { rankScoredReleases, scoreRelease } from "../../engine/scoring/releaseScorer.js";

export interface CreateTrackedMediaInput {
	mediaType: MediaDomain;
	title: string;
	year?: number | null;
	externalIds?: ExternalMediaIds;
	monitored?: boolean;
	qualityProfileId?: string | null;
	rootFolderId?: string | null;
	tags?: string[];
	episodes?: Array<{ seasonNumber: number; episodeNumber: number; title: string; airDate?: string | null; monitored?: boolean }>;
	albums?: Array<{ title: string; releaseGroupId?: string | null; releaseDate?: string | null; monitored?: boolean }>;
	books?: Array<{ title: string; openlibraryId?: string | null; releaseDate?: string | null; isAudiobook?: boolean; monitored?: boolean }>;
}

@Controller("/api/v1/media")
export class MediaController {
	constructor(
		@Inject(FetcherDataSource) private readonly ds: FetcherDataSource,
		@Inject(IndexerService) private readonly indexers: IndexerService,
	) {}

	@Get("/")
	async list(@QueryParams("mediaType") @Enum("movie", "series", "music", "book") mediaType?: MediaDomain) {
		const repo = this.ds.getRepository(TrackedMedia);
		return mediaType ? repo.findBy({ mediaType }) : repo.find({ order: { addedAt: "DESC" } });
	}

	@Get("/:id")
	async getById(@PathParams("id") id: string) {
		const media = await this.ds.getRepository(TrackedMedia).findOneBy({ id });
		if (!media) throw new NotFound(`Tracked media '${id}' not found`);
		const episodes = media.mediaType === "series" ? await this.ds.getRepository(TrackedEpisode).findBy({ mediaId: id }) : [];
		const albums = media.mediaType === "music" ? await this.ds.getRepository(TrackedAlbum).findBy({ mediaId: id }) : [];
		const books = media.mediaType === "book" ? await this.ds.getRepository(TrackedBook).findBy({ mediaId: id }) : [];
		return { media, episodes, albums, books };
	}

	@Post("/")
	async create(@BodyParams() body: CreateTrackedMediaInput) {
		const repo = this.ds.getRepository(TrackedMedia);
		const media = await repo.save(
			repo.create({
				mediaType: body.mediaType,
				title: body.title,
				sortTitle: body.title.replace(/^(the|a|an)\s+/i, "").trim(),
				year: body.year ?? null,
				externalIds: body.externalIds ?? {},
				monitored: body.monitored ?? true,
				qualityProfileId: body.qualityProfileId ?? null,
				rootFolderId: body.rootFolderId ?? null,
				tags: body.tags ?? [],
			}),
		);

		if (body.mediaType === "series" && body.episodes?.length) {
			const epRepo = this.ds.getRepository(TrackedEpisode);
			await epRepo.save(body.episodes.map((ep) => epRepo.create({ ...ep, mediaId: media.id })));
		}
		if (body.mediaType === "music" && body.albums?.length) {
			const albRepo = this.ds.getRepository(TrackedAlbum);
			await albRepo.save(body.albums.map((alb) => albRepo.create({ ...alb, mediaId: media.id })));
		}
		if (body.mediaType === "book" && body.books?.length) {
			const bookRepo = this.ds.getRepository(TrackedBook);
			await bookRepo.save(body.books.map((bk) => bookRepo.create({ ...bk, mediaId: media.id })));
		}

		return media;
	}

	@Patch("/:id")
	async update(@PathParams("id") id: string, @BodyParams() body: Partial<TrackedMedia>) {
		const repo = this.ds.getRepository(TrackedMedia);
		const existing = await repo.findOneBy({ id });
		if (!existing) throw new NotFound(`Tracked media '${id}' not found`);
		Object.assign(existing, body);
		return repo.save(existing);
	}

	@Delete("/:id")
	async remove(@PathParams("id") id: string) {
		await this.ds.getRepository(TrackedEpisode).delete({ mediaId: id });
		await this.ds.getRepository(TrackedAlbum).delete({ mediaId: id });
		await this.ds.getRepository(TrackedBook).delete({ mediaId: id });
		const res = await this.ds.getRepository(TrackedMedia).delete({ id });
		if ((res.affected ?? 0) === 0) throw new NotFound(`Tracked media '${id}' not found`);
		return { deleted: true, id };
	}

	@Post("/:id/search")
	async searchReleases(@PathParams("id") id: string, @QueryParams("season") season?: number, @QueryParams("episode") episode?: number) {
		const media = await this.ds.getRepository(TrackedMedia).findOneBy({ id });
		if (!media) throw new NotFound(`Tracked media '${id}' not found`);
		const profile = media.qualityProfileId
			? await this.ds.getRepository(QualityProfile).findOneBy({ id: media.qualityProfileId })
			: await this.ds.getRepository(QualityProfile).findOneBy({ mediaType: media.mediaType });
		const customFormats = await this.ds.getRepository(CustomFormat).findBy({ mediaType: media.mediaType });

		const candidates = await this.indexers.search({
			mediaType: media.mediaType,
			query: media.year ? `${media.title} ${media.year}` : media.title,
			imdbId: media.externalIds.imdbId,
			tmdbId: media.externalIds.tmdbId,
			tvdbId: media.externalIds.tvdbId,
			season,
			episode,
		});

		if (!profile) return candidates.map((c) => ({ candidate: c, allowed: true, customFormatScore: 0 }));
		return rankScoredReleases(candidates.map((c) => scoreRelease(c, profile, customFormats)));
	}
}
