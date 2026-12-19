import * as cheerio from "cheerio";
import type { Indexer } from "../../../entities/indexer.entity.js";
import { parseSizeString } from "../cardigannRunner.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchWithOptionalSolver } from "./httpHelper.js";
import type { TrackerModule } from "./trackerModule.js";

export function parse1337xSearchHtml(
	html: string,
	indexer: Pick<Indexer, "id" | "name" | "baseUrl">,
): ReleaseCandidate[] {
	const base = (indexer.baseUrl || "https://1337x.to").replace(/\/+$/, "");
	const $ = cheerio.load(html);
	const results: ReleaseCandidate[] = [];

	$("table.table-list tbody tr").each((_i, el) => {
		const row = $(el);
		const titleLink = row.find("td.name a[href*='/torrent/']").first();
		const title = titleLink.text().trim();
		const detailHref = titleLink.attr("href");
		if (!title || !detailHref) return;

		const detailUrl = detailHref.startsWith("http") ? detailHref : `${base}${detailHref}`;
		const sizeRaw = row.find("td.size").clone().children().remove().end().text().trim();

		results.push({
			guid: detailUrl,
			title,
			downloadUrl: detailUrl,
			sizeBytes: parseSizeString(sizeRaw),
			seeders: Number.parseInt(row.find("td.seeds").text().trim(), 10) || 0,
			leechers: Number.parseInt(row.find("td.leeches").text().trim(), 10) || 0,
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

export function extract1337xMagnet(detailHtml: string): string | null {
	const $ = cheerio.load(detailHtml);
	return $("a[href^='magnet:']").first().attr("href") ?? null;
}

export const x1337Module: TrackerModule = {
	id: "1337x",
	name: "1337x",
	type: "public",
	defaultBaseUrl: "https://1337x.to",
	description: "Public general torrent tracker (2-step detail magnet resolution)",
	supportedMediaTypes: ["movie", "series", "music", "book"],
	requiredSettings: [],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const q = encodeURIComponent(query.query ?? "");
		const html = await fetchWithOptionalSolver(`${base}/sort-search/${q}/seeders/desc/1/`);
		return parse1337xSearchHtml(html, indexer);
	},
	async resolveDownload(_indexer, candidate): Promise<string> {
		if (candidate.magnetUrl) return candidate.magnetUrl;
		if (candidate.downloadUrl.startsWith("magnet:")) return candidate.downloadUrl;
		const html = await fetchWithOptionalSolver(candidate.downloadUrl);
		const magnet = extract1337xMagnet(html);
		if (!magnet) {
			throw new Error(`Could not resolve magnet link from 1337x detail page: ${candidate.downloadUrl}`);
		}
		return magnet;
	},
};
