import { copyFile, link, mkdir, readdir, rename, stat, unlink } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { Inject, Injectable } from "@tsed/di";
import { $log } from "@tsed/logger";
import axios from "axios";
import { config } from "../../config/config.js";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { DownloadItem } from "../../entities/downloadItem.entity.js";
import { NamingConfig } from "../../entities/namingConfig.entity.js";
import { ReleaseHistory } from "../../entities/releaseHistory.entity.js";
import { RootFolder } from "../../entities/rootFolder.entity.js";
import { TrackedAlbum } from "../../entities/trackedAlbum.entity.js";
import { TrackedBook } from "../../entities/trackedBook.entity.js";
import { TrackedEpisode } from "../../entities/trackedEpisode.entity.js";
import { TrackedMedia } from "../../entities/trackedMedia.entity.js";
import { eventBus } from "../../events/eventBus.js";
import { parseReleaseTitle } from "../parser/releaseParser.js";

const VIDEO_EXTS = new Set([".mkv", ".mp4", ".avi", ".m4v", ".ts", ".mov", ".webm"]);
const AUDIO_EXTS = new Set([".flac", ".mp3", ".m4a", ".ogg", ".opus", ".wav", ".alac"]);
const BOOK_EXTS = new Set([".epub", ".azw3", ".mobi", ".pdf", ".m4b", ".mp3"]);

function sanitizeSegment(input: string): string {
	return input.replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/\s+/g, " ").trim();
}

export function formatTemplate(template: string, vars: Record<string, string | number | null | undefined>, replaceIllegal = true): string {
	let out = template.replace(/\{([A-Za-z0-9]+)(?::0(\d+))?\}/g, (_m, key: string, padStr?: string) => {
		const raw = vars[key];
		if (raw === undefined || raw === null) return "";
		if (padStr && typeof raw === "number") {
			return String(raw).padStart(Number.parseInt(padStr, 10), "0");
		}
		return String(raw);
	});
	if (replaceIllegal) {
		out = out
			.split("/")
			.map((seg) => sanitizeSegment(seg))
			.filter(Boolean)
			.join("/");
	}
	return out;
}

export async function atomicHardlinkOrCopy(src: string, dest: string): Promise<"hardlink" | "copy"> {
	await mkdir(dirname(dest), { recursive: true });
	try {
		await unlink(dest);
	} catch {
		// destination doesn't exist yet
	}
	try {
		await link(src, dest);
		return "hardlink";
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		if (code !== "EXDEV" && code !== "EPERM" && code !== "ENOTSUP") {
			throw err;
		}
		const tmpDest = `${dest}.flixer-tmp-${Date.now()}`;
		await copyFile(src, tmpDest);
		await rename(tmpDest, dest);
		return "copy";
	}
}

async function collectFiles(dir: string): Promise<string[]> {
	const entries = await readdir(dir, { withFileTypes: true });
	const files: string[] = [];
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...(await collectFiles(full)));
		} else if (entry.isFile()) {
			files.push(full);
		}
	}
	return files;
}

@Injectable()
export class ImporterService {
	constructor(@Inject(FetcherDataSource) private readonly ds: FetcherDataSource) {}

