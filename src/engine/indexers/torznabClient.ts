import axios from "axios";
import { XMLBuilder, XMLParser } from "fast-xml-parser";
import type { DownloadProtocol } from "../../entities/downloadItem.entity.js";
import type { Indexer } from "../../entities/indexer.entity.js";
import { getActiveProxyAgents } from "./modules/httpHelper.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "./types.js";

const xmlParser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: "@_",
	isArray: (name) => name === "item" || name === "torznab:attr" || name === "newznab:attr",
});

const xmlBuilder = new XMLBuilder({
	ignoreAttributes: false,
	attributeNamePrefix: "@_",
	format: true,
});

function parseHumanSize(raw: unknown): number {
	if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
	if (typeof raw !== "string") return 0;
	const num = Number(raw);
	if (Number.isFinite(num)) return Math.max(0, Math.round(num));
	return 0;
}

export function parseTorznabXml(
	xml: string,
	indexer: Pick<Indexer, "id" | "name" | "protocol">,
): ReleaseCandidate[] {
	const parsed = xmlParser.parse(xml) as {
		rss?: { channel?: { item?: Record<string, unknown>[] } };
		error?: { "@_code"?: string; "@_description"?: string };
	};
	if (parsed?.error) {
		throw new Error(`Indexer error ${parsed.error["@_code"] ?? ""}: ${parsed.error["@_description"] ?? "Unknown error"}`);
	}
	const items = parsed?.rss?.channel?.item ?? [];
	const protocol: DownloadProtocol = indexer.protocol === "newznab" ? "usenet" : "torrent";

	return items.map((item): ReleaseCandidate => {
		const attrs = new Map<string, string>();
		const rawAttrs = [
			...((item["torznab:attr"] as Array<Record<string, string>> | undefined) ?? []),
			...((item["newznab:attr"] as Array<Record<string, string>> | undefined) ?? []),
		];
		for (const attr of rawAttrs) {
			const name = attr["@_name"]?.toLowerCase();
			const value = attr["@_value"];
			if (name && value !== undefined) {
				attrs.set(name, String(value));
			}
		}

		const enclosure = item.enclosure as Record<string, unknown> | undefined;
		const downloadUrl =
			(typeof enclosure?.["@_url"] === "string" ? enclosure["@_url"] : "") ||
			(typeof item.link === "string" ? item.link : "") ||
			attrs.get("magneturl") ||
			"";

		const guidRaw = item.guid;
		const guid =
			typeof guidRaw === "string"
				? guidRaw
				: typeof (guidRaw as Record<string, unknown>)?.["#text"] === "string"
					? String((guidRaw as Record<string, unknown>)["#text"])
					: downloadUrl || String(item.title ?? "");

		const sizeBytes =
			parseHumanSize(attrs.get("size")) ||
			parseHumanSize(enclosure?.["@_length"]) ||
			parseHumanSize(item.size);

		const downloadVolumeFactor = Number.parseFloat(attrs.get("downloadvolumefactor") ?? "1");
		const isFreeleech = Number.isFinite(downloadVolumeFactor) && downloadVolumeFactor === 0;
		const flags: string[] = [];
		if (isFreeleech) flags.push("freeleech");

		return {
			guid,
			title: String(item.title ?? "Unknown Release"),
			downloadUrl,
			magnetUrl: attrs.get("magneturl") || (downloadUrl.startsWith("magnet:") ? downloadUrl : undefined),
			infoHash: attrs.get("infohash")?.toLowerCase(),
			sizeBytes,
			seeders: Number.parseInt(attrs.get("seeders") ?? "0", 10) || 0,
			leechers: Number.parseInt(attrs.get("leechers") ?? attrs.get("peers") ?? "0", 10) || 0,
			protocol,
			indexerId: indexer.id,
			indexerName: indexer.name,
			publishDate: item.pubDate ? new Date(String(item.pubDate)) : new Date(),
			categories: attrs.get("category") ? [Number.parseInt(attrs.get("category")!, 10) || 0] : [],
			imdbId: attrs.get("imdbid") ?? attrs.get("imdb"),
			tmdbId: attrs.get("tmdbid"),
			tvdbId: attrs.get("tvdbid"),
			isFreeleech,
			flags,
		};
	});
}

