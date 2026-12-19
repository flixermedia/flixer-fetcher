import { Inject, Injectable } from "@tsed/di";
import { $log } from "@tsed/logger";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { CustomFormat } from "../../entities/customFormat.entity.js";
import { HuntConfig } from "../../entities/huntConfig.entity.js";
import { QualityProfile } from "../../entities/qualityProfile.entity.js";
import type { MediaDomain } from "../../entities/rootFolder.entity.js";
import { TrackedAlbum } from "../../entities/trackedAlbum.entity.js";
import { TrackedBook } from "../../entities/trackedBook.entity.js";
import { TrackedEpisode } from "../../entities/trackedEpisode.entity.js";
import { TrackedMedia } from "../../entities/trackedMedia.entity.js";
import { eventBus } from "../../events/eventBus.js";
import { DownloadManagerService } from "../downloaders/downloadManagerService.js";
import { IndexerService } from "../indexers/indexerService.js";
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
			const episodes = await this.ds.getRepository(TrackedEpisode).findBy({ monitored: true, hasFile: false });
			for (const ep of episodes) {
				if (searched >= cfg.missingBatchSize) break;
				if (this.isCoolingDown(ep.lastHuntedAt, cfg.cooldownHours)) continue;
				const series = await this.ds.getRepository(TrackedMedia).findOneBy({ id: ep.mediaId, monitored: true });
				if (!series) continue;
				searched++;
				await this.ds.getRepository(TrackedEpisode).update(ep.id, { lastHuntedAt: new Date() });

				const sPad = String(ep.seasonNumber).padStart(2, "0");
				const ePad = String(ep.episodeNumber).padStart(2, "0");
				const ok = await this.searchAndGrab({
					media: series,
					episodeId: ep.id,
					season: ep.seasonNumber,
					episode: ep.episodeNumber,
					query: `${series.title} S${sPad}E${ePad}`,
					customFormats,
				});
				if (ok) grabbed++;
			}
		} else if (cfg.mediaType === "music") {
			const albums = await this.ds.getRepository(TrackedAlbum).findBy({ monitored: true, hasFile: false });
			for (const album of albums) {
				if (searched >= cfg.missingBatchSize) break;
				if (this.isCoolingDown(album.lastHuntedAt, cfg.cooldownHours)) continue;
				const artist = await this.ds.getRepository(TrackedMedia).findOneBy({ id: album.mediaId, monitored: true });
				if (!artist) continue;
				searched++;
				await this.ds.getRepository(TrackedAlbum).update(album.id, { lastHuntedAt: new Date() });

				const ok = await this.searchAndGrab({
					media: artist,
					albumId: album.id,
					query: `${artist.title} ${album.title}`,
					customFormats,
				});
				if (ok) grabbed++;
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

				const ok = await this.searchAndGrab({
					media: author,
					bookId: book.id,
					query: `${author.title} ${book.title}`,
					customFormats,
				});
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

	private async searchAndGrab(opts: {
		media: TrackedMedia;
		query: string;
		customFormats: CustomFormat[];
		episodeId?: string;
		albumId?: string;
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

		const ranked = rankScoredReleases(candidates.map((c) => scoreRelease(c, profile, opts.customFormats)));
		for (const scored of ranked) {
			if (!scored.allowed) continue;
			if (
				opts.upgradeCheck &&
				!isUpgradeCandidate(
					opts.upgradeCheck.currentQuality,
					opts.upgradeCheck.currentFormatScore,
					scored,
					profile,
				)
			) {
				continue;
			}
			if (await this.downloads.isBlocklisted(scored.candidate.guid, scored.candidate.infoHash)) {
				continue;
			}
			try {
				await this.downloads.enqueueRelease({
					candidate: scored.candidate,
					mediaId: opts.media.id,
					episodeId: opts.episodeId,
					albumId: opts.albumId,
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
