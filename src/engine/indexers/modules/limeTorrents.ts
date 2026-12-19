import * as cheerio from "cheerio";
import type { Indexer } from "../../../entities/indexer.entity.js";
import { parseSizeString } from "../cardigannRunner.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchWithOptionalSolver } from "./httpHelper.js";
import type { TrackerModule } from "./trackerModule.js";

export function parseLimeTorrentsHtml(
	html: string,
	indexer: Pick<Indexer, "id" | "name" | "baseUrl">,
): ReleaseCandidate[] {
	const base = (indexer.baseUrl || "https://www.limetorrents.lol").replace(/\/+$/, "");
	const $ = cheerio.load(html);
	const results: ReleaseCandidate[] = [];

	$("table.table2 tr").each((_i, el) => {
		const row = $(el);
		const titleLink = row.find("td.tdleft div.tt-name a[href*='-torrent-']").first();
		const title = titleLink.text().trim();
		const detailHref = titleLink.attr("href");
		if (!title || !detailHref) return;

		const detailUrl = detailHref.startsWith("http") ? detailHref : `${base}${detailHref}`;
		const directTorrent = row.find("td.tdleft div.tt-name a.csprite_dl14").attr("href");
		const cols = row.find("td.tdnormal");
		const sizeRaw = cols.eq(1).text().trim();

		results.push({
			guid: detailUrl,
			title,
			downloadUrl: directTorrent ? (directTorrent.startsWith("http") ? directTorrent : `${base}${directTorrent}`) : detailUrl,
			sizeBytes: parseSizeString(sizeRaw),
			seeders: Number.parseInt(row.find("td.tdseed").text().replace(/,/g, "").trim(), 10) || 0,
			leechers: Number.parseInt(row.find("td.tdleech").text().replace(/,/g, "").trim(), 10) || 0,
			protocol: "torrent",
			indexerId: indexer.id,
			indexerName: indexer.name,
			publishDate: new Date(),
			categories: [],
			flags: [],
		});
	});

	return results;
}

export function extractLimeTorrentsMagnet(detailHtml: string): string | null {
	const $ = cheerio.load(detailHtml);
	return $("a[href^='magnet:']").first().attr("href") ?? null;
}

export const limeTorrentsModule: TrackerModule = {
	id: "limetorrents",
	name: "LimeTorrents",
	type: "public",
	defaultBaseUrl: "https://www.limetorrents.lol",
	description: "Public general torrent tracker",
	supportedMediaTypes: ["movie", "series", "music", "book"],
	requiredSettings: [],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const q = encodeURIComponent(query.query ?? "");
		const html = await fetchWithOptionalSolver(`${base}/search/all/${q}/seeds/1/`);
		return parseLimeTorrentsHtml(html, indexer);
	},
	async resolveDownload(_indexer, candidate): Promise<string> {
		if (candidate.magnetUrl) return candidate.magnetUrl;
		if (candidate.downloadUrl.startsWith("magnet:") || candidate.downloadUrl.endsWith(".torrent")) {
			return candidate.downloadUrl;
		}
		const html = await fetchWithOptionalSolver(candidate.downloadUrl);
		const magnet = extractLimeTorrentsMagnet(html);
		if (!magnet) {
			throw new Error(`Could not resolve magnet link from LimeTorrents detail page: ${candidate.downloadUrl}`);
		}
		return magnet;
	},
};
