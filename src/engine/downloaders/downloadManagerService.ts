import { join } from "node:path";
import { Inject, Injectable, OnDestroy } from "@tsed/di";
import { $log } from "@tsed/logger";
import { config } from "../../config/config.js";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { BlocklistItem } from "../../entities/blocklistItem.entity.js";
import { DownloadItem, type DownloadProtocol, type DownloadStatus } from "../../entities/downloadItem.entity.js";
import { ReleaseHistory } from "../../entities/releaseHistory.entity.js";
import { eventBus } from "../../events/eventBus.js";
import { IndexerService } from "../indexers/indexerService.js";
import type { ReleaseCandidate } from "../indexers/types.js";
import { NativeNzbEngine } from "./nativeNzbEngine.js";
import { NativeTorrentEngine } from "./nativeTorrentEngine.js";

export interface EnqueueReleaseInput {
	candidate: ReleaseCandidate;
	mediaId?: string | null;
	episodeId?: string | null;
	albumId?: string | null;
	bookId?: string | null;
	quality?: string | null;
	customFormatScore?: number;
	isPrivate?: boolean;
}

@Injectable()
export class DownloadManagerService implements OnDestroy {
	readonly torrentEngine: NativeTorrentEngine;
	readonly nzbEngine: NativeNzbEngine;
	private importCallback: ((download: DownloadItem) => Promise<void>) | null = null;

	constructor(
		@Inject(FetcherDataSource) private readonly ds: FetcherDataSource,
		@Inject(IndexerService) private readonly indexers?: IndexerService,
	) {
		this.torrentEngine = new NativeTorrentEngine(config.btPort);
		this.nzbEngine = new NativeNzbEngine();
	}

	onDownloadCompleted(cb: (download: DownloadItem) => Promise<void>): void {
		this.importCallback = cb;
	}

	async list(): Promise<DownloadItem[]> {
		return this.ds.getRepository(DownloadItem).find({ order: { addedAt: "DESC" } });
	}

	async getById(id: string): Promise<DownloadItem | null> {
		return this.ds.getRepository(DownloadItem).findOneBy({ id });
	}

	async isBlocklisted(guid?: string, infoHash?: string): Promise<boolean> {
		const repo = this.ds.getRepository(BlocklistItem);
		if (guid && (await repo.findOneBy({ guid }))) return true;
		if (infoHash && (await repo.findOneBy({ infoHash: infoHash.toLowerCase() }))) return true;
		return false;
	}

	async enqueueRelease(input: EnqueueReleaseInput): Promise<DownloadItem> {
		const { candidate } = input;
		if (await this.isBlocklisted(candidate.guid, candidate.infoHash)) {
			throw new Error(`Release '${candidate.title}' is blocklisted`);
		}

		const repo = this.ds.getRepository(DownloadItem);
		const historyRepo = this.ds.getRepository(ReleaseHistory);
		const protocol: DownloadProtocol = candidate.protocol;
		const clientType = protocol === "usenet" ? "native-nzb" : "native-bt";

		const resolvedUrl = this.indexers
			? await this.indexers.resolveDownloadUrl(candidate)
			: candidate.magnetUrl || candidate.downloadUrl;

		const item = await repo.save(
			repo.create({
				mediaId: input.mediaId ?? null,
				episodeId: input.episodeId ?? null,
				albumId: input.albumId ?? null,
				bookId: input.bookId ?? null,
				indexerId: candidate.indexerId || null,
				protocol,
				clientType,
				title: candidate.title,
				downloadUrl: resolvedUrl,
				status: "queued",
				sizeBytes: candidate.sizeBytes,
				isPrivate: Boolean(input.isPrivate),
			}),
		);

		await historyRepo.save(
			historyRepo.create({
				mediaId: input.mediaId ?? null,
				episodeId: input.episodeId ?? null,
				albumId: input.albumId ?? null,
				bookId: input.bookId ?? null,
				indexerId: candidate.indexerId || null,
				releaseTitle: candidate.title,
				guid: candidate.guid,
				protocol,
				sizeBytes: candidate.sizeBytes,
				quality: input.quality ?? null,
				customFormatScore: input.customFormatScore ?? 0,
				eventType: "grabbed",
			}),
		);

		eventBus.publish("download.queued", { id: item.id, title: item.title, protocol });

		const adapter = protocol === "usenet" ? this.nzbEngine : this.torrentEngine;
		try {
			const savePath = join(config.downloadDir, item.id);
			const added = await adapter.addDownload({
				url: item.downloadUrl,
				savePath,
				isPrivate: item.isPrivate,
			});
			item.externalId = added.externalId;
			item.savePath = added.savePath;
			item.status = "downloading";
			await repo.save(item);
		} catch (err) {
			item.status = "failed";
			item.errorMessage = err instanceof Error ? err.message : String(err);
			await repo.save(item);
			eventBus.publish("download.failed", { id: item.id, title: item.title, error: item.errorMessage });
		}

		return item;
	}