export function buildTorznabXml(releases: ReleaseCandidate[], title = "Flixer Fetcher"): string {
	const items = releases.map((rel) => ({
		title: rel.title,
		guid: { "@_isPermaLink": "false", "#text": rel.guid },
		link: rel.downloadUrl,
		pubDate: rel.publishDate.toUTCString(),
		size: rel.sizeBytes,
		enclosure: {
			"@_url": rel.downloadUrl,
			"@_length": rel.sizeBytes,
			"@_type": rel.protocol === "usenet" ? "application/x-nzb" : "application/x-bittorrent",
		},
		"torznab:attr": [
			{ "@_name": "size", "@_value": String(rel.sizeBytes) },
			{ "@_name": "seeders", "@_value": String(rel.seeders) },
			{ "@_name": "peers", "@_value": String(rel.seeders + rel.leechers) },
			...(rel.infoHash ? [{ "@_name": "infohash", "@_value": rel.infoHash }] : []),
			...(rel.magnetUrl ? [{ "@_name": "magneturl", "@_value": rel.magnetUrl }] : []),
		],
	}));

	return `<?xml version="1.0" encoding="UTF-8"?>\n${xmlBuilder.build({
		rss: {
			"@_version": "2.0",
			"@_xmlns:atom": "http://www.w3.org/2005/Atom",
			"@_xmlns:torznab": "http://torznab.com/schemas/2015/feed",
			channel: {
				title,
				description: "Unified Torznab/Newznab feed from flixer-fetcher",
				item: items,
			},
		},
	})}`;
}

export async function queryTorznabIndexer(
	indexer: Indexer,
	query: IndexerSearchQuery,
	timeoutMs = 15_000,
): Promise<ReleaseCandidate[]> {
	const base = indexer.baseUrl.replace(/\/+$/, "");
	const endpoint = base.endsWith("/api") ? base : `${base}/api`;

	const params: Record<string, string> = {
		apikey: indexer.apiKey,
	};

	switch (query.mediaType) {
		case "movie":
			params.t = "movie";
			if (query.imdbId) params.imdbid = query.imdbId.replace(/^tt/, "");
			if (query.tmdbId) params.tmdbid = String(query.tmdbId);
			break;
		case "series":
			params.t = "tvsearch";
			if (query.tvdbId) params.tvdbid = String(query.tvdbId);
			if (query.imdbId) params.imdbid = query.imdbId.replace(/^tt/, "");
			if (query.season !== undefined) params.season = String(query.season);
			if (query.episode !== undefined) params.ep = String(query.episode);
			break;
		case "music":
			params.t = "music";
			if (query.artist) params.artist = query.artist;
			if (query.album) params.album = query.album;
			break;
		case "book":
			params.t = "book";
			if (query.author) params.author = query.author;
			if (query.book) params.title = query.book;
			break;
	}

	if (query.query) {
		params.q = query.query;
	}
	const cats = query.categories?.length ? query.categories : indexer.categories;
	if (cats.length > 0) {
		params.cat = cats.join(",");
	}
	if (query.limit) {
		params.limit = String(query.limit);
	}

	const response = await axios.get<string>(endpoint, {
		params,
		timeout: timeoutMs,
		responseType: "text",
		headers: { Accept: "application/xml, application/rss+xml, text/xml" },
		...getActiveProxyAgents(),
	});

	return parseTorznabXml(response.data, indexer);
}

export async function queryRssIndexer(
	indexer: Indexer,
	query: IndexerSearchQuery,
	timeoutMs = 15_000,
): Promise<ReleaseCandidate[]> {
	const response = await axios.get<string>(indexer.baseUrl, {
		timeout: timeoutMs,
		responseType: "text",
		headers: {
			Accept: "application/rss+xml, application/xml, text/xml",
			...(indexer.apiKey ? { "X-Api-Key": indexer.apiKey } : {}),
		},
		...getActiveProxyAgents(),
	});
	const candidates = parseTorznabXml(response.data, indexer);
	const rawQuery = query.query?.trim().toLowerCase();
	if (!rawQuery || rawQuery === "test") {
		return query.limit ? candidates.slice(0, query.limit) : candidates;
	}
	const tokens = rawQuery.split(/\s+/).filter(Boolean);
	const filtered = candidates.filter((c) => {
		const hay = c.title.toLowerCase();
		return tokens.every((t) => hay.includes(t));
	});
	return query.limit ? filtered.slice(0, query.limit) : filtered;
}
