import { Inject, Injectable } from "@tsed/di";
import { $log } from "@tsed/logger";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { CustomFormat } from "../../entities/customFormat.entity.js";
import type { DownloadItem } from "../../entities/downloadItem.entity.js";
import { HuntConfig } from "../../entities/huntConfig.entity.js";
import { QualityProfile } from "../../entities/qualityProfile.entity.js";
import { ReleaseProfile } from "../../entities/releaseProfile.entity.js";
import type { MediaDomain } from "../../entities/rootFolder.entity.js";
import { TrackedAlbum } from "../../entities/trackedAlbum.entity.js";
import { TrackedBook } from "../../entities/trackedBook.entity.js";
import { TrackedEpisode } from "../../entities/trackedEpisode.entity.js";
import { TrackedMedia } from "../../entities/trackedMedia.entity.js";
import { TrackedTrack } from "../../entities/trackedTrack.entity.js";
import { eventBus } from "../../events/eventBus.js";
import { DownloadManagerService } from "../downloaders/downloadManagerService.js";
import { IndexerService } from "../indexers/indexerService.js";
import type { ReleaseCandidate } from "../indexers/types.js";
import { parseReleaseTitle } from "../parser/releaseParser.js";
import { isUpgradeCandidate, rankScoredReleases, scoreRelease } from "../scoring/releaseScorer.js";

export interface HuntRunResult {
	mediaType: MediaDomain;
	searched: number;
	grabbed: number;
}

@Injectable()
export class HuntarrService {
	constructor(
		@Inject(FetcherDataSource) private readonly ds: FetcherDataSource,
		@Inject(IndexerService) private readonly indexers: IndexerService,
		@Inject(DownloadManagerService) private readonly downloads: DownloadManagerService,
	) {}

	async runCycle(mode: "missing" | "upgrade", targetDomain?: MediaDomain): Promise<HuntRunResult[]> {
		const configs = await this.ds.getRepository(HuntConfig).find();
		const activeConfigs = configs.filter((c) => c.enabled && (!targetDomain || c.mediaType === targetDomain));
		const results: HuntRunResult[] = [];

		for (const cfg of activeConfigs) {
			eventBus.publish("hunt.started", { mediaType: cfg.mediaType, mode });
			const res = mode === "missing" ? await this.huntMissingDomain(cfg) : await this.huntUpgradeDomain(cfg);
			results.push(res);
			eventBus.publish("hunt.completed", { ...res, mode });
		}
		return results;
	}

	private isCoolingDown(lastHuntedAt: Date | null, cooldownHours: number): boolean {
		if (!lastHuntedAt) return false;
		const cutoff = Date.now() - cooldownHours * 3_600_000;
		return lastHuntedAt.getTime() > cutoff;
	}

