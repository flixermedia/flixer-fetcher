import type { Indexer } from "../../../entities/indexer.entity.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchJson } from "./httpHelper.js";
import { validateTrackerSettings, type TrackerModule } from "./trackerModule.js";

interface TorrentLeechItem {
	fid: string;
	name: string;
	filename: string;
	size: number;
	seeders: number;
	leechers: number;
	addedTimestamp?: string;
	download_multiplier?: number;
	imdbID?: string;
}

interface TorrentLeechResponse {
	torrentList?: TorrentLeechItem[];
}

export function parseTorrentLeechResponse(
	res: TorrentLeechResponse,
	indexer: Pick<Indexer, "id" | "name" | "baseUrl">,
): ReleaseCandidate[] {
	const base = (indexer.baseUrl || "https://www.torrentleech.org").replace(/\/+$/, "");
	return (res.torrentList ?? []).map((item) => {
		const isFreeleech = item.download_multiplier === 0;
		return {
			guid: `tl:${item.fid}`,
			title: item.name,
			downloadUrl: `${base}/download/${item.fid}/${encodeURIComponent(item.filename)}`,
			sizeBytes: item.size || 0,
			seeders: item.seeders || 0,
			leechers: item.leechers || 0,
			protocol: "torrent",
			indexerId: indexer.id,
			indexerName: indexer.name,
			publishDate: item.addedTimestamp ? new Date(item.addedTimestamp) : new Date(),
			categories: [],
			imdbId: item.imdbID || undefined,
			isFreeleech,
			flags: isFreeleech ? ["freeleech"] : [],
		};
	});
}

export const torrentLeechModule: TrackerModule = {
	id: "torrentleech",
	name: "TorrentLeech",
	type: "private",
	defaultBaseUrl: "https://www.torrentleech.org",
	description: "Private general tracker (requires authenticated session cookie)",
	supportedMediaTypes: ["movie", "series", "music", "book"],
	requiredSettings: [{ key: "cookie", label: "Session Cookie", type: "secret", required: true }],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		validateTrackerSettings(this, indexer);
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const q = encodeURIComponent(query.query ?? "");
		const data = await fetchJson<TorrentLeechResponse>(`${base}/torrents/browse/list/query/${q}/orderby/seeders/order/DESC`, {
			headers: { Cookie: String(indexer.settings.cookie) },
		});
		return parseTorrentLeechResponse(data, indexer);
	},
};
