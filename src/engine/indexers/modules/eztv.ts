import type { Indexer } from "../../../entities/indexer.entity.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchJson } from "./httpHelper.js";
import type { TrackerModule } from "./trackerModule.js";

interface EztvTorrent {
	id: number;
	hash: string;
	filename: string;
	magnet_url: string;
	torrent_url: string;
	imdb_id?: string;
	season?: string;
	episode?: string;
	seeds: number;
	peers: number;
	size_bytes: string;
	date_released_unix?: number;
}

interface EztvResponse {
	torrents?: EztvTorrent[];
}

export function parseEztvResponse(res: EztvResponse, indexer: Pick<Indexer, "id" | "name">): ReleaseCandidate[] {
	return (res.torrents ?? []).map((tor) => ({
		guid: `eztv:${tor.id}`,
		title: tor.filename,
		downloadUrl: tor.torrent_url || tor.magnet_url,
		magnetUrl: tor.magnet_url,
		infoHash: tor.hash?.toLowerCase(),
		sizeBytes: Number.parseInt(tor.size_bytes, 10) || 0,
		seeders: tor.seeds || 0,
		leechers: tor.peers || 0,
		protocol: "torrent",
		indexerId: indexer.id,
		indexerName: indexer.name,
		publishDate: tor.date_released_unix ? new Date(tor.date_released_unix * 1000) : new Date(),
		categories: [5000],
		imdbId: tor.imdb_id ? `tt${tor.imdb_id.replace(/^tt/, "")}` : undefined,
		flags: [],
	}));
}

export const eztvModule: TrackerModule = {
	id: "eztv",
	name: "EZTV",
	type: "public",
	defaultBaseUrl: "https://eztv.re",
	description: "Public TV torrent tracker via EZTV JSON API",
	supportedMediaTypes: ["series"],
	requiredSettings: [],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const params: Record<string, unknown> = { limit: query.limit ?? 50 };
		if (query.imdbId) {
			params.imdb_id = query.imdbId.replace(/^tt/, "");
		}
		const data = await fetchJson<EztvResponse>(`${base}/api/get-torrents`, { params });
		const results = parseEztvResponse(data, indexer);
		if (query.query && !query.imdbId) {
			const needle = query.query.toLowerCase();
			return results.filter((r) => r.title.toLowerCase().includes(needle));
		}
		return results;
	},
};
