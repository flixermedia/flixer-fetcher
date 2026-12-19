import type { Indexer } from "../../../entities/indexer.entity.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchJson } from "./httpHelper.js";
import { validateTrackerSettings, type TrackerModule } from "./trackerModule.js";

interface FileListItem {
	id: number;
	name: string;
	size: number;
	seeders: number;
	leechers: number;
	upload_date?: string;
	download_link: string;
	freeleech?: number;
	imdb?: string;
}

export function parseFileListResponse(items: FileListItem[], indexer: Pick<Indexer, "id" | "name">): ReleaseCandidate[] {
	return items.map((item) => {
		const isFreeleech = item.freeleech === 1;
		return {
			guid: `filelist:${item.id}`,
			title: item.name,
			downloadUrl: item.download_link,
			sizeBytes: item.size || 0,
			seeders: item.seeders || 0,
			leechers: item.leechers || 0,
			protocol: "torrent",
			indexerId: indexer.id,
			indexerName: indexer.name,
			publishDate: item.upload_date ? new Date(item.upload_date) : new Date(),
			categories: [],
			imdbId: item.imdb || undefined,
			isFreeleech,
			flags: isFreeleech ? ["freeleech"] : [],
		};
	});
}

export const fileListModule: TrackerModule = {
	id: "filelist",
	name: "FileList",
	type: "private",
	defaultBaseUrl: "https://filelist.io",
	description: "Private general tracker via FileList JSON API",
	supportedMediaTypes: ["movie", "series", "music", "book"],
	requiredSettings: [
		{ key: "username", label: "Username", type: "string", required: true },
		{ key: "passkey", label: "Passkey", type: "secret", required: true },
	],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		validateTrackerSettings(this, indexer);
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const data = await fetchJson<FileListItem[]>(`${base}/api.php`, {
			params: {
				username: indexer.settings.username,
				passkey: indexer.settings.passkey,
				action: "search-torrents",
				type: query.imdbId ? "imdb" : "name",
				query: query.imdbId || query.query || "",
			},
		});
		return Array.isArray(data) ? parseFileListResponse(data, indexer) : [];
	},
};