	async importDownload(download: DownloadItem): Promise<{ importedPaths: string[]; mode: string }> {
		if (!download.savePath) {
			throw new Error(`Download '${download.title}' has no savePath`);
		}
		const media = download.mediaId ? await this.ds.getRepository(TrackedMedia).findOneBy({ id: download.mediaId }) : null;
		if (!media) {
			throw new Error(`Download '${download.title}' is not linked to a tracked media item`);
		}

		const rootFolder = media.rootFolderId
			? await this.ds.getRepository(RootFolder).findOneBy({ id: media.rootFolderId })
			: await this.ds.getRepository(RootFolder).findOneBy({ mediaType: media.mediaType });

		if (!rootFolder) {
			throw new Error(`No root folder configured for mediaType '${media.mediaType}'`);
		}

		const naming = await this.ds.getRepository(NamingConfig).findOneBy({ mediaType: media.mediaType });
		const parsed = parseReleaseTitle(download.title, media.mediaType);

		const allFiles = await collectFiles(download.savePath);
		const candidateFiles = await this.filterMediaFiles(allFiles, media.mediaType);
		if (candidateFiles.length === 0) {
			throw new Error(`No importable media files found in '${download.savePath}'`);
		}

		const importedPaths: string[] = [];
		let lastMode: "hardlink" | "copy" = "hardlink";

		if (media.mediaType === "movie") {
			const primary = candidateFiles[0];
			const ext = extname(primary);
			const rel = formatTemplate(
				naming?.primaryFormat ?? "{Title} ({Year})/{Title} ({Year}) [{Quality}]",
				{ Title: media.title, Year: media.year, Quality: parsed.quality },
				naming?.replaceIllegalChars ?? true,
			);
			const dest = join(rootFolder.path, `${rel}${ext}`);
			lastMode = await atomicHardlinkOrCopy(primary, dest);
			importedPaths.push(dest);

			await this.ds.getRepository(TrackedMedia).update(media.id, {
				hasFile: true,
				currentFilePath: dest,
				currentQuality: parsed.quality,
				status: "available",
			});
		} else if (media.mediaType === "series") {
			const episode = download.episodeId
				? await this.ds.getRepository(TrackedEpisode).findOneBy({ id: download.episodeId })
				: null;
			const primary = candidateFiles[0];
			const ext = extname(primary);
			const seasonNum = episode?.seasonNumber ?? parsed.season ?? 1;
			const epNum = episode?.episodeNumber ?? parsed.episode ?? 1;
			const seasonFolder = formatTemplate(naming?.seasonFolderFormat ?? "Season {Season:00}", { Season: seasonNum });
			const epFile = formatTemplate(naming?.episodeFormat ?? "{SeriesTitle} - S{Season:00}E{Episode:00} - {EpisodeTitle} [{Quality}]", {
				SeriesTitle: media.title,
				Season: seasonNum,
				Episode: epNum,
				EpisodeTitle: episode?.title ?? `Episode ${epNum}`,
				Quality: parsed.quality,
			});
			const dest = join(rootFolder.path, sanitizeSegment(media.title), seasonFolder, `${epFile}${ext}`);
			lastMode = await atomicHardlinkOrCopy(primary, dest);
			importedPaths.push(dest);

			if (episode) {
				await this.ds.getRepository(TrackedEpisode).update(episode.id, {
					hasFile: true,
					filePath: dest,
					currentQuality: parsed.quality,
				});
			}
		} else if (media.mediaType === "music") {
			const album = download.albumId ? await this.ds.getRepository(TrackedAlbum).findOneBy({ id: download.albumId }) : null;
			const albumFolder = join(
				rootFolder.path,
				sanitizeSegment(media.title),
				sanitizeSegment(album?.title ?? parsed.cleanTitle),
			);
			for (const file of candidateFiles) {
				const dest = join(albumFolder, basename(file));
				lastMode = await atomicHardlinkOrCopy(file, dest);
				importedPaths.push(dest);
			}
			if (album) {
				await this.ds.getRepository(TrackedAlbum).update(album.id, {
					hasFile: true,
					folderPath: albumFolder,
					currentQuality: parsed.quality,
				});
			}
		} else if (media.mediaType === "book") {
			const book = download.bookId ? await this.ds.getRepository(TrackedBook).findOneBy({ id: download.bookId }) : null;
			const primary = candidateFiles[0];
			const ext = extname(primary);
			const rel = formatTemplate(naming?.bookFormat ?? "{Author}/{Title} ({Year})/{Title}", {
				Author: media.title,
				Title: book?.title ?? parsed.cleanTitle,
				Year: media.year,
			});
			const dest = join(rootFolder.path, `${rel}${ext}`);
			lastMode = await atomicHardlinkOrCopy(primary, dest);
			importedPaths.push(dest);
			if (book) {
				await this.ds.getRepository(TrackedBook).update(book.id, {
					hasFile: true,
					filePath: dest,
					currentQuality: parsed.quality,
				});
			}
		}

		await this.ds.getRepository(ReleaseHistory).save(
			this.ds.getRepository(ReleaseHistory).create({
				mediaId: media.id,
				episodeId: download.episodeId,
				albumId: download.albumId,
				bookId: download.bookId,
				indexerId: download.indexerId,
				releaseTitle: download.title,
				protocol: download.protocol,
				sizeBytes: download.sizeBytes,
				quality: parsed.quality,
				eventType: "imported",
			}),
		);

		eventBus.publish("import.completed", {
			downloadId: download.id,
			mediaId: media.id,
			paths: importedPaths,
			mode: lastMode,
		});

		await this.triggerIndexerScan(importedPaths);
		return { importedPaths, mode: lastMode };
	}

	private async filterMediaFiles(files: string[], mediaType: TrackedMedia["mediaType"]): Promise<string[]> {
		const allowedExts = mediaType === "music" ? AUDIO_EXTS : mediaType === "book" ? BOOK_EXTS : VIDEO_EXTS;
		const matching: Array<{ path: string; size: number }> = [];

		for (const file of files) {
			const lower = basename(file).toLowerCase();
			if (lower.includes("sample")) continue;
			if (!allowedExts.has(extname(lower))) continue;
			const info = await stat(file);
			matching.push({ path: file, size: info.size });
		}

		matching.sort((a, b) => b.size - a.size);
		return matching.map((m) => m.path);
	}

	private async triggerIndexerScan(paths: string[]): Promise<void> {
		if (!config.indexerUrl || paths.length === 0) return;
		try {
			await axios.post(
				`${config.indexerUrl}/api/v1/scan`,
				{ paths: paths.map((p) => dirname(p)) },
				{
					timeout: 5_000,
					headers: config.indexerSecret ? { "X-Flixer-Secret": config.indexerSecret } : {},
				},
			);
		} catch (err) {
			$log.warn({ event: "INDEXER_SCAN_TRIGGER_FAILED", error: err instanceof Error ? err.message : String(err) });
		}
	}
}
