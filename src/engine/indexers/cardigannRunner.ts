import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import axios from "axios";
import * as cheerio from "cheerio";
import { load as loadYaml } from "js-yaml";
import { config } from "../../config/config.js";
import type { Indexer } from "../../entities/indexer.entity.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "./types.js";

export interface CardigannFieldSpec {
	selector?: string;
	attribute?: string;
	filters?: Array<{ name: string; args?: unknown }>;
	text?: string;
}

export interface CardigannDefinition {
	id: string;
	name: string;
	type: "public" | "private" | "semi-private";
	links: string[];
	caps?: {
		categorymappings?: Array<{ id: string | number; cat: string }>;
	};
	search: {
		paths: Array<{ path: string; method?: "get" | "post" }>;
		rows: { selector: string };
		fields: Record<string, CardigannFieldSpec>;
	};
}

export function loadCardigannDefinitions(dir = join(process.cwd(), "definitions")): Map<string, CardigannDefinition> {
	const map = new Map<string, CardigannDefinition>();
	try {
		const files = readdirSync(dir).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
		for (const file of files) {
			const raw = readFileSync(join(dir, file), "utf8");
			const def = loadYaml(raw) as CardigannDefinition;
			if (def?.id && def?.search?.rows?.selector) {
				map.set(def.id, def);
			}
		}
	} catch {
		// definitions directory optional in tests
	}
	return map;
}

export function parseSizeString(input: string): number {
	const match = input.trim().match(/^([\d.,]+)\s*(B|KB|KiB|MB|MiB|GB|GiB|TB|TiB)$/i);
	if (!match) return 0;
	const value = Number.parseFloat(match[1].replace(/,/g, ""));
	if (!Number.isFinite(value)) return 0;
	const unit = match[2].toUpperCase();
	const multipliers: Record<string, number> = {
		B: 1,
		KB: 1000,
		KIB: 1024,
		MB: 1000 ** 2,
		MIB: 1024 ** 2,
		GB: 1000 ** 3,
		GIB: 1024 ** 3,
		TB: 1000 ** 4,
		TIB: 1024 ** 4,
	};
	return Math.round(value * (multipliers[unit] ?? 1));
}

function applyTemplate(template: string, query: IndexerSearchQuery): string {
	const keywords = encodeURIComponent(query.query ?? "");
	return template
		.replace(/\{\{\s*\.Keywords\s*\}\}/g, keywords)
		.replace(/\{\{\s*\.Query\.Q\s*\}\}/g, keywords);
}

function extractField($: cheerio.CheerioAPI, row: cheerio.Cheerio<any>, spec?: CardigannFieldSpec): string {
	if (!spec) return "";
	if (spec.text !== undefined) return spec.text;
	const target = spec.selector ? row.find(spec.selector).first() : row;
	if (!target || target.length === 0) return "";
	let val = spec.attribute ? (target.attr(spec.attribute) ?? "") : target.text();
	val = val.trim();
	for (const filter of spec.filters ?? []) {
		if (filter.name === "trim") val = val.trim();
		if (filter.name === "regexp" && typeof filter.args === "string") {
			const m = val.match(new RegExp(filter.args));
			val = m?.[1] ?? m?.[0] ?? "";
		}
		if (filter.name === "prepend" && typeof filter.args === "string") {
			val = `${filter.args}${val}`;
		}
	}
	return val;
}

async function fetchHtmlWithOptionalSolver(url: string, timeoutMs = 15_000): Promise<string> {
	try {
		const res = await axios.get<string>(url, {
			timeout: timeoutMs,
			responseType: "text",
			headers: { "User-Agent": "FlixerFetcher/0.1" },
		});
		return res.data;
	} catch (err) {
		const status = axios.isAxiosError(err) ? err.response?.status : undefined;
		if ((status === 403 || status === 503) && config.flaresolverrUrl) {
			const solved = await axios.post<{ solution?: { response?: string } }>(
				`${config.flaresolverrUrl}/v1`,
				{ cmd: "request.get", url, maxTimeout: 30_000 },
				{ timeout: 35_000 },
			);
			if (solved.data?.solution?.response) {
				return solved.data.solution.response;
			}
		}
		throw err;
	}
}

export function parseCardigannHtml(
	html: string,
	def: CardigannDefinition,
	indexer: Pick<Indexer, "id" | "name" | "baseUrl">,
): ReleaseCandidate[] {
	const $ = cheerio.load(html);
	const baseUrl = (indexer.baseUrl || def.links[0] || "").replace(/\/+$/, "");
	const results: ReleaseCandidate[] = [];

	$(def.search.rows.selector).each((_idx, el) => {
		const row = $(el);
		const title = extractField($, row, def.search.fields.title);
		let downloadUrl = extractField($, row, def.search.fields.download) || extractField($, row, def.search.fields.magnet);
		const magnetUrl = extractField($, row, def.search.fields.magnet) || undefined;
		if (!title || (!downloadUrl && !magnetUrl)) return;

		if (downloadUrl && downloadUrl.startsWith("/")) {
			downloadUrl = `${baseUrl}${downloadUrl}`;
		}

		const sizeRaw = extractField($, row, def.search.fields.size);
		const seeders = Number.parseInt(extractField($, row, def.search.fields.seeders) || "0", 10) || 0;
		const leechers = Number.parseInt(extractField($, row, def.search.fields.leechers) || "0", 10) || 0;
		const dateRaw = extractField($, row, def.search.fields.date);
		const details = extractField($, row, def.search.fields.details);

		results.push({
			guid: details ? `${baseUrl}${details.startsWith("/") ? details : `/${details}`}` : `${indexer.id}:${title}`,
			title,
			downloadUrl: downloadUrl || magnetUrl!,
			magnetUrl,
			sizeBytes: parseSizeString(sizeRaw),
			seeders,
			leechers,
			protocol: "torrent",
			indexerId: indexer.id,
			indexerName: indexer.name,
			publishDate: dateRaw ? new Date(dateRaw) : new Date(),
			categories: [],
			flags: [],
		});
	});

	return results;
}

export async function queryCardigannIndexer(
	indexer: Indexer,
	def: CardigannDefinition,
	query: IndexerSearchQuery,
): Promise<ReleaseCandidate[]> {
	const baseUrl = (indexer.baseUrl || def.links[0] || "").replace(/\/+$/, "");
	const searchPath = def.search.paths[0];
	if (!searchPath) return [];
	const url = `${baseUrl}/${applyTemplate(searchPath.path, query).replace(/^\/+/, "")}`;
	const html = await fetchHtmlWithOptionalSolver(url);
	return parseCardigannHtml(html, def, indexer);
}