	private async huntMissingDomain(cfg: HuntConfig): Promise<HuntRunResult> {
		let searched = 0;
		let grabbed = 0;
		const customFormats = await this.ds.getRepository(CustomFormat).findBy({ mediaType: cfg.mediaType });

		if (cfg.mediaType === "movie") {
			const movies = await this.ds.getRepository(TrackedMedia).findBy({
				mediaType: "movie",
				monitored: true,
				hasFile: false,
			});
			for (const movie of movies) {
				if (searched >= cfg.missingBatchSize) break;
				if (this.isCoolingDown(movie.lastHuntedAt, cfg.cooldownHours)) continue;
				searched++;
				await this.ds.getRepository(TrackedMedia).update(movie.id, { lastHuntedAt: new Date() });

				const ok = await this.searchAndGrab({
					media: movie,
					query: movie.year ? `${movie.title} ${movie.year}` : movie.title,
					customFormats,
				});
				if (ok) grabbed++;
			}
		} else if (cfg.mediaType === "series") {
			const episodes = await this.ds.getRepository(TrackedEpisode).find({
				where: { monitored: true, hasFile: false },
				order: { seasonNumber: "ASC", episodeNumber: "ASC" },
			});
			const bySeason = new Map<string, TrackedEpisode[]>();
			for (const ep of episodes) {
				const key = `${ep.mediaId}:${ep.seasonNumber}`;
				const list = bySeason.get(key) ?? [];
				list.push(ep);
				bySeason.set(key, list);
			}
			for (const seasonEps of bySeason.values()) {
				if (searched >= cfg.missingBatchSize) break;
				const first = seasonEps[0];
				const series = await this.ds.getRepository(TrackedMedia).findOneBy({ id: first.mediaId, monitored: true });
				if (!series) continue;
				const sPad = String(first.seasonNumber).padStart(2, "0");

				// Try a full season pack first when multiple episodes in the season are missing.
				if (seasonEps.length > 1 && !this.isCoolingDown(series.lastHuntedAt, cfg.cooldownHours)) {
					searched++;
					await this.ds.getRepository(TrackedMedia).update(series.id, { lastHuntedAt: new Date() });
					const packOk = await this.searchAndGrab({
						media: series,
						season: first.seasonNumber,
						query: `${series.title} S${sPad}`,
						customFormats,
					});
					if (packOk) {
						grabbed++;
						continue;
					}
				}

				for (const ep of seasonEps) {
					if (searched >= cfg.missingBatchSize) break;
					if (this.isCoolingDown(ep.lastHuntedAt, cfg.cooldownHours)) continue;
					searched++;
					await this.ds.getRepository(TrackedEpisode).update(ep.id, { lastHuntedAt: new Date() });
					const ePad = String(ep.episodeNumber).padStart(2, "0");
					let ok = await this.searchAndGrab({
						media: series,
						episodeId: ep.id,
						season: ep.seasonNumber,
						episode: ep.episodeNumber,
						query: `${series.title} S${sPad}E${ePad}`,
						customFormats,
					});
					if (!ok && ep.title) {
						ok = await this.searchAndGrab({
							media: series,
							episodeId: ep.id,
							season: ep.seasonNumber,
							episode: ep.episodeNumber,
							query: `${series.title} ${ep.title}`,
							customFormats,
						});
					}
					if (ok) grabbed++;
				}
			}
		} else if (cfg.mediaType === "music") {
			const albums = await this.ds.getRepository(TrackedAlbum).findBy({ monitored: true, hasFile: false });
			for (const album of albums) {
				if (searched >= cfg.missingBatchSize) break;
				const artist = await this.ds.getRepository(TrackedMedia).findOneBy({ id: album.mediaId, monitored: true });
				if (!artist) continue;

				let albumGrabbed = false;
				if (!this.isCoolingDown(album.lastHuntedAt, cfg.cooldownHours)) {
					searched++;
					await this.ds.getRepository(TrackedAlbum).update(album.id, { lastHuntedAt: new Date() });
					albumGrabbed = await this.searchAndGrab({
						media: artist,
						albumId: album.id,
						query: `${artist.title} ${album.title}`,
						customFormats,
					});
					if (!albumGrabbed && artist.title !== album.title) {
						albumGrabbed = await this.searchAndGrab({
							media: artist,
							albumId: album.id,
							query: album.title,
							customFormats,
						});
					}
					if (albumGrabbed) grabbed++;
				}

				// Fall back to individual tracks when no full album pack was found.
				if (!albumGrabbed) {
					const tracks = await this.ds.getRepository(TrackedTrack).find({
						where: { albumId: album.id, monitored: true, hasFile: false },
						order: { trackNumber: "ASC" },
					});
					for (const track of tracks) {
						if (searched >= cfg.missingBatchSize) break;
						if (this.isCoolingDown(track.lastHuntedAt, cfg.cooldownHours)) continue;
						searched++;
						await this.ds.getRepository(TrackedTrack).update(track.id, { lastHuntedAt: new Date() });
						const ok = await this.searchAndGrab({
							media: artist,
							albumId: album.id,
							trackId: track.id,
							query: `${artist.title} ${track.title}`,
							customFormats,
						});
						if (ok) grabbed++;
					}
				}
			}
		} else if (cfg.mediaType === "book") {
			const books = await this.ds.getRepository(TrackedBook).findBy({ monitored: true, hasFile: false });
			for (const book of books) {
				if (searched >= cfg.missingBatchSize) break;
				if (this.isCoolingDown(book.lastHuntedAt, cfg.cooldownHours)) continue;
				const author = await this.ds.getRepository(TrackedMedia).findOneBy({ id: book.mediaId, monitored: true });
				if (!author) continue;
				searched++;
				await this.ds.getRepository(TrackedBook).update(book.id, { lastHuntedAt: new Date() });

				const cleanBookTitle = book.title.split(/[;:]/)[0].trim();
				const baseQuery = author.title && author.title !== book.title ? `${author.title} ${cleanBookTitle}` : cleanBookTitle;
				const primaryQuery = book.isAudiobook ? `${baseQuery} audiobook` : baseQuery;
				let ok = await this.searchAndGrab({
					media: author,
					bookId: book.id,
					query: primaryQuery,
					customFormats,
				});
				if (!ok && baseQuery !== cleanBookTitle) {
					ok = await this.searchAndGrab({
						media: author,
						bookId: book.id,
						query: book.isAudiobook ? `${cleanBookTitle} audiobook` : cleanBookTitle,
						customFormats,
					});
				}
				if (ok) grabbed++;
			}
		}

		return { mediaType: cfg.mediaType, searched, grabbed };
	}

