import * as cheerio from "cheerio";
import type { Indexer } from "../../../entities/indexer.entity.js";
import { parseSizeString } from "../cardigannRunner.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchWithOptionalSolver } from "./httpHelper.js";
import type { TrackerModule } from "./trackerModule.js";

export function parseNyaaHtml(html: string, indexer: Pick<Indexer, "id" | "name" | "baseUrl">): ReleaseCandidate[] {
	const base = (indexer.baseUrl || "https://nyaa.si").replace(/\/+$/, "");
	const $ = cheerio.load(html);
	const results: ReleaseCandidate[] = [];

	$("table.torrent-list tbody tr").each((_i, el) => {
		const row = $(el);
		const titleLink = row.find("td:nth-child(2) a:last-child").first();
		const title = titleLink.text().trim();
		const details = titleLink.attr("href") ?? "";
		const dlRel = row.find("td:nth-child(3) a[href$='.torrent']").attr("href") ?? "";
		const magnetUrl = row.find("td:nth-child(3) a[href^='magnet:']").attr("href");
		if (!title || (!dlRel && !magnetUrl)) return;

		const downloadUrl = dlRel ? (dlRel.startsWith("http") ? dlRel : `${base}${dlRel}`) : magnetUrl!;
		results.push({
			guid: details ? `${base}${details}` : `${indexer.id}:${title}`,
			title,
			downloadUrl,
			magnetUrl,
			sizeBytes: parseSizeString(row.find("td:nth-child(4)").text()),
			seeders: Number.parseInt(row.find("td:nth-child(6)").text().trim(), 10) || 0,
			leechers: Number.parseInt(row.find("td:nth-child(7)").text().trim(), 10) || 0,
			protocol: "torrent",
			indexerId: indexer.id,
			indexerName: indexer.name,
			publishDate: new Date(row.find("td:nth-child(5)").text().trim() || Date.now()),
			categories: [5070],
			flags: [],
		});
	});

	return results;
}

export const nyaaModule: TrackerModule = {
	id: "nyaa",
	name: "Nyaa",
	type: "public",
	defaultBaseUrl: "https://nyaa.si",
	description: "Public anime & East Asian media torrent tracker",
	supportedMediaTypes: ["series", "movie", "music", "book"],
	requiredSettings: [],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const q = encodeURIComponent(query.query ?? "");
		const html = await fetchWithOptionalSolver(`${base}/?f=0&c=0_0&q=${q}&s=seeders&o=desc`);
		return parseNyaaHtml(html, indexer);
	},
};
