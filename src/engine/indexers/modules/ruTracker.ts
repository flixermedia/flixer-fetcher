import * as cheerio from "cheerio";
import type { Indexer } from "../../../entities/indexer.entity.js";
import { parseSizeString } from "../cardigannRunner.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";
import { fetchWithOptionalSolver } from "./httpHelper.js";
import { validateTrackerSettings, type TrackerModule } from "./trackerModule.js";

export function parseRuTrackerHtml(
	html: string,
	indexer: Pick<Indexer, "id" | "name" | "baseUrl">,
): ReleaseCandidate[] {
	const base = (indexer.baseUrl || "https://rutracker.org/forum").replace(/\/+$/, "");
	const $ = cheerio.load(html);
	const results: ReleaseCandidate[] = [];

	$("table#tor-tbl tbody tr.tCenter").each((_i, el) => {
		const row = $(el);
		const titleLink = row.find("a.tLink").first();
		const title = titleLink.text().trim();
		const topicHref = titleLink.attr("href") ?? "";
		const dlHref = row.find("a.tr-dl").attr("href") ?? "";
		if (!title || !dlHref) return;

		const sizeText = row.find("td.tor-size").text().replace(/\u00a0/g, " ").trim();
		const seedText = row.find("b.seedmed").text().trim();
		const leechText = row.find("td.leechmed").text().trim();

		results.push({
			guid: topicHref ? `${base}/${topicHref.replace(/^\/+/, "")}` : `${indexer.id}:${title}`,
			title,
			downloadUrl: dlHref.startsWith("http") ? dlHref : `${base}/${dlHref.replace(/^\/+/, "")}`,
			sizeBytes: parseSizeString(sizeText),
			seeders: Number.parseInt(seedText, 10) || 0,
			leechers: Number.parseInt(leechText, 10) || 0,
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

export const ruTrackerModule: TrackerModule = {
	id: "rutracker",
	name: "RuTracker",
	type: "semi-private",
	defaultBaseUrl: "https://rutracker.org/forum",
	description: "Semi-private general tracker (requires authenticated session cookie)",
	supportedMediaTypes: ["movie", "series", "music", "book"],
	requiredSettings: [{ key: "cookie", label: "Session Cookie", type: "secret", required: true }],
	async search(indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		validateTrackerSettings(this, indexer);
		const base = (indexer.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
		const q = encodeURIComponent(query.query ?? "");
		const html = await fetchWithOptionalSolver(`${base}/tracker.php?nm=${q}`, {
			headers: { Cookie: String(indexer.settings.cookie) },
		});
		return parseRuTrackerHtml(html, indexer);
	},
};
