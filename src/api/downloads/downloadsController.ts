import { basename } from "node:path";
import { Controller, Inject } from "@tsed/di";
import { BadRequest, NotFound } from "@tsed/exceptions";
import { BodyParams, PathParams, QueryParams } from "@tsed/platform-params";
import { Delete, Get, Post, Property } from "@tsed/schema";
import { DownloadManagerService, type EnqueueReleaseInput } from "../../engine/downloaders/downloadManagerService.js";
import { ImporterService } from "../../engine/importer/importerService.js";

function deriveCustomTitle(url: string, explicitTitle?: string): string {
	if (explicitTitle?.trim()) return explicitTitle.trim();
	if (url.startsWith("magnet:")) {
		try {
			const parsed = new URL(url);
			const dn = parsed.searchParams.get("dn")?.trim();
			if (dn) return dn;
		} catch {
			// ignore
		}
		return "Custom Magnet Download";
	}
	try {
		const parsed = new URL(url);
		const name = decodeURIComponent(basename(parsed.pathname)).replace(/\.(torrent|nzb)$/i, "").trim();
		if (name) return name;
	} catch {
		// ignore
	}
	return "Custom Download";
}

@Controller("/api/v1/downloads")
export class DownloadsController {
	constructor(
		@Inject(DownloadManagerService) private readonly downloads: DownloadManagerService,
		@Inject(ImporterService) private readonly importer: ImporterService,
	) {}

	@Get("/")
	async list() {
		return this.downloads.list();
	}

	@Post("/grab")
	async grab(@BodyParams() body: EnqueueReleaseInput) {
		return this.downloads.enqueueRelease(body);
	}

	@Post("/custom")
	async grabCustom(
		@BodyParams()
		body: {
			url: string;
			title?: string;
			protocol?: "torrent" | "usenet";
			mediaId?: string;
			episodeId?: string;
			albumId?: string;
			trackId?: string;
			bookId?: string;
		},
	) {
		const url = String(body?.url ?? "").trim();
		if (!url || !/^(magnet:\?|https?:\/\/)/i.test(url)) {
			throw new BadRequest("Enter a valid magnet: link or http(s):// torrent/NZB URL.");
		}
		const protocol: "torrent" | "usenet" =
			body.protocol === "usenet" || /\.nzb(\?|$)/i.test(url) ? "usenet" : "torrent";
		const title = deriveCustomTitle(url, body.title);
		return this.downloads.enqueueRelease({
			candidate: {
				guid: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
				title,
				downloadUrl: url,
				magnetUrl: url.startsWith("magnet:") ? url : undefined,
				protocol,
				sizeBytes: 0,
				seeders: 0,
				leechers: 0,
				indexerId: "custom",
				indexerName: "Custom Link",
				publishDate: new Date(),
				categories: [],
				flags: [],
			},
			mediaId: body.mediaId ?? null,
			episodeId: body.episodeId ?? null,
			albumId: body.albumId ?? null,
			trackId: body.trackId ?? null,
			bookId: body.bookId ?? null,
		});
	}

	@Get("/:id/files")
	async inspectDownloadFiles(@PathParams("id") id: string) {
		const list = await this.downloads.list();
		const dl = list.find((d) => d.id === id);
		if (!dl) throw new NotFound(`Download '${id}' not found`);
		if (!dl.savePath) return [];
		return this.importer.inspectPathFiles(dl.savePath);
	}

	@Post("/:id/manual-import")
	async manualImportDownload(
		@PathParams("id") id: string,
		@BodyParams()
		body: {
			mappings: Array<{
				sourcePath: string;
				mediaId: string;
				episodeId?: string | null;
				trackId?: string | null;
				albumId?: string | null;
				bookId?: string | null;
				rootFolderId?: string | null;
				quality?: string | null;
				mode?: "auto" | "move";
			}>;
		},
	) {
		if (!Array.isArray(body?.mappings) || body.mappings.length === 0) {
			throw new BadRequest("At least one file mapping is required.");
		}
		return this.importer.manualImportMappings(body.mappings, id);
	}

	@Post("/inspect-folder")
	async inspectFolder(@BodyParams() body: { path: string }) {
		const target = String(body?.path ?? "").trim();
		if (!target) throw new BadRequest("Folder path is required.");
		return this.importer.inspectPathFiles(target);
	}

	@Post("/manual-import")
	async manualImport(
		@BodyParams()
		body: {
			mappings: Array<{
				sourcePath: string;
				mediaId: string;
				episodeId?: string | null;
				trackId?: string | null;
				albumId?: string | null;
				bookId?: string | null;
				rootFolderId?: string | null;
				quality?: string | null;
				mode?: "auto" | "move";
			}>;
		},
	) {
		if (!Array.isArray(body?.mappings) || body.mappings.length === 0) {
			throw new BadRequest("At least one file mapping is required.");
		}
		return this.importer.manualImportMappings(body.mappings);
	}

	@Post("/:id/pause")
	async pause(@PathParams("id") id: string) {
		const item = await this.downloads.pause(id);
		if (!item) throw new NotFound(`Download '${id}' not found`);
		return item;
	}

	@Post("/:id/resume")
	async resume(@PathParams("id") id: string) {
		const item = await this.downloads.resume(id);
		if (!item) throw new NotFound(`Download '${id}' not found`);
		return item;
	}

	@Delete("/:id")
	async remove(
		@PathParams("id") id: string,
		@QueryParams("deleteFiles") @Property(String) deleteFiles = "false",
		@QueryParams("blocklist") @Property(String) blocklist = "false",
	) {
		const ok = await this.downloads.remove(id, deleteFiles === "true", blocklist === "true");
		if (!ok) throw new NotFound(`Download '${id}' not found`);
		return { deleted: true, id };
	}
}