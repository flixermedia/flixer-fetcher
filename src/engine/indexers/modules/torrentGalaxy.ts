import * as cheerio from "cheerio";
import type { Indexer } from "../../../entities/indexer.entity.js";
import { parseSizeString } from "../cardigannRunner.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchWithOptionalSolver } from "./httpHelper.js";
import type { TrackerModule } from "./trackerModule.js";

export function parseTorrentGalaxyHtml(
	html: string,
	indexer: Pick<Indexer, "id" | "name" | "baseUrl">,
): ReleaseCandidate[] {
	const base = (indexer.baseUrl || "https://torrentgalaxy.to").replace(/\/+$/, "");
	const $ = cheerio.load(html);
	const results: ReleaseCandidate[] = [];

	$("div.tgxtablerow").each((_i, el) => {
		const row = $(el);
		const titleLink = row.find("a.txlight[href*='/torrent/']").first();
		const title = titleLink.text().trim() || titleLink.attr("title")?.trim() || "";
		const details = titleLink.attr("href") ?? "";
		const dlHref = row.find("a[href$='.torrent'], a[href*='/get/']").attr("href") ?? "";
		const magnetUrl = row.find("a[href^='magnet:']").attr("href");
		if (!title || (!dlHref && !magnetUrl)) return;

		const downloadUrl = dlHref ? (dlHref.startsWith("http") ? dlHref : `${base}${dlHref}`) : magnetUrl!;
		const sizeText = row.find("span.badge.badge-secondary").first().text();
		const seedText = row.find("span[title='Seeders/Leechers'] font:first-child").text();
		const leechText = row.find("span[title='Seeders/Leechers'] font:last-child").text();

		results.push({
			guid: details ? `${base}${details}` : `${indexer.id}:${title}`,
			title,
			downloadUrl,
			magnetUrl,
			sizeBytes: parseSizeString(sizeText),
			seeders: Number.parseInt(seedText.trim(), 10) || 0,
			leechers: Number.parseInt(leechText.trim(), 10) || 0,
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

export const torrentGalaxyModule: TrackerModule = {
	id: "torrentgalaxy",
	name: "TorrentGalaxy",
	type: "public",
	defaultBaseUrl: "https://torrentgalaxy.to",
	description: "Public general torrent tracker",
	supportedMediaTypes: ["movie", "series", "music", "book"],
	requiredSettings: [],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const q = encodeURIComponent(query.query ?? "");
		const html = await fetchWithOptionalSolver(`${base}/torrents.php?search=${q}&sort=seeders&order=desc`);
		return parseTorrentGalaxyHtml(html, indexer);
	},
};