	private async huntUpgradeDomain(cfg: HuntConfig): Promise<HuntRunResult> {
		let searched = 0;
		let grabbed = 0;
		const customFormats = await this.ds.getRepository(CustomFormat).findBy({ mediaType: cfg.mediaType });

		if (cfg.mediaType === "movie") {
			const movies = await this.ds.getRepository(TrackedMedia).findBy({
				mediaType: "movie",
				monitored: true,
				hasFile: true,
			});
			for (const movie of movies) {
				if (searched >= cfg.upgradeBatchSize) break;
				if (this.isCoolingDown(movie.lastHuntedAt, cfg.cooldownHours)) continue;
				searched++;
				await this.ds.getRepository(TrackedMedia).update(movie.id, { lastHuntedAt: new Date() });

				const ok = await this.searchAndGrab({
					media: movie,
					query: movie.year ? `${movie.title} ${movie.year}` : movie.title,
					customFormats,
					upgradeCheck: {
						currentQuality: movie.currentQuality,
						currentFormatScore: movie.currentFormatScore,
					},
				});
				if (ok) grabbed++;
			}
		}

		return { mediaType: cfg.mediaType, searched, grabbed };
	}

	async retryStalledDownload(download: DownloadItem): Promise<boolean> {
		if (!download.mediaId) return false;
		const media = await this.ds.getRepository(TrackedMedia).findOneBy({ id: download.mediaId });
		if (!media) return false;
		const customFormats = await this.ds.getRepository(CustomFormat).find();

		let query = media.year ? `${media.title} ${media.year}` : media.title;
		let season: number | undefined;
		let episode: number | undefined;

		if (download.episodeId) {
			const ep = await this.ds.getRepository(TrackedEpisode).findOneBy({ id: download.episodeId });
			if (ep) {
				season = ep.seasonNumber;
				episode = ep.episodeNumber;
				query = `${media.title} S${String(ep.seasonNumber).padStart(2, "0")}E${String(ep.episodeNumber).padStart(2, "0")}`;
			}
		} else if (download.trackId) {
			const tr = await this.ds.getRepository(TrackedTrack).findOneBy({ id: download.trackId });
			if (tr) {
				query = `${media.title} ${tr.title}`;
			}
		}

		return this.searchAndGrab({
			media,
			query,
			customFormats,
			episodeId: download.episodeId ?? undefined,
			albumId: download.albumId ?? undefined,
			trackId: download.trackId ?? undefined,
			bookId: download.bookId ?? undefined,
			season,
			episode,
		});
	}

	async processRssSync(): Promise<{ grabbed: number }> {
		let grabbed = 0;
		const normalize = (value: string) =>
			value
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, " ")
				.trim();

