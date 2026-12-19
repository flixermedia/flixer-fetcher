import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import type { AddDownloadOptions, DownloadClientAdapter, LiveDownloadStatus } from "./downloadClientAdapter.js";

const nzbParser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: "@_",
	isArray: (name) => name === "file" || name === "segment",
});

export interface NzbSegment {
	number: number;
	bytes: number;
	messageId: string;
}

export interface NzbFile {
	subject: string;
	groups: string[];
	segments: NzbSegment[];
}

export function parseNzbXml(xml: string): NzbFile[] {
	const parsed = nzbParser.parse(xml) as {
		nzb?: { file?: Array<Record<string, unknown>> };
	};
	const files = parsed?.nzb?.file ?? [];
	return files.map((file) => {
		const rawGroups = (file.groups as { group?: string | string[] } | undefined)?.group;
		const groups = Array.isArray(rawGroups) ? rawGroups : rawGroups ? [rawGroups] : [];
		const rawSegments = (file.segments as { segment?: Array<Record<string, unknown>> } | undefined)?.segment ?? [];
		const segments: NzbSegment[] = rawSegments.map((seg) => ({
			number: Number.parseInt(String(seg["@_number"] ?? "1"), 10) || 1,
			bytes: Number.parseInt(String(seg["@_bytes"] ?? "0"), 10) || 0,
			messageId: String(seg["#text"] ?? "").trim(),
		}));
		return {
			subject: String(file["@_subject"] ?? ""),
			groups,
			segments,
		};
	});
}

export function decodeYenc(buffer: Buffer): Buffer {
	const text = buffer.toString("latin1");
	const lines = text.split(/\r?\n/);
	const chunks: number[] = [];
	let inBody = false;

	for (const line of lines) {
		if (line.startsWith("=ybegin ")) {
			inBody = true;
			continue;
		}
		if (line.startsWith("=yend ")) {
			break;
		}
		if (!inBody || line.startsWith("=ypart ")) {
			continue;
		}
		const decodedLine = line.startsWith("..") ? line.slice(1) : line;
		for (let i = 0; i < decodedLine.length; i++) {
			let code = decodedLine.charCodeAt(i);
			if (code === 61 /* '=' */ && i + 1 < decodedLine.length) {
				i++;
				code = (decodedLine.charCodeAt(i) - 64 - 42 + 256) % 256;
			} else {
				code = (code - 42 + 256) % 256;
			}
			chunks.push(code);
		}
	}
	return Buffer.from(chunks);
}

export interface NntpServerConfig {
	host: string;
	port: number;
	tls: boolean;
	username?: string;
	password?: string;
	connections: number;
}

export class NativeNzbEngine implements DownloadClientAdapter {
	readonly protocol = "usenet" as const;
	private jobs = new Map<string, LiveDownloadStatus>();
	private nntpConfig: NntpServerConfig | null = null;

	configureNntp(config: NntpServerConfig | null): void {
		this.nntpConfig = config;
	}

	async addDownload(opts: AddDownloadOptions): Promise<{ externalId: string; savePath: string }> {
		mkdirSync(opts.savePath, { recursive: true });
		const externalId = `nzb-${randomUUID()}`;
		this.jobs.set(externalId, {
			externalId,
			progress: 0,
			sizeBytes: 0,
			downloadedBytes: 0,
			uploadedBytes: 0,
			downloadSpeed: 0,
			uploadSpeed: 0,
			etaSeconds: null,
			ratio: 0,
			done: false,
			savePath: opts.savePath,
			files: [],
			error: this.nntpConfig ? undefined : "No NNTP Usenet server configured in fetcher settings",
		});
		return { externalId, savePath: opts.savePath };
	}

	async getStatus(externalId: string): Promise<LiveDownloadStatus | null> {
		return this.jobs.get(externalId) ?? null;
	}

	async pause(_externalId: string): Promise<void> {
		// Pause state tracked in DownloadManagerService
	}

	async resume(_externalId: string): Promise<void> {
		// Resume state tracked in DownloadManagerService
	}

	async remove(externalId: string): Promise<void> {
		this.jobs.delete(externalId);
	}
}
