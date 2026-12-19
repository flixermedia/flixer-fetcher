import type { Indexer } from "../../../entities/indexer.entity.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchJson } from "./httpHelper.js";
import type { TrackerModule } from "./trackerModule.js";

const DEFAULT_TRACKERS = [
	"udp://tracker.opentrackr.org:1337/announce",
	"udp://open.stealth.si:80/announce",
	"udp://tracker.torrent.eu.org:451/announce",
	"udp://tracker.bittor.pw:1337/announce",
];

interface ApiBayItem {
	id: string;
	name: string;
	info_hash: string;
	leechers: string;
	seeders: string;
	size: string;
	added: string;
	imdb?: string;
}

export function buildMagnetFromHash(infoHash: string, name: string): string {
	const tr = DEFAULT_TRACKERS.map((t) => `&tr=${encodeURIComponent(t)}`).join("");
	return `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(name)}${tr}`;
}

export function parseApiBayResponse(
	items: ApiBayItem[],
	indexer: Pick<Indexer, "id" | "name">,
): ReleaseCandidate[] {
	return items
		.filter((item) => item.id !== "0" && item.info_hash && !/^0+$/.test(item.info_hash))
		.map((item) => {
			const magnet = buildMagnetFromHash(item.info_hash, item.name);
			return {
				guid: `tpb:${item.id}`,
				title: item.name,
				downloadUrl: magnet,
				magnetUrl: magnet,
				infoHash: item.info_hash.toLowerCase(),
				sizeBytes: Number.parseInt(item.size, 10) || 0,
				seeders: Number.parseInt(item.seeders, 10) || 0,
				leechers: Number.parseInt(item.leechers, 10) || 0,
				protocol: "torrent",
				indexerId: indexer.id,
				indexerName: indexer.name,
				publishDate: new Date((Number.parseInt(item.added, 10) || 0) * 1000),
				categories: [],
				imdbId: item.imdb || undefined,
				flags: [],
			};
		});
}

export const thePirateBayModule: TrackerModule = {
	id: "thepiratebay",
	name: "The Pirate Bay",
	type: "public",
	defaultBaseUrl: "https://apibay.org",
	description: "Public general torrent tracker via apibay.org JSON API",
	supportedMediaTypes: ["movie", "series", "music", "book"],
	requiredSettings: [],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const data = await fetchJson<ApiBayItem[]>(`${base}/q.php`, {
			params: { q: query.imdbId || query.query || "" },
		});
		return Array.isArray(data) ? parseApiBayResponse(data, indexer) : [];
	},
};