		const domains: MediaDomain[] = ["movie", "series", "music", "book"];
		for (const domain of domains) {
			const candidates = await this.indexers.search({ mediaType: domain }, "rss").catch(() => []);
			if (candidates.length === 0) continue;

			const [monitoredMedia, customFormats, defaultProfile] = await Promise.all([
				this.ds.getRepository(TrackedMedia).findBy({ mediaType: domain, monitored: true }),
				this.ds.getRepository(CustomFormat).findBy({ mediaType: domain }),
				this.ds.getRepository(QualityProfile).findOneBy({ mediaType: domain }),
			]);
			if (monitoredMedia.length === 0) continue;

			const byNormalizedTitle = new Map<string, TrackedMedia[]>();
			for (const media of monitoredMedia) {
				const key = normalize(media.title);
				const list = byNormalizedTitle.get(key) ?? [];
				list.push(media);
				byNormalizedTitle.set(key, list);
			}

			for (const candidate of candidates) {
				const parsed = parseReleaseTitle(candidate.title, domain);
				const matches = byNormalizedTitle.get(normalize(parsed.cleanTitle));
				if (!matches?.length) continue;

				for (const media of matches) {
					if (parsed.year && media.year && Math.abs(parsed.year - media.year) > 1) continue;
					const profile = media.qualityProfileId
						? await this.ds.getRepository(QualityProfile).findOneBy({ id: media.qualityProfileId })
						: defaultProfile;
					if (!profile) continue;

					if (domain === "series" && parsed.season != null && parsed.episode != null) {
						const ep = await this.ds.getRepository(TrackedEpisode).findOneBy({
							mediaId: media.id,
							seasonNumber: parsed.season,
							episodeNumber: parsed.episode,
							monitored: true,
						});
						if (!ep) continue;
						if (ep.hasFile && !profile.upgradeAllowed) continue;
						const ok = await this.grabBestMatch([candidate], {
							media,
							customFormats,
							profile,
							episodeId: ep.id,
							upgradeCheck: ep.hasFile
								? { currentQuality: ep.currentQuality, currentFormatScore: 0 }
								: undefined,
						});
						if (ok) {
							grabbed++;
							break;
						}
					} else {
						if (media.hasFile && !profile.upgradeAllowed) continue;
						const ok = await this.grabBestMatch([candidate], {
							media,
							customFormats,
							profile,
							upgradeCheck: media.hasFile
								? { currentQuality: media.currentQuality, currentFormatScore: media.currentFormatScore }
								: undefined,
						});
						if (ok) {
							grabbed++;
							break;
						}
					}
				}
			}
		}

		return { grabbed };
	}

	private async searchAndGrab(opts: {
		media: TrackedMedia;
		query: string;
		customFormats: CustomFormat[];
		episodeId?: string;
		albumId?: string;
		trackId?: string;
		bookId?: string;
		season?: number;
		episode?: number;
		upgradeCheck?: { currentQuality: string | null; currentFormatScore: number };
	}): Promise<boolean> {
		const profile = opts.media.qualityProfileId
			? await this.ds.getRepository(QualityProfile).findOneBy({ id: opts.media.qualityProfileId })
			: await this.ds.getRepository(QualityProfile).findOneBy({ mediaType: opts.media.mediaType });
		if (!profile) return false;

		const candidates = await this.indexers.search(
			{
				mediaType: opts.media.mediaType,
				query: opts.query,
				imdbId: opts.media.externalIds.imdbId,
				tmdbId: opts.media.externalIds.tmdbId,
				tvdbId: opts.media.externalIds.tvdbId,
				season: opts.season,
				episode: opts.episode,
			},
			"automatic",
		);

		return this.grabBestMatch(candidates, { ...opts, profile });
	}

	private async grabBestMatch(
		candidates: ReleaseCandidate[],
		opts: {
			media: TrackedMedia;
			profile: QualityProfile;
			customFormats: CustomFormat[];
			episodeId?: string;
			albumId?: string;
			trackId?: string;
			bookId?: string;
			upgradeCheck?: { currentQuality: string | null; currentFormatScore: number };
		},
	): Promise<boolean> {
		const releaseProfiles = await this.ds.getRepository(ReleaseProfile).findBy({ mediaType: opts.media.mediaType, enabled: true });
		const ranked = rankScoredReleases(candidates.map((c) => scoreRelease(c, opts.profile, opts.customFormats, releaseProfiles)));
		for (const scored of ranked) {
			if (!scored.allowed) continue;
			if (
				opts.upgradeCheck &&
				!isUpgradeCandidate(
					opts.upgradeCheck.currentQuality,
					opts.upgradeCheck.currentFormatScore,
					scored,
					opts.profile,
				)
			) {
				continue;
			}
			if (await this.downloads.isBlocklisted(scored.candidate.guid, scored.candidate.infoHash, scored.candidate.title, opts.media.id)) {
				continue;
			}
			try {
				await this.downloads.enqueueRelease({
					candidate: scored.candidate,
					mediaId: opts.media.id,
					episodeId: opts.episodeId,
					albumId: opts.albumId,
					trackId: opts.trackId,
					bookId: opts.bookId,
					quality: scored.parsed.quality,
					customFormatScore: scored.customFormatScore,
				});
				return true;
			} catch (err) {
				$log.warn({ event: "HUNT_GRAB_FAILED", title: scored.candidate.title, error: String(err) });
			}
		}
		return false;
	}
}
