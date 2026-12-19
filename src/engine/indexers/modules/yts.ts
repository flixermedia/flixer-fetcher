import type { Indexer } from "../../../entities/indexer.entity.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchJson } from "./httpHelper.js";
import { buildMagnetFromHash } from "./thePirateBay.js";
import type { TrackerModule } from "./trackerModule.js";

interface YtsMovie {
	id: number;
	title: string;
	year: number;
	imdb_code?: string;
	torrents?: Array<{
		url: string;
		hash: string;
		quality: string;
		type: string;
		seeds: number;
		peers: number;
		size_bytes: number;
		date_uploaded_unix?: number;
	}>;
}

interface YtsResponse {
	data?: {
		movies?: YtsMovie[];
	};
}

export function parseYtsResponse(res: YtsResponse, indexer: Pick<Indexer, "id" | "name">): ReleaseCandidate[] {
	const movies = res.data?.movies ?? [];
	const candidates: ReleaseCandidate[] = [];

	for (const movie of movies) {
		for (const tor of movie.torrents ?? []) {
			const releaseTitle = `${movie.title} (${movie.year}) [${tor.quality}] [${tor.type.toUpperCase()}]-YTS`;
			const magnet = buildMagnetFromHash(tor.hash, releaseTitle);
			candidates.push({
				guid: `yts:${movie.id}:${tor.hash}`,
				title: releaseTitle,
				downloadUrl: tor.url || magnet,
				magnetUrl: magnet,
				infoHash: tor.hash.toLowerCase(),
				sizeBytes: tor.size_bytes || 0,
				seeders: tor.seeds || 0,
				leechers: tor.peers || 0,
				protocol: "torrent",
				indexerId: indexer.id,
				indexerName: indexer.name,
				publishDate: tor.date_uploaded_unix ? new Date(tor.date_uploaded_unix * 1000) : new Date(),
				categories: [2000],
				imdbId: movie.imdb_code,
				flags: [],
			});
		}
	}

	return candidates;
}

export const ytsModule: TrackerModule = {
	id: "yts",
	name: "YTS",
	type: "public",
	defaultBaseUrl: "https://yts.mx",
	description: "Public movies torrent tracker via YTS v2 JSON API",
	supportedMediaTypes: ["movie"],
	requiredSettings: [],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const data = await fetchJson<YtsResponse>(`${base}/api/v2/list_movies.json`, {
			params: {
				query_term: query.imdbId || query.query || "",
				limit: query.limit ?? 20,
			},
		});
		return parseYtsResponse(data, indexer);
	},
};
