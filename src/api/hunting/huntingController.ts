import { Controller, Inject } from "@tsed/di";
import { NotFound } from "@tsed/exceptions";
import { BodyParams, PathParams } from "@tsed/platform-params";
import { Enum, Get, Patch, Post } from "@tsed/schema";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { HuntarrService } from "../../engine/huntarr/huntarrService.js";
import { HuntConfig } from "../../entities/huntConfig.entity.js";
import type { MediaDomain } from "../../entities/rootFolder.entity.js";
import { TrackedAlbum } from "../../entities/trackedAlbum.entity.js";
import { TrackedBook } from "../../entities/trackedBook.entity.js";
import { TrackedEpisode } from "../../entities/trackedEpisode.entity.js";
import { TrackedMedia } from "../../entities/trackedMedia.entity.js";
import { TrackedTrack } from "../../entities/trackedTrack.entity.js";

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

	@Get("/missing")
	async listMissing() {
		const [mediaList, episodes, tracks] = await Promise.all([
			this.ds.getRepository(TrackedMedia).find({ where: { monitored: true }, order: { addedAt: "DESC" } }),
			this.ds.getRepository(TrackedEpisode).find({ where: { monitored: true, hasFile: false }, order: { seasonNumber: "ASC", episodeNumber: "ASC" } }),
			this.ds.getRepository(TrackedTrack).find({ where: { monitored: true, hasFile: false }, order: { trackNumber: "ASC" } }),
		]);

		const mediaMap = new Map(mediaList.map((m) => [m.id, m]));
		const items: Array<{
			key: string;
			mediaId: string;
			mediaType: MediaDomain;
			kind: "movie" | "episode" | "track" | "series" | "music" | "book";
			title: string;
			subtitle: string;
			year: number | null;
			episodeId?: string;
			albumId?: string;
			trackId?: string;
			lastSearchedAt: Date | null;
		}> = [];

		const seriesWithEpRows = new Set(episodes.map((e) => e.mediaId));
		const musicWithTrackRows = new Set(tracks.map((t) => t.mediaId));

		for (const m of mediaList) {
			if (m.hasFile) continue;
			if (m.mediaType === "series" && seriesWithEpRows.has(m.id)) continue;
			if (m.mediaType === "music" && musicWithTrackRows.has(m.id)) continue;
			items.push({
				key: `media-${m.id}`,
				mediaId: m.id,
				mediaType: m.mediaType,
				kind: m.mediaType,
				title: m.title,
				subtitle: m.mediaType === "movie" ? "Missing movie file" : m.mediaType === "book" ? "Missing book / audiobook" : `Missing ${m.mediaType}`,
				year: m.year,
				lastSearchedAt: m.lastHuntedAt,
			});
		}

		for (const ep of episodes) {
			const m = mediaMap.get(ep.mediaId);
			if (!m) continue;
			const code = `S${String(ep.seasonNumber).padStart(2, "0")}E${String(ep.episodeNumber).padStart(2, "0")}`;
			items.push({
				key: `ep-${ep.id}`,
				mediaId: m.id,
				mediaType: "series",
				kind: "episode",
				title: `${m.title} — ${code}`,
				subtitle: ep.title,
				year: m.year,
				episodeId: ep.id,
				lastSearchedAt: ep.lastHuntedAt,
			});
		}

		for (const tr of tracks) {
			const m = mediaMap.get(tr.mediaId);
			if (!m) continue;
			items.push({
				key: `tr-${tr.id}`,
				mediaId: m.id,
				mediaType: "music",
				kind: "track",
				title: `${m.title} — ${String(tr.trackNumber).padStart(2, "0")}. ${tr.title}`,
				subtitle: "Missing audio track",
				year: m.year,
				albumId: tr.albumId,
				trackId: tr.id,
				lastSearchedAt: tr.lastHuntedAt,
			});
		}

		return items;
	}

	@Get("/calendar")
	async calendar() {
		const [mediaList, episodes, albums, books] = await Promise.all([
			this.ds.getRepository(TrackedMedia).find({ where: { monitored: true } }),
			this.ds.getRepository(TrackedEpisode).find({ where: { monitored: true } }),
			this.ds.getRepository(TrackedAlbum).find({ where: { monitored: true } }),
			this.ds.getRepository(TrackedBook).find({ where: { monitored: true } }),
		]);
		const mediaMap = new Map(mediaList.map((m) => [m.id, m]));
		const entries: Array<{
			key: string;
			mediaId: string;
			mediaType: MediaDomain;
			title: string;
			subtitle: string;
			date: string;
			hasFile: boolean;
		}> = [];

		for (const ep of episodes) {
			if (!ep.airDate) continue;
			const m = mediaMap.get(ep.mediaId);
			if (!m) continue;
			const code = `S${String(ep.seasonNumber).padStart(2, "0")}E${String(ep.episodeNumber).padStart(2, "0")}`;
			entries.push({
				key: `ep-${ep.id}`,
				mediaId: m.id,
				mediaType: "series",
				title: `${m.title} — ${code}`,
				subtitle: ep.title,
				date: ep.airDate,
				hasFile: ep.hasFile,
			});
		}

		for (const alb of albums) {
			if (!alb.releaseDate) continue;
			const m = mediaMap.get(alb.mediaId);
			if (!m) continue;
			entries.push({
				key: `alb-${alb.id}`,
				mediaId: m.id,
				mediaType: "music",
				title: `${m.title} — ${alb.title}`,
				subtitle: "Album Release",
				date: alb.releaseDate,
				hasFile: alb.hasFile,
			});
		}

		for (const bk of books) {
			if (!bk.releaseDate) continue;
			const m = mediaMap.get(bk.mediaId);
			if (!m) continue;
			entries.push({
				key: `bk-${bk.id}`,
				mediaId: m.id,
				mediaType: "book",
				title: bk.title,
				subtitle: bk.isAudiobook ? "Audiobook" : "Book",
				date: bk.releaseDate,
				hasFile: bk.hasFile,
			});
		}

		entries.sort((a, b) => b.date.localeCompare(a.date));
		return entries.slice(0, 60);
	}
}
