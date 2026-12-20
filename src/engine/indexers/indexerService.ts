import { Inject, Injectable } from "@tsed/di";
import { $log } from "@tsed/logger";
import { config } from "../../config/config.js";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { FetcherSetting } from "../../entities/fetcherSetting.entity.js";
import { Indexer } from "../../entities/indexer.entity.js";
import { eventBus } from "../../events/eventBus.js";
import { loadCardigannDefinitions, queryCardigannIndexer, type CardigannDefinition } from "./cardigannRunner.js";
import { runWithNetworkContext } from "./modules/httpHelper.js";
import { getTrackerModule, listTrackerModules } from "./modules/registry.js";
import type { TrackerSettingField } from "./modules/trackerModule.js";
import { queryRssIndexer, queryTorznabIndexer } from "./torznabClient.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "./types.js";

@Injectable()
export class IndexerService {
	private definitions: Map<string, CardigannDefinition>;

	constructor(@Inject(FetcherDataSource) private readonly ds: FetcherDataSource) {
		this.definitions = loadCardigannDefinitions();
	}

	getAvailableDefinitions(): Array<{
		id: string;
		name: string;
		type: string;
		protocol: "module" | "cardigann";
		defaultBaseUrl?: string;
		description?: string;
		supportedMediaTypes?: string[];
		requiredSettings: TrackerSettingField[];
	}> {
		const modules = listTrackerModules().map((m) => ({
			id: m.id,
			name: m.name,
			type: m.type,
			protocol: "module" as const,
			defaultBaseUrl: m.defaultBaseUrl,
			description: m.description,
			supportedMediaTypes: m.supportedMediaTypes,
			requiredSettings: m.requiredSettings,
		}));
		const cardigannOnly = Array.from(this.definitions.values())
			.filter((d) => !getTrackerModule(d.id))
			.map((d) => ({
				id: d.id,
				name: d.name,
				type: d.type,
				protocol: "cardigann" as const,
				requiredSettings: [],
			}));
		return [...modules, ...cardigannOnly];
	}

	async list(): Promise<Indexer[]> {
		return this.ds.getRepository(Indexer).find({ order: { priority: "ASC", name: "ASC" } });
	}

	async getById(id: string): Promise<Indexer | null> {
		return this.ds.getRepository(Indexer).findOneBy({ id });
	}

	async create(input: Partial<Indexer>): Promise<Indexer> {
		const repo = this.ds.getRepository(Indexer);
		const entity = repo.create({
			name: input.name ?? "New Indexer",
			protocol: input.protocol ?? "torznab",
			baseUrl: input.baseUrl ?? "",
			apiKey: input.apiKey ?? "",
			definitionId: input.definitionId ?? null,
			categories: input.categories ?? [],
			settings: input.settings ?? {},
			priority: input.priority ?? 25,
			enableRss: input.enableRss ?? true,
			enableInteractiveSearch: input.enableInteractiveSearch ?? true,
			enableAutomaticSearch: input.enableAutomaticSearch ?? true,
			enabled: input.enabled ?? true,
			seedRatioLimit: input.seedRatioLimit ?? null,
			seedTimeMinutes: input.seedTimeMinutes ?? null,
		});
		return repo.save(entity);
	}

	async update(id: string, input: Partial<Indexer>): Promise<Indexer | null> {
		const repo = this.ds.getRepository(Indexer);
		const existing = await repo.findOneBy({ id });
		if (!existing) return null;
		Object.assign(existing, input);
		return repo.save(existing);
	}

	async remove(id: string): Promise<boolean> {
		const res = await this.ds.getRepository(Indexer).delete({ id });
		return (res.affected ?? 0) > 0;
	}

	async testIndexer(id: string): Promise<{ ok: boolean; count: number; error?: string }> {
		const indexer = await this.getById(id);
		if (!indexer) return { ok: false, count: 0, error: "Indexer not found" };
		try {
			const results = await this.querySingleIndexer(indexer, { mediaType: "movie", query: "test", limit: 5 });
			await this.recordSuccess(indexer);
			return { ok: true, count: results.length };
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			await this.recordFailure(indexer, msg);
			return { ok: false, count: 0, error: msg };
		}
	}

