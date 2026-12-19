import type { Indexer } from "../../../entities/indexer.entity.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { postJson } from "./httpHelper.js";
import { validateTrackerSettings, type TrackerModule } from "./trackerModule.js";

interface BtnTorrent {
	TorrentID: string;
	ReleaseName: string;
	DownloadURL: string;
	InfoHash?: string;
	Size: string;
	Seeders: string;
	Leechers: string;
	Time?: string;
	ImdbID?: string;
	TvdbID?: string;
}

interface BtnRpcResponse {
	result?: {
		torrents?: Record<string, BtnTorrent>;
	};
	error?: { message?: string };
}

export function parseBtnResponse(res: BtnRpcResponse, indexer: Pick<Indexer, "id" | "name">): ReleaseCandidate[] {
	if (res.error) {
		throw new Error(`BTN API error: ${res.error.message ?? "Unknown error"}`);
	}
	const torrents = Object.values(res.result?.torrents ?? {});
	return torrents.map((tor) => ({
		guid: `btn:${tor.TorrentID}`,
		title: tor.ReleaseName,
		downloadUrl: tor.DownloadURL,
		infoHash: tor.InfoHash?.toLowerCase(),
		sizeBytes: Number.parseInt(tor.Size, 10) || 0,
		seeders: Number.parseInt(tor.Seeders, 10) || 0,
		leechers: Number.parseInt(tor.Leechers, 10) || 0,
		protocol: "torrent",
		indexerId: indexer.id,
		indexerName: indexer.name,
		publishDate: tor.Time ? new Date(Number.parseInt(tor.Time, 10) * 1000) : new Date(),
		categories: [5000],
		imdbId: tor.ImdbID ? `tt${tor.ImdbID.replace(/^tt/, "")}` : undefined,
		tvdbId: tor.TvdbID,
		isFreeleech: true,
		flags: ["freeleech"],
	}));
}

export const broadcasTheNetModule: TrackerModule = {
	id: "broadcasthenet",
	name: "BroadcasTheNet (BTN)",
	type: "private",
	defaultBaseUrl: "https://api.broadcasthe.net",
	description: "Private TV tracker via BTN JSON-RPC API",
	supportedMediaTypes: ["series"],
	requiredSettings: [{ key: "apiKey", label: "BTN API Key", type: "secret", required: true }],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		validateTrackerSettings(this, indexer);
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const searchParams: Record<string, unknown> = {};
		if (query.tvdbId) searchParams.tvdb = String(query.tvdbId);
		if (query.imdbId) searchParams.imdb = query.imdbId.replace(/^tt/, "");
		if (query.query) searchParams.search = query.query;

		const data = await postJson<BtnRpcResponse>(base, {
			jsonrpc: "2.0",
			id: 1,
			method: "getTorrents",
			params: [indexer.settings.apiKey, searchParams, query.limit ?? 50],
		});
		return parseBtnResponse(data, indexer);
	},
};
