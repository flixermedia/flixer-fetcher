import * as cheerio from "cheerio";
import type { Indexer } from "../../../entities/indexer.entity.js";
import { parseSizeString } from "../cardigannRunner.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchWithOptionalSolver } from "./httpHelper.js";
import { validateTrackerSettings, type TrackerModule } from "./trackerModule.js";

export function parseIpTorrentsHtml(
	html: string,
	indexer: Pick<Indexer, "id" | "name" | "baseUrl">,
): ReleaseCandidate[] {
	const base = (indexer.baseUrl || "https://iptorrents.com").replace(/\/+$/, "");
	const $ = cheerio.load(html);
	const results: ReleaseCandidate[] = [];

	$("table#torrents tbody tr").each((_i, el) => {
		const row = $(el);
		const titleLink = row.find("a.t_title").first();
		const title = titleLink.text().trim();
		const details = titleLink.attr("href") ?? "";
		const dlHref = row.find("a[href*='/download.php/']").attr("href") ?? "";
		if (!title || !dlHref) return;

		const isFreeleech = row.find("span.free").length > 0;
		const cells = row.find("td");
		const sizeRaw = cells.eq(5).text().trim();
		const seeders = Number.parseInt(cells.eq(7).text().trim(), 10) || 0;
		const leechers = Number.parseInt(cells.eq(8).text().trim(), 10) || 0;

		results.push({
			guid: details ? `${base}${details}` : `${indexer.id}:${title}`,
			title,
			downloadUrl: dlHref.startsWith("http") ? dlHref : `${base}${dlHref}`,
			sizeBytes: parseSizeString(sizeRaw),
			seeders,
			leechers,
			protocol: "torrent",
			indexerId: indexer.id,
			indexerName: indexer.name,
			publishDate: new Date(),
			categories: [],
			isFreeleech,
			flags: isFreeleech ? ["freeleech"] : [],
		});
	});

	return results;
}

export const ipTorrentsModule: TrackerModule = {
	id: "iptorrents",
	name: "IPTorrents",
	type: "private",
	defaultBaseUrl: "https://iptorrents.com",
	description: "Private general tracker (requires uid/pass cookie)",
	supportedMediaTypes: ["movie", "series", "music", "book"],
	requiredSettings: [{ key: "cookie", label: "Cookie (uid=...; pass=...)", type: "secret", required: true }],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		validateTrackerSettings(this, indexer);
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const q = encodeURIComponent(query.query ?? "");
		const html = await fetchWithOptionalSolver(`${base}/t?q=${q}`, {
			headers: { Cookie: String(indexer.settings.cookie) },
		});
		return parseIpTorrentsHtml(html, indexer);
	},
};