	async pollActiveDownloads(): Promise<void> {
		const repo = this.ds.getRepository(DownloadItem);
		const active = await repo.find({
			where: [{ status: "downloading" }, { status: "seeding" }, { status: "queued" }],
		});

		for (const item of active) {
			if (!item.externalId) continue;
			const adapter = item.protocol === "usenet" ? this.nzbEngine : this.torrentEngine;
			const live = await adapter.getStatus(item.externalId);
			if (!live) continue;

			if (live.error) {
				await this.failAndBlocklist(item, live.error);
				await adapter.remove(item.externalId, true);
				continue;
			}

			const nextStatus: DownloadStatus = live.done ? "completed" : item.status;
			item.progress = live.progress;
			item.sizeBytes = live.sizeBytes || item.sizeBytes;
			item.downloadedBytes = live.downloadedBytes;
			item.uploadedBytes = live.uploadedBytes;
			item.downloadSpeed = live.downloadSpeed;
			item.uploadSpeed = live.uploadSpeed;
			item.etaSeconds = live.etaSeconds;
			item.ratio = live.ratio;
			item.savePath = live.savePath || item.savePath;

			if (live.done && item.status !== "completed" && item.status !== "importing") {
				item.status = "importing";
				item.completedAt = new Date();
				await repo.save(item);
				eventBus.publish("download.completed", { id: item.id, title: item.title });
				if (this.importCallback) {
					try {
						await this.importCallback(item);
						item.status = item.protocol === "torrent" ? "seeding" : "completed";
					} catch (err) {
						$log.error({ event: "IMPORT_FAILED", downloadId: item.id, error: String(err) });
						item.status = "failed";
						item.errorMessage = err instanceof Error ? err.message : String(err);
					}
				} else {
					item.status = nextStatus;
				}
			}

			await repo.save(item);
			eventBus.publish("download.progress", {
				id: item.id,
				status: item.status,
				progress: item.progress,
				downloadSpeed: item.downloadSpeed,
				uploadSpeed: item.uploadSpeed,
				etaSeconds: item.etaSeconds,
			});
		}
	}

	async pause(id: string): Promise<DownloadItem | null> {
		const repo = this.ds.getRepository(DownloadItem);
		const item = await repo.findOneBy({ id });
		if (!item) return null;
		if (item.externalId) {
			const adapter = item.protocol === "usenet" ? this.nzbEngine : this.torrentEngine;
			await adapter.pause(item.externalId);
		}
		item.status = "paused";
		return repo.save(item);
	}

	async resume(id: string): Promise<DownloadItem | null> {
		const repo = this.ds.getRepository(DownloadItem);
		const item = await repo.findOneBy({ id });
		if (!item) return null;
		if (item.externalId) {
			const adapter = item.protocol === "usenet" ? this.nzbEngine : this.torrentEngine;
			await adapter.resume(item.externalId);
		}
		item.status = "downloading";
		return repo.save(item);
	}

	async remove(id: string, deleteFiles = false, blocklist = false): Promise<boolean> {
		const repo = this.ds.getRepository(DownloadItem);
		const item = await repo.findOneBy({ id });
		if (!item) return false;
		if (item.externalId) {
			const adapter = item.protocol === "usenet" ? this.nzbEngine : this.torrentEngine;
			await adapter.remove(item.externalId, deleteFiles);
		}
		if (blocklist) {
			await this.ds.getRepository(BlocklistItem).save(
				this.ds.getRepository(BlocklistItem).create({
					mediaId: item.mediaId,
					releaseTitle: item.title,
					infoHash: item.externalId,
					protocol: item.protocol,
					indexerId: item.indexerId,
					reason: "Manually blocklisted",
				}),
			);
		}
		await repo.delete({ id });
		return true;
	}

	private async failAndBlocklist(item: DownloadItem, reason: string): Promise<void> {
		item.status = "failed";
		item.errorMessage = reason;
		await this.ds.getRepository(DownloadItem).save(item);
		await this.ds.getRepository(BlocklistItem).save(
			this.ds.getRepository(BlocklistItem).create({
				mediaId: item.mediaId,
				releaseTitle: item.title,
				infoHash: item.externalId,
				protocol: item.protocol,
				indexerId: item.indexerId,
				reason,
			}),
		);
		eventBus.publish("download.failed", { id: item.id, title: item.title, error: reason });
	}

	async $onDestroy(): Promise<void> {
		await this.torrentEngine.destroy();
	}
}
