import type { Indexer } from "../../../entities/indexer.entity.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { postJson } from "./httpHelper.js";
import { validateTrackerSettings, type TrackerModule } from "./trackerModule.js";

interface HdBitsItem {
	id: number;
	name: string;
	hash: string;
	size: number;
	seeders: number;
	leechers: number;
	added?: string;
	freeleech?: string;
	imdb?: { id?: number };
}

interface HdBitsResponse {
	status: number;
	data?: HdBitsItem[];
	message?: string;
}

export function parseHdBitsResponse(
	res: HdBitsResponse,
	indexer: Pick<Indexer, "id" | "name" | "baseUrl" | "settings">,
): ReleaseCandidate[] {
	if (res.status !== 0) {
		throw new Error(`HDBits API error: ${res.message ?? res.status}`);
	}
	const base = (indexer.baseUrl || "https://hdbits.org").replace(/\/+$/, "");
	const passkey = encodeURIComponent(String(indexer.settings?.passkey ?? ""));

	return (res.data ?? []).map((item) => {
		const isFreeleech = item.freeleech === "yes";
		return {
			guid: `hdbits:${item.id}`,
			title: item.name,
			downloadUrl: `${base}/download.php/${item.id}?passkey=${passkey}`,
			infoHash: item.hash?.toLowerCase(),
			sizeBytes: item.size || 0,
			seeders: item.seeders || 0,
			leechers: item.leechers || 0,
			protocol: "torrent",
			indexerId: indexer.id,
			indexerName: indexer.name,
			publishDate: item.added ? new Date(item.added) : new Date(),
			categories: [2000],
			imdbId: item.imdb?.id ? `tt${String(item.imdb.id).padStart(7, "0")}` : undefined,
			isFreeleech,
			flags: isFreeleech ? ["freeleech"] : [],
		};
	});
}

export const hdBitsModule: TrackerModule = {
	id: "hdbits",
	name: "HDBits",
	type: "private",
	defaultBaseUrl: "https://hdbits.org",
	description: "Private HD movies & TV tracker via HDBits JSON API",
	supportedMediaTypes: ["movie", "series"],
	requiredSettings: [
		{ key: "username", label: "Username", type: "string", required: true },
		{ key: "passkey", label: "Passkey", type: "secret", required: true },
	],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		validateTrackerSettings(this, indexer);
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const payload: Record<string, unknown> = {
			username: indexer.settings.username,
			passkey: indexer.settings.passkey,
			limit: query.limit ?? 50,
		};
		if (query.imdbId) {
			payload.imdb = { id: Number.parseInt(query.imdbId.replace(/^tt/, ""), 10) };
		} else if (query.query) {
			payload.search = query.query;
		}
		const data = await postJson<HdBitsResponse>(`${base}/api/torrents`, payload);
		return parseHdBitsResponse(data, indexer);
	},
};
