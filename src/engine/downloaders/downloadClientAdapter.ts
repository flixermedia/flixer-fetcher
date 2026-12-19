import type { DownloadProtocol } from "../../entities/downloadItem.entity.js";

export interface AddDownloadOptions {
	url: string;
	savePath: string;
	isPrivate?: boolean;
	seedRatioLimit?: number | null;
	seedTimeMinutes?: number | null;
}

export interface LiveDownloadStatus {
	externalId: string;
	progress: number;
	sizeBytes: number;
	downloadedBytes: number;
	uploadedBytes: number;
	downloadSpeed: number;
	uploadSpeed: number;
	etaSeconds: number | null;
	ratio: number;
	done: boolean;
	savePath: string;
	files: string[];
	error?: string;
}

export interface DownloadClientAdapter {
	readonly protocol: DownloadProtocol;
	addDownload(opts: AddDownloadOptions): Promise<{ externalId: string; savePath: string }>;
	getStatus(externalId: string): Promise<LiveDownloadStatus | null>;
	pause(externalId: string): Promise<void>;
	resume(externalId: string): Promise<void>;
	remove(externalId: string, deleteFiles?: boolean): Promise<void>;
	setSpeedLimits?(downloadBytesPerSec: number, uploadBytesPerSec: number): Promise<void>;
	destroy?(): Promise<void>;
}

const DANGEROUS_EXTENSIONS = new Set([".exe", ".bat", ".cmd", ".scr", ".lnk", ".msi", ".vbs", ".ps1", ".pif"]);

export function hasSuspiciousFiles(filePaths: string[]): string | null {
	for (const file of filePaths) {
		const lower = file.toLowerCase();
		const dot = lower.lastIndexOf(".");
		if (dot !== -1 && DANGEROUS_EXTENSIONS.has(lower.slice(dot))) {
			return `Blocked suspicious executable file in release: ${file}`;
		}
	}
	return null;
}