	async search(query: IndexerSearchQuery, mode: "interactive" | "automatic" | "rss" = "interactive"): Promise<ReleaseCandidate[]> {
		const now = new Date();
		const indexers = (await this.list()).filter((idx) => {
			if (!idx.enabled) return false;
			if (idx.disabledUntil && idx.disabledUntil > now) return false;
			if (mode === "interactive" && !idx.enableInteractiveSearch) return false;
			if (mode === "automatic" && !idx.enableAutomaticSearch) return false;
			if (mode === "rss" && !idx.enableRss) return false;
			return true;
		});

		const settled = await Promise.allSettled(
			indexers.map(async (indexer) => {
				const budgetMs = indexer.useFlaresolverr ? 20_000 : 8_000;
				let timer: NodeJS.Timeout | undefined;
				try {
					const items = await Promise.race([
						this.querySingleIndexer(indexer, query),
						new Promise<never>((_resolve, reject) => {
							timer = setTimeout(() => reject(new Error(`Tracker timed out after ${budgetMs}ms`)), budgetMs);
						}),
					]);
					await this.recordSuccess(indexer);
					return items;
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					await this.recordFailure(indexer, msg);
					$log.warn({ event: "INDEXER_QUERY_FAILED", indexer: indexer.name, error: msg });
					return [];
				} finally {
					if (timer) clearTimeout(timer);
				}
			}),
		);

		const all: ReleaseCandidate[] = [];
		const seenGuids = new Set<string>();
		for (const res of settled) {
			if (res.status !== "fulfilled") continue;
			for (const item of res.value) {
				const dedupeKey = `${item.indexerId}:${item.guid}`;
				if (seenGuids.has(dedupeKey)) continue;
				seenGuids.add(dedupeKey);
				all.push(item);
			}
		}
		return all;
	}

	private async resolveNetworkContext(indexer: Indexer): Promise<{ flaresolverrUrl: string | null; proxyUrl: string | null }> {
		const rows = await this.ds.getRepository(FetcherSetting).find({
			where: [{ key: "flaresolverrEnabled" }, { key: "flaresolverrUrl" }, { key: "proxyEnabled" }, { key: "proxyUrl" }],
		});
		const map = new Map(rows.map((r) => [r.key, r.value]));

		let flaresolverrUrl: string | null = null;
		if (indexer.useFlaresolverr) {
			const solverEnabled = map.has("flaresolverrEnabled") ? map.get("flaresolverrEnabled") === "true" : Boolean(config.flaresolverrUrl);
			if (solverEnabled) {
				flaresolverrUrl = (map.get("flaresolverrUrl") ?? config.flaresolverrUrl ?? "").trim().replace(/\/+$/, "") || null;
			}
		}

		let proxyUrl: string | null = null;
		if (indexer.useProxy) {
			const override = indexer.proxyUrl?.trim();
			if (override) {
				proxyUrl = override;
			} else {
				const envProxy = process.env.FETCHER_PROXY_URL?.trim() || "";
				const proxyEnabled = map.has("proxyEnabled") ? map.get("proxyEnabled") === "true" : Boolean(envProxy);
				if (proxyEnabled) {
					proxyUrl = (map.get("proxyUrl") ?? envProxy).trim() || null;
				}
			}
		}

		return { flaresolverrUrl, proxyUrl };
	}

	async querySingleIndexer(indexer: Indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]> {
		const ctx = await this.resolveNetworkContext(indexer);
		return runWithNetworkContext(ctx, async () => {
			if (indexer.protocol === "module") {
				const mod = getTrackerModule(indexer.definitionId);
				if (!mod) {
					throw new Error(`Tracker module '${indexer.definitionId ?? ""}' not found`);
				}
				return mod.search(indexer, query);
			}
			if (indexer.protocol === "cardigann") {
				const def = indexer.definitionId ? this.definitions.get(indexer.definitionId) : undefined;
				if (!def) {
					throw new Error(`Cardigann definition '${indexer.definitionId ?? ""}' not found`);
				}
				return queryCardigannIndexer(indexer, def, query);
			}
			if (indexer.protocol === "rss") {
				return queryRssIndexer(indexer, query);
			}
			return queryTorznabIndexer(indexer, query);
		});
	}

	async resolveDownloadUrl(candidate: ReleaseCandidate): Promise<string> {
		if (candidate.magnetUrl) return candidate.magnetUrl;
		if (candidate.indexerId) {
			const indexer = await this.getById(candidate.indexerId);
			if (indexer?.protocol === "module") {
				const mod = getTrackerModule(indexer.definitionId);
				if (mod?.resolveDownload) {
					return mod.resolveDownload(indexer, candidate);
				}
			}
		}
		return candidate.downloadUrl;
	}

	private async recordSuccess(indexer: Indexer): Promise<void> {
		if (indexer.failureCount === 0 && indexer.healthStatus === "healthy") return;
		await this.ds.getRepository(Indexer).update(indexer.id, {
			failureCount: 0,
			healthStatus: "healthy",
			lastError: null,
			disabledUntil: null,
		});
		eventBus.publish("indexer.health", { indexerId: indexer.id, name: indexer.name, status: "healthy" });
	}

	private async recordFailure(indexer: Indexer, error: string): Promise<void> {
		const failureCount = indexer.failureCount + 1;
		const backoffMinutes = Math.min(60, 2 ** Math.min(failureCount, 6));
		const disabledUntil = failureCount >= 3 ? new Date(Date.now() + backoffMinutes * 60_000) : null;
		const healthStatus = failureCount >= 3 ? "disabled" : "degraded";
		await this.ds.getRepository(Indexer).update(indexer.id, {
			failureCount,
			healthStatus,
			lastError: error,
			disabledUntil,
		});
		eventBus.publish("indexer.health", { indexerId: indexer.id, name: indexer.name, status: healthStatus, error });
	}
}
