import { mkdirSync } from "node:fs";
import type { AddDownloadOptions, DownloadClientAdapter, LiveDownloadStatus } from "./downloadClientAdapter.js";
import { hasSuspiciousFiles } from "./downloadClientAdapter.js";

interface WebTorrentLike {
	add(
		torrentId: string,
		opts: Record<string, unknown>,
		cb?: (torrent: TorrentLike) => void,
	): TorrentLike;
	get(torrentId: string): Promise<TorrentLike | null> | TorrentLike | null;
	throttleDownload?(rate: number): void;
	throttleUpload?(rate: number): void;
	destroy(cb?: (err?: Error) => void): void;
}

interface TorrentLike {
	infoHash: string;
	name: string;
	path: string;
	progress: number;
	length: number;
	downloaded: number;
	uploaded: number;
	downloadSpeed: number;
	uploadSpeed: number;
	timeRemaining: number;
	ratio: number;
	done: boolean;
	paused: boolean;
	private?: boolean;
	files: Array<{ name: string; path: string }>;
	pause(): void;
	resume(): void;
	destroy(opts?: { destroyStore?: boolean }, cb?: () => void): void;
}

export class NativeTorrentEngine implements DownloadClientAdapter {
	readonly protocol = "torrent" as const;
	private client: WebTorrentLike | null = null;
	private torrents = new Map<string, TorrentLike>();
	private dlLimit = -1;
	private ulLimit = -1;

	constructor(private readonly btPort = 6881) {}

	private async ensureClient(): Promise<WebTorrentLike> {
		if (this.client) return this.client;
		const mod = await import("webtorrent");
		const WebTorrent = (mod.default ?? mod) as unknown as new (opts?: Record<string, unknown>) => WebTorrentLike;
		this.client = new WebTorrent({
			torrentPort: this.btPort,
			dht: true,
			lsd: true,
		});
		if (this.dlLimit >= 0) this.client.throttleDownload?.(this.dlLimit);
		if (this.ulLimit >= 0) this.client.throttleUpload?.(this.ulLimit);
		(this.client as unknown as { on?: (ev: string, fn: (err: unknown) => void) => void }).on?.("error", (err) => {
			console.error("[NativeTorrentEngine] WebTorrent client error:", err);
		});
		return this.client;
	}

	async addDownload(opts: AddDownloadOptions): Promise<{ externalId: string; savePath: string }> {
		mkdirSync(opts.savePath, { recursive: true });
		const client = await this.ensureClient();

		return new Promise((resolve, reject) => {
			let settled = false;
			let checkTimer: NodeJS.Timeout | null = null;
			const timer = setTimeout(() => {
				if (!settled) {
					settled = true;
					if (checkTimer) clearInterval(checkTimer);
					reject(new Error("Timed out waiting for torrent metadata"));
				}
			}, 30_000);

			const finish = (ready: { infoHash: string; path?: string }) => {
				if (settled || !ready?.infoHash) return;
				settled = true;
				clearTimeout(timer);
				if (checkTimer) clearInterval(checkTimer);
				this.torrents.set(ready.infoHash, ready as never);
				resolve({ externalId: ready.infoHash, savePath: ready.path || opts.savePath });
			};

			const torrent = client.add(
				opts.url,
				{
					path: opts.savePath,
					dht: opts.isPrivate ? false : true,
					lsd: opts.isPrivate ? false : true,
				},
				(ready) => finish(ready),
			);

			if (torrent && typeof (torrent as unknown as { on?: unknown }).on === "function") {
				(torrent as unknown as { on: (ev: string, fn: (err: unknown) => void) => void }).on("error", (err) => {
					if (settled) return;
					settled = true;
					clearTimeout(timer);
					if (checkTimer) clearInterval(checkTimer);
					reject(err instanceof Error ? err : new Error(String(err)));
				});
			}

			if (torrent?.infoHash) {
				finish(torrent);
			} else if (torrent) {
				checkTimer = setInterval(() => {
					if (torrent.infoHash) finish(torrent);
				}, 50);
			}
		});
	}

	async getStatus(externalId: string): Promise<LiveDownloadStatus | null> {
		let torrent = this.torrents.get(externalId) ?? null;
		if (!torrent && this.client) {
			torrent = (await this.client.get(externalId)) ?? null;
			if (torrent) this.torrents.set(externalId, torrent);
		}
		if (!torrent) return null;

		const files = (torrent.files ?? []).map((f) => f.path || f.name);
		const suspicious = hasSuspiciousFiles(files);

		return {
			externalId: torrent.infoHash,
			progress: Math.round((torrent.progress || 0) * 1000) / 10,
			sizeBytes: torrent.length || 0,
			downloadedBytes: torrent.downloaded || 0,
			uploadedBytes: torrent.uploaded || 0,
			downloadSpeed: Math.round(torrent.downloadSpeed || 0),
			uploadSpeed: Math.round(torrent.uploadSpeed || 0),
			etaSeconds: Number.isFinite(torrent.timeRemaining) ? Math.round(torrent.timeRemaining / 1000) : null,
			ratio: Number.isFinite(torrent.ratio) ? Math.round(torrent.ratio * 100) / 100 : 0,
			done: Boolean(torrent.done),
			savePath: torrent.path,
			files,
			error: suspicious ?? undefined,
		};
	}

	async pause(externalId: string): Promise<void> {
		const torrent = this.torrents.get(externalId);
		torrent?.pause();
	}

	async resume(externalId: string): Promise<void> {
		const torrent = this.torrents.get(externalId);
		torrent?.resume();
	}

	async remove(externalId: string, deleteFiles = false): Promise<void> {
		const torrent = this.torrents.get(externalId);
		if (!torrent) return;
		this.torrents.delete(externalId);
		await new Promise<void>((resolve) => {
			torrent.destroy({ destroyStore: deleteFiles }, () => resolve());
		});
	}

	async setSpeedLimits(downloadBytesPerSec: number, uploadBytesPerSec: number): Promise<void> {
		this.dlLimit = downloadBytesPerSec;
		this.ulLimit = uploadBytesPerSec;
		this.client?.throttleDownload?.(downloadBytesPerSec);
		this.client?.throttleUpload?.(uploadBytesPerSec);
	}

	async destroy(): Promise<void> {
		if (!this.client) return;
		const client = this.client;
		this.client = null;
		this.torrents.clear();
		await new Promise<void>((resolve) => {
			client.destroy(() => resolve());
		});
	}
}
