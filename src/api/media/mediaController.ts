import { Controller, Inject } from "@tsed/di";
import { NotFound } from "@tsed/exceptions";
import { BodyParams, PathParams, QueryParams } from "@tsed/platform-params";
import { Delete, Enum, Get, Patch, Post } from "@tsed/schema";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { CustomFormat } from "../../entities/customFormat.entity.js";
import { QualityProfile } from "../../entities/qualityProfile.entity.js";
import { ReleaseProfile } from "../../entities/releaseProfile.entity.js";
import { RootFolder, type MediaDomain } from "../../entities/rootFolder.entity.js";
import { TrackedAlbum } from "../../entities/trackedAlbum.entity.js";
import { TrackedBook } from "../../entities/trackedBook.entity.js";
import { TrackedEpisode } from "../../entities/trackedEpisode.entity.js";
import { TrackedMedia, type ExternalMediaIds } from "../../entities/trackedMedia.entity.js";
import { TrackedTrack } from "../../entities/trackedTrack.entity.js";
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
	requestId?: string | null;
	requestedByUserId?: string | null;
	requestedByName?: string | null;
	tags?: string[];
	episodes?: Array<{ seasonNumber: number; episodeNumber: number; title: string; airDate?: string | null; monitored?: boolean }>;
	albums?: Array<{
		title: string;
		releaseGroupId?: string | null;
		releaseDate?: string | null;
		monitored?: boolean;
		tracks?: Array<{ trackNumber: number; title: string; monitored?: boolean }>;
	}>;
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
		const episodes = media.mediaType === "series" ? await this.ds.getRepository(TrackedEpisode).find({ where: { mediaId: id }, order: { seasonNumber: "ASC", episodeNumber: "ASC" } }) : [];
		const albums = media.mediaType === "music" ? await this.ds.getRepository(TrackedAlbum).findBy({ mediaId: id }) : [];
		const tracks = media.mediaType === "music" ? await this.ds.getRepository(TrackedTrack).find({ where: { mediaId: id }, order: { trackNumber: "ASC" } }) : [];
		const books = media.mediaType === "book" ? await this.ds.getRepository(TrackedBook).findBy({ mediaId: id }) : [];
		return { media, episodes, albums, tracks, books };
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
				requestId: body.requestId ?? null,
				requestedByUserId: body.requestedByUserId ?? null,
				requestedByName: body.requestedByName ?? null,
				tags: body.tags ?? [],
			}),
		);

		if (body.mediaType === "series" && body.episodes?.length) {
			const epRepo = this.ds.getRepository(TrackedEpisode);
			await epRepo.save(body.episodes.map((ep) => epRepo.create({ ...ep, mediaId: media.id })));
		}
		if (body.mediaType === "music" && body.albums?.length) {
			const albRepo = this.ds.getRepository(TrackedAlbum);
			const trackRepo = this.ds.getRepository(TrackedTrack);
			for (const albInput of body.albums) {
				const { tracks, ...albData } = albInput;
				const savedAlb = await albRepo.save(albRepo.create({ ...albData, mediaId: media.id }));
				if (tracks?.length) {
					await trackRepo.save(tracks.map((tr) => trackRepo.create({ ...tr, mediaId: media.id, albumId: savedAlb.id })));
				}
			}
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

	@Patch("/:id/episodes/:episodeId")
	async updateEpisode(
		@PathParams("id") id: string,
		@PathParams("episodeId") episodeId: string,
		@BodyParams() body: { monitored?: boolean },
	) {
		const repo = this.ds.getRepository(TrackedEpisode);
		const ep = await repo.findOneBy({ id: episodeId, mediaId: id });
		if (!ep) throw new NotFound(`Episode '${episodeId}' not found`);
		if (typeof body.monitored === "boolean") ep.monitored = body.monitored;
		return repo.save(ep);
	}

	@Patch("/:id/seasons/:seasonNumber")
	async updateSeason(
		@PathParams("id") id: string,
		@PathParams("seasonNumber") seasonNumber: number,
		@BodyParams() body: { monitored: boolean },
	) {
		const repo = this.ds.getRepository(TrackedEpisode);
		const eps = await repo.findBy({ mediaId: id, seasonNumber: Number(seasonNumber) });
		if (eps.length === 0) throw new NotFound(`Season '${seasonNumber}' not found`);
		for (const ep of eps) ep.monitored = Boolean(body.monitored);
		await repo.save(eps);
		return { updated: eps.length, seasonNumber: Number(seasonNumber), monitored: Boolean(body.monitored) };
	}

	@Patch("/:id/albums/:albumId")
	async updateAlbum(
		@PathParams("id") id: string,
		@PathParams("albumId") albumId: string,
		@BodyParams() body: { monitored: boolean },
	) {
		const albumRepo = this.ds.getRepository(TrackedAlbum);
		const trackRepo = this.ds.getRepository(TrackedTrack);
		const album = await albumRepo.findOneBy({ id: albumId, mediaId: id });
		if (!album) throw new NotFound(`Album '${albumId}' not found`);
		album.monitored = Boolean(body.monitored);
		await albumRepo.save(album);
		const tracks = await trackRepo.findBy({ albumId, mediaId: id });
		for (const tr of tracks) tr.monitored = Boolean(body.monitored);
		if (tracks.length > 0) await trackRepo.save(tracks);
		return album;
	}

	@Patch("/:id/tracks/:trackId")
	async updateTrack(
		@PathParams("id") id: string,
		@PathParams("trackId") trackId: string,
		@BodyParams() body: { monitored?: boolean },
	) {
		const repo = this.ds.getRepository(TrackedTrack);
		const track = await repo.findOneBy({ id: trackId, mediaId: id });
		if (!track) throw new NotFound(`Track '${trackId}' not found`);
		if (typeof body.monitored === "boolean") track.monitored = body.monitored;
		return repo.save(track);
	}

	@Delete("/:id")
	async remove(@PathParams("id") id: string) {
		await this.ds.getRepository(TrackedEpisode).delete({ mediaId: id });
		await this.ds.getRepository(TrackedTrack).delete({ mediaId: id });
		await this.ds.getRepository(TrackedAlbum).delete({ mediaId: id });
		await this.ds.getRepository(TrackedBook).delete({ mediaId: id });
		const res = await this.ds.getRepository(TrackedMedia).delete({ id });
		if ((res.affected ?? 0) === 0) throw new NotFound(`Tracked media '${id}' not found`);
		return { deleted: true, id };
	}

	private async scoreCandidates(media: TrackedMedia, query: string, season?: number, episode?: number) {
		const profile = media.qualityProfileId
			? await this.ds.getRepository(QualityProfile).findOneBy({ id: media.qualityProfileId })
			: await this.ds.getRepository(QualityProfile).findOneBy({ mediaType: media.mediaType });
		const customFormats = await this.ds.getRepository(CustomFormat).findBy({ mediaType: media.mediaType });
		const releaseProfiles = await this.ds.getRepository(ReleaseProfile).findBy({ mediaType: media.mediaType, enabled: true });
		const candidates = await this.indexers.search({
			mediaType: media.mediaType,
			query,
			imdbId: media.externalIds.imdbId,
			tmdbId: media.externalIds.tmdbId,
			tvdbId: media.externalIds.tvdbId,
			season,
			episode,
		});
		if (!profile) return candidates.map((c) => ({ candidate: c, allowed: true, customFormatScore: 0 }));
		return rankScoredReleases(candidates.map((c) => scoreRelease(c, profile, customFormats, releaseProfiles)));
	}

	@Post("/:id/search")
	async searchReleases(@PathParams("id") id: string, @QueryParams("season") season?: number, @QueryParams("episode") episode?: number) {
		const media = await this.ds.getRepository(TrackedMedia).findOneBy({ id });
		if (!media) throw new NotFound(`Tracked media '${id}' not found`);
		const query = media.year ? `${media.title} ${media.year}` : media.title;
		return this.scoreCandidates(media, query, season, episode);
	}

	@Post("/:id/episodes/:episodeId/search")
	async searchEpisode(@PathParams("id") id: string, @PathParams("episodeId") episodeId: string) {
		const media = await this.ds.getRepository(TrackedMedia).findOneBy({ id });
		if (!media) throw new NotFound(`Tracked media '${id}' not found`);
		const ep = await this.ds.getRepository(TrackedEpisode).findOneBy({ id: episodeId, mediaId: id });
		if (!ep) throw new NotFound(`Episode '${episodeId}' not found`);
		const sPad = String(ep.seasonNumber).padStart(2, "0");
		const ePad = String(ep.episodeNumber).padStart(2, "0");
		const primary = await this.scoreCandidates(media, `${media.title} S${sPad}E${ePad}`, ep.seasonNumber, ep.episodeNumber);
		if (primary.length > 0) return primary;
		return this.scoreCandidates(media, `${media.title} ${ep.title}`, ep.seasonNumber, ep.episodeNumber);
	}

	@Post("/:id/tracks/:trackId/search")
	async searchTrack(@PathParams("id") id: string, @PathParams("trackId") trackId: string) {
		const media = await this.ds.getRepository(TrackedMedia).findOneBy({ id });
		if (!media) throw new NotFound(`Tracked media '${id}' not found`);
		const track = await this.ds.getRepository(TrackedTrack).findOneBy({ id: trackId, mediaId: id });
		if (!track) throw new NotFound(`Track '${trackId}' not found`);
		return this.scoreCandidates(media, `${media.title} ${track.title}`);
	}

	@Post("/sync-library")
	async syncLibrary(
		@BodyParams()
		body: {
			mediaType: MediaDomain;
			rootFolderPath: string;
			items: Array<{
				title: string;
				sortTitle?: string | null;
				year?: number | null;
				externalIds?: ExternalMediaIds;
				hasFile: boolean;
				currentQuality?: string | null;
				episodes?: Array<{ seasonNumber: number; episodeNumber: number; title: string; path?: string | null; hasFile: boolean; quality?: string | null }>;
				albums?: Array<{
					title: string;
					releaseDate?: string | null;
					hasFile: boolean;
					tracks: Array<{ trackNumber: number; title: string; path?: string | null; hasFile: boolean; quality?: string | null }>;
				}>;
			}>;
		},
	) {
		const rootRepo = this.ds.getRepository(RootFolder);
		let rootFolder = await rootRepo.findOneBy({ mediaType: body.mediaType, path: body.rootFolderPath });
		if (!rootFolder) {
			rootFolder = await rootRepo.save(rootRepo.create({ mediaType: body.mediaType, path: body.rootFolderPath }));
		}

		const mediaRepo = this.ds.getRepository(TrackedMedia);
		const epRepo = this.ds.getRepository(TrackedEpisode);
		const albumRepo = this.ds.getRepository(TrackedAlbum);
		const trackRepo = this.ds.getRepository(TrackedTrack);

		const existingAll = await mediaRepo.find({ where: { mediaType: body.mediaType } });
		const findExisting = (item: (typeof body.items)[number]): TrackedMedia | undefined => {
			const ext = item.externalIds ?? {};
			return existingAll.find((m) => {
				if (ext.tmdbId && m.externalIds?.tmdbId && String(ext.tmdbId) === String(m.externalIds.tmdbId)) return true;
				if (ext.tvdbId && m.externalIds?.tvdbId && String(ext.tvdbId) === String(m.externalIds.tvdbId)) return true;
				if (ext.imdbId && m.externalIds?.imdbId && ext.imdbId === m.externalIds.imdbId) return true;
				if (ext.musicbrainzId && m.externalIds?.musicbrainzId && ext.musicbrainzId === m.externalIds.musicbrainzId) return true;
				return m.title.trim().toLowerCase() === item.title.trim().toLowerCase() && (item.year == null || m.year == null || m.year === item.year);
			});
		};

		let created = 0;
		let updated = 0;

		for (const item of body.items ?? []) {
			if (!item.title?.trim()) continue;
			let tracked = findExisting(item);
			if (!tracked) {
				tracked = await mediaRepo.save(
					mediaRepo.create({
						mediaType: body.mediaType,
						title: item.title.trim(),
						sortTitle: (item.sortTitle || item.title).trim(),
						year: item.year ?? null,
						externalIds: item.externalIds ?? {},
						monitored: true,
						hasFile: item.hasFile,
						currentQuality: item.currentQuality ?? null,
						rootFolderId: rootFolder.id,
						tags: [],
					}),
				);
				existingAll.push(tracked);
				created++;
			} else {
				const needsUpdate =
					tracked.rootFolderId !== rootFolder.id ||
					(item.hasFile && !tracked.hasFile) ||
					(item.currentQuality && !tracked.currentQuality);
				if (needsUpdate) {
					tracked.rootFolderId = rootFolder.id;
					if (item.hasFile) tracked.hasFile = true;
					if (item.currentQuality && !tracked.currentQuality) tracked.currentQuality = item.currentQuality;
					tracked = await mediaRepo.save(tracked);
					updated++;
				}
			}

			if (body.mediaType === "series" && item.episodes?.length) {
				const existingEps = await epRepo.findBy({ mediaId: tracked.id });
				for (const ep of item.episodes) {
					const match = existingEps.find((e) => e.seasonNumber === ep.seasonNumber && e.episodeNumber === ep.episodeNumber);
					if (!match) {
						await epRepo.save(
							epRepo.create({
								mediaId: tracked.id,
								seasonNumber: ep.seasonNumber,
								episodeNumber: ep.episodeNumber,
								title: ep.title,
								monitored: true,
								hasFile: ep.hasFile,
								filePath: ep.path ?? null,
								currentQuality: ep.quality ?? null,
							}),
						);
					} else if (ep.hasFile && (!match.hasFile || !match.filePath)) {
						match.hasFile = true;
						if (ep.path) match.filePath = ep.path;
						if (ep.quality && !match.currentQuality) match.currentQuality = ep.quality;
						await epRepo.save(match);
					}
				}
			}

			if (body.mediaType === "music" && item.albums?.length) {
				const existingAlbums = await albumRepo.findBy({ mediaId: tracked.id });
				const existingTracks = await trackRepo.findBy({ mediaId: tracked.id });
				for (const alb of item.albums) {
					let albumRow = existingAlbums.find((a) => a.title.trim().toLowerCase() === alb.title.trim().toLowerCase());
					if (!albumRow) {
						albumRow = await albumRepo.save(
							albumRepo.create({
								mediaId: tracked.id,
								title: alb.title.trim(),
								releaseDate: alb.releaseDate ?? null,
								monitored: true,
								hasFile: alb.hasFile,
							}),
						);
					} else if (alb.hasFile && !albumRow.hasFile) {
						albumRow.hasFile = true;
						albumRow = await albumRepo.save(albumRow);
					}
					for (const tr of alb.tracks ?? []) {
						const trackRow = existingTracks.find((t) => t.albumId === albumRow.id && t.trackNumber === tr.trackNumber);
						if (!trackRow) {
							await trackRepo.save(
								trackRepo.create({
									mediaId: tracked.id,
									albumId: albumRow.id,
									trackNumber: tr.trackNumber,
									title: tr.title,
									monitored: true,
									hasFile: tr.hasFile,
									filePath: tr.path ?? null,
									currentQuality: tr.quality ?? null,
								}),
							);
						} else if (tr.hasFile && (!trackRow.hasFile || !trackRow.filePath)) {
							trackRow.hasFile = true;
							if (tr.path) trackRow.filePath = tr.path;
							if (tr.quality && !trackRow.currentQuality) trackRow.currentQuality = tr.quality;
							await trackRepo.save(trackRow);
						}
					}
				}
			}
		}

		return { synced: (body.items ?? []).length, created, updated };
	}
}
