import { copyFile, link, mkdir, readdir, rename, stat, statfs, unlink } from "node:fs/promises";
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
import { TrackedTrack } from "../../entities/trackedTrack.entity.js";
import { eventBus } from "../../events/eventBus.js";
import { parseReleaseTitle } from "../parser/releaseParser.js";

const VIDEO_EXTS = new Set([".mkv", ".mp4", ".avi", ".m4v", ".ts", ".mov", ".webm"]);
const AUDIO_EXTS = new Set([".flac", ".mp3", ".m4a", ".ogg", ".opus", ".wav", ".alac"]);
const BOOK_EXTS = new Set([".epub", ".azw3", ".mobi", ".pdf", ".m4b", ".mp3"]);
const SUBTITLE_EXTS = new Set([".srt", ".ass", ".ssa", ".vtt", ".sub"]);

async function importCompanionSubtitles(
	allFiles: string[],
	primaryVideo: string,
	destVideo: string,
	singleVideoInRelease: boolean,
): Promise<string[]> {
	const imported: string[] = [];
	const videoBase = basename(primaryVideo, extname(primaryVideo)).toLowerCase();
	const destBase = join(dirname(destVideo), basename(destVideo, extname(destVideo)));

	for (const file of allFiles) {
		const ext = extname(file).toLowerCase();
		if (!SUBTITLE_EXTS.has(ext)) continue;
		const subBase = basename(file, ext).toLowerCase();
		if (!singleVideoInRelease && !subBase.startsWith(videoBase)) continue;
		const langSuffix = subBase.startsWith(videoBase) ? subBase.slice(videoBase.length) : "";
		const destSub = `${destBase}${langSuffix}${ext}`;
		await atomicHardlinkOrCopy(file, destSub);
		imported.push(destSub);
	}
	return imported;
}

function sanitizeSegment(input: string): string {
	return input.replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/\s+/g, " ").trim();
}

export function formatTemplate(template: string, vars: Record<string, string | number | null | undefined>, replaceIllegal = true): string {
	let out = template
		.replace(/\{([A-Za-z0-9]+)(?::0(\d+))?\}/g, (_m, key: string, padStr?: string) => {
			const raw = vars[key];
			if (raw === undefined || raw === null) return "";
			if (padStr && typeof raw === "number") {
				return String(raw).padStart(Number.parseInt(padStr, 10), "0");
			}
			return String(raw);
		})
		.replace(/\(\s*\)/g, "")
		.replace(/\s{2,}/g, " ");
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

export async function atomicMove(src: string, dest: string): Promise<"move"> {
	await mkdir(dirname(dest), { recursive: true });
	try {
		await unlink(dest);
	} catch {
		// destination doesn't exist yet
	}
	try {
		await rename(src, dest);
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		if (code !== "EXDEV" && code !== "EPERM" && code !== "ENOTSUP") {
			throw err;
		}
		const tmpDest = `${dest}.flixer-tmp-${Date.now()}`;
		await copyFile(src, tmpDest);
		await rename(tmpDest, dest);
		await unlink(src).catch(() => {});
	}
	return "move";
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

		await mkdir(rootFolder.path, { recursive: true });
		const fsStats = await statfs(rootFolder.path).catch(() => null);
		if (fsStats) {
			const fileSizes = await Promise.all(candidateFiles.map((f) => stat(f).then((s) => s.size).catch(() => 0)));
			const requiredBytes = fileSizes.reduce((sum, n) => sum + n, 0);
			const availableBytes = Number(fsStats.bavail) * Number(fsStats.bsize);
			if (availableBytes < requiredBytes + 50 * 1024 * 1024) {
				throw new Error(`Insufficient disk space in '${rootFolder.path}' to import '${download.title}'`);
			}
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
			importedPaths.push(...(await importCompanionSubtitles(allFiles, primary, dest, true)));

			await this.ds.getRepository(TrackedMedia).update(media.id, {
				hasFile: true,
				currentFilePath: dest,
				currentQuality: parsed.quality,
				status: "available",
			});
		} else if (media.mediaType === "series") {
			const epRepo = this.ds.getRepository(TrackedEpisode);
			if (download.episodeId) {
				const episode = await epRepo.findOneBy({ id: download.episodeId });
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
				importedPaths.push(...(await importCompanionSubtitles(allFiles, primary, dest, candidateFiles.length === 1)));

				if (episode) {
					await epRepo.update(episode.id, { hasFile: true, filePath: dest, currentQuality: parsed.quality });
				}
			} else {
				// Multi-file season pack import: match each video file to its SxxExx TrackedEpisode.
				const allEps = await epRepo.findBy({ mediaId: media.id });
				for (const file of candidateFiles) {
					const fileParsed = parseReleaseTitle(basename(file), "series");
					const seasonNum = fileParsed.season ?? parsed.season ?? 1;
					const epNum = fileParsed.episode ?? 1;
					const episode = allEps.find((e) => e.seasonNumber === seasonNum && e.episodeNumber === epNum) ?? null;
					const ext = extname(file);
					const seasonFolder = formatTemplate(naming?.seasonFolderFormat ?? "Season {Season:00}", { Season: seasonNum });
					const epFile = formatTemplate(naming?.episodeFormat ?? "{SeriesTitle} - S{Season:00}E{Episode:00} - {EpisodeTitle} [{Quality}]", {
						SeriesTitle: media.title,
						Season: seasonNum,
						Episode: epNum,
						EpisodeTitle: episode?.title ?? `Episode ${epNum}`,
						Quality: fileParsed.quality || parsed.quality,
					});
					const dest = join(rootFolder.path, sanitizeSegment(media.title), seasonFolder, `${epFile}${ext}`);
					lastMode = await atomicHardlinkOrCopy(file, dest);
					importedPaths.push(dest);
					importedPaths.push(...(await importCompanionSubtitles(allFiles, file, dest, false)));
					if (episode) {
						await epRepo.update(episode.id, { hasFile: true, filePath: dest, currentQuality: fileParsed.quality || parsed.quality });
					}
				}
			}
			await this.ds.getRepository(TrackedMedia).update(media.id, { hasFile: true, currentQuality: parsed.quality, status: "available" });
		} else if (media.mediaType === "music") {
			const albumRepo = this.ds.getRepository(TrackedAlbum);
			const trackRepo = this.ds.getRepository(TrackedTrack);
			const album = download.albumId ? await albumRepo.findOneBy({ id: download.albumId }) : null;
			const track = download.trackId ? await trackRepo.findOneBy({ id: download.trackId }) : null;
			const albumFolder = join(
				rootFolder.path,
				sanitizeSegment(media.title),
				sanitizeSegment(album?.title ?? parsed.cleanTitle),
			);
			if (track) {
				const primary = candidateFiles[0];
				const ext = extname(primary);
				const trNum = String(track.trackNumber).padStart(2, "0");
				const dest = join(albumFolder, `${trNum} - ${sanitizeSegment(track.title)}${ext}`);
				lastMode = await atomicHardlinkOrCopy(primary, dest);
				importedPaths.push(dest);
				await trackRepo.update(track.id, { hasFile: true, filePath: dest, currentQuality: parsed.quality });
				if (album) {
					const remaining = await trackRepo.countBy({ albumId: album.id, monitored: true, hasFile: false });
					if (remaining === 0) {
						await albumRepo.update(album.id, { hasFile: true, folderPath: albumFolder, currentQuality: parsed.quality });
						await this.ds.getRepository(TrackedMedia).update(media.id, { hasFile: true, currentQuality: parsed.quality, status: "available" });
					}
				}
			} else {
				const existingTracks = album
					? await trackRepo.findBy({ albumId: album.id })
					: await trackRepo.findBy({ mediaId: media.id });
				for (const [idx, file] of candidateFiles.entries()) {
					const fileBase = basename(file, extname(file));
					const numMatch = /^(\d{1,3})[\s._-]+(.+)$/.exec(fileBase);
					const parsedTrackNum = numMatch ? Number.parseInt(numMatch[1], 10) : idx + 1;
					const parsedTrackTitle = numMatch ? numMatch[2] : fileBase;
					const matchedTrack =
						existingTracks.find((t) => t.trackNumber === parsedTrackNum) ??
						existingTracks.find((t) => t.title.trim().toLowerCase() === parsedTrackTitle.trim().toLowerCase());
					const trNum = String(matchedTrack?.trackNumber ?? parsedTrackNum).padStart(2, "0");
					const trTitle = sanitizeSegment(matchedTrack?.title ?? parsedTrackTitle);
					const dest = join(albumFolder, `${trNum} - ${trTitle}${extname(file)}`);
					lastMode = await atomicHardlinkOrCopy(file, dest);
					importedPaths.push(dest);
					if (matchedTrack) {
						await trackRepo.update(matchedTrack.id, { hasFile: true, filePath: dest, currentQuality: parsed.quality });
					}
				}
				if (album) {
					await albumRepo.update(album.id, { hasFile: true, folderPath: albumFolder, currentQuality: parsed.quality });
				}
				await this.ds.getRepository(TrackedMedia).update(media.id, { hasFile: true, currentQuality: parsed.quality, status: "available" });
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
			await this.ds.getRepository(TrackedMedia).update(media.id, { hasFile: true, currentFilePath: dest, currentQuality: parsed.quality, status: "available" });
		}

		await this.ds.getRepository(ReleaseHistory).save(
			this.ds.getRepository(ReleaseHistory).create({
				mediaId: media.id,
				episodeId: download.episodeId,
				albumId: download.albumId,
				trackId: download.trackId,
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

	async inspectPathFiles(targetPath: string): Promise<
		Array<{
			path: string;
			fileName: string;
			ext: string;
			sizeBytes: number;
			mediaDomainGuess: "movie" | "series" | "music" | "book";
			parsed: { season: number | null; episodes: number[]; trackNumber: number | null; quality: string };
		}>
	> {
		const info = await stat(targetPath);
		const rawFiles = info.isDirectory() ? await collectFiles(targetPath) : [targetPath];
		const out: Array<{
			path: string;
			fileName: string;
			ext: string;
			sizeBytes: number;
			mediaDomainGuess: "movie" | "series" | "music" | "book";
			parsed: { season: number | null; episodes: number[]; trackNumber: number | null; quality: string };
		}> = [];

		for (const file of rawFiles) {
			const name = basename(file);
			const lower = name.toLowerCase();
			if (lower.includes("sample")) continue;
			const ext = extname(lower);
			let mediaDomainGuess: "movie" | "series" | "music" | "book" | null = null;
			if (AUDIO_EXTS.has(ext)) mediaDomainGuess = "music";
			else if (BOOK_EXTS.has(ext)) mediaDomainGuess = "book";
			else if (VIDEO_EXTS.has(ext)) {
				const p = parseReleaseTitle(name);
				mediaDomainGuess = p.season !== null || p.episodes.length > 0 ? "series" : "movie";
			}
			if (!mediaDomainGuess) continue;

			const fStat = await stat(file);
			const parsed = parseReleaseTitle(name);
			const trackMatch = name.match(/(?:^|\s|-)(\d{1,2})(?:\s*-\s*|\.\s*|\s+)/);
			out.push({
				path: file,
				fileName: name,
				ext,
				sizeBytes: fStat.size,
				mediaDomainGuess,
				parsed: {
					season: parsed.season,
					episodes: parsed.episodes,
					trackNumber: trackMatch ? Number.parseInt(trackMatch[1], 10) : null,
					quality: parsed.quality,
				},
			});
		}

		out.sort((a, b) => a.fileName.localeCompare(b.fileName));
		return out;
	}

	async manualImportMappings(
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
		}>,
		downloadId?: string,
	): Promise<{ importedPaths: string[] }> {
		const importedPaths: string[] = [];

		for (const m of mappings) {
			const media = await this.ds.getRepository(TrackedMedia).findOneBy({ id: m.mediaId });
			if (!media) continue;

			const effectiveRootId = m.rootFolderId ?? media.rootFolderId;
			const rootFolder = effectiveRootId
				? await this.ds.getRepository(RootFolder).findOneBy({ id: effectiveRootId })
				: await this.ds.getRepository(RootFolder).findOneBy({ mediaType: media.mediaType });
			if (!rootFolder) {
				throw new Error(`No RootFolder configured for mediaType '${media.mediaType}'`);
			}

			const naming = await this.ds.getRepository(NamingConfig).findOneBy({ mediaType: media.mediaType });
			const replaceIllegal = naming?.replaceIllegalChars ?? true;
			const parsed = parseReleaseTitle(basename(m.sourcePath));
			const quality = m.quality?.trim() || parsed.quality;
			const ext = extname(m.sourcePath);
			let destPath = "";

			if (media.mediaType === "movie") {
				const rel = formatTemplate(
					naming?.primaryFormat ?? "{Title} ({Year})/{Title} ({Year}) [{Quality}]",
					{ Title: media.title, Year: media.year ?? "", Quality: quality },
					replaceIllegal,
				);
				destPath = join(rootFolder.path, `${rel}${ext}`);
			} else if (media.mediaType === "series") {
				const ep = m.episodeId ? await this.ds.getRepository(TrackedEpisode).findOneBy({ id: m.episodeId }) : null;
				const seasonNum = ep?.seasonNumber ?? parsed.season ?? 1;
				const epNum = ep?.episodeNumber ?? parsed.episodes[0] ?? 1;
				const showDir = formatTemplate(naming?.primaryFormat ?? "{Title} ({Year})", { Title: media.title, Year: media.year ?? "" }, replaceIllegal);
				const seasonFolder = formatTemplate(naming?.seasonFolderFormat ?? "Season {Season:00}", { Season: seasonNum }, replaceIllegal);
				const epFile = formatTemplate(
					naming?.episodeFormat ?? "{SeriesTitle} - S{Season:00}E{Episode:00} - {EpisodeTitle} [{Quality}]",
					{
						SeriesTitle: media.title,
						Season: seasonNum,
						Episode: epNum,
						EpisodeTitle: ep?.title ?? `Episode ${epNum}`,
						Quality: quality,
					},
					replaceIllegal,
				);
				destPath = join(rootFolder.path, showDir, seasonFolder, `${epFile}${ext}`);
				if (ep) {
					await this.ds.getRepository(TrackedEpisode).update(ep.id, {
						hasFile: true,
						filePath: destPath,
						currentQuality: quality,
					});
				}
			} else if (media.mediaType === "music") {
				const track = m.trackId ? await this.ds.getRepository(TrackedTrack).findOneBy({ id: m.trackId }) : null;
				const album = m.albumId
					? await this.ds.getRepository(TrackedAlbum).findOneBy({ id: m.albumId })
					: track?.albumId
						? await this.ds.getRepository(TrackedAlbum).findOneBy({ id: track.albumId })
						: null;
				const trackNum = track?.trackNumber ?? 1;
				const trackTitle = track?.title ?? basename(m.sourcePath, ext);
				const rel = formatTemplate(
					naming?.musicFormat ?? "{Artist}/{Album} ({Year})/{Track:00} - {Title}",
					{
						Artist: media.title,
						Album: album?.title ?? "Album",
						Year: media.year ?? "",
						Track: trackNum,
						Title: trackTitle,
					},
					replaceIllegal,
				);
				destPath = join(rootFolder.path, `${rel}${ext}`);
				if (track) {
					await this.ds.getRepository(TrackedTrack).update(track.id, {
						hasFile: true,
						filePath: destPath,
						currentQuality: quality,
					});
				}
				if (album) {
					await this.ds.getRepository(TrackedAlbum).update(album.id, { hasFile: true });
				}
			} else {
				const book = m.bookId ? await this.ds.getRepository(TrackedBook).findOneBy({ id: m.bookId }) : null;
				const rel = formatTemplate(
					naming?.bookFormat ?? "{Author}/{Title} ({Year})/{Title}",
					{
						Author: media.sortTitle ?? media.title,
						Title: book?.title ?? media.title,
						Year: media.year ?? "",
					},
					replaceIllegal,
				);
				destPath = join(rootFolder.path, `${rel}${ext}`);
				if (book) {
					await this.ds.getRepository(TrackedBook).update(book.id, {
						hasFile: true,
						filePath: destPath,
					});
				}
			}

			if (m.mode === "move") {
				await atomicMove(m.sourcePath, destPath);
			} else {
				await atomicHardlinkOrCopy(m.sourcePath, destPath);
			}
			importedPaths.push(destPath);

			await this.ds.getRepository(TrackedMedia).update(media.id, {
				hasFile: true,
				currentQuality: quality,
				rootFolderId: rootFolder.id,
			});

			await this.ds.getRepository(ReleaseHistory).save(
				this.ds.getRepository(ReleaseHistory).create({
					mediaId: media.id,
					episodeId: m.episodeId ?? null,
					albumId: m.albumId ?? null,
					trackId: m.trackId ?? null,
					bookId: m.bookId ?? null,
					indexerId: null,
					releaseTitle: basename(m.sourcePath),
					protocol: "torrent",
					sizeBytes: (await stat(destPath).catch(() => ({ size: 0 }))).size,
					quality,
					eventType: "imported",
				}),
			);
		}

		if (downloadId && importedPaths.length > 0) {
			await this.ds.getRepository("downloads").update(downloadId, { status: "imported", completedAt: new Date() });
		}

		await this.triggerIndexerScan(importedPaths);
		return { importedPaths };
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
		if (!config.flixerUrl || paths.length === 0) return;
		try {
			await axios.post(
				`${config.flixerUrl}/api/v1/internal/fetcher/scan`,
				{ paths: paths.map((p) => dirname(p)) },
				{
					timeout: 5_000,
					headers: config.secret ? { "X-Flixer-Secret": config.secret } : {},
				},
			);
		} catch (err) {
			$log.warn({ event: "INDEXER_SCAN_TRIGGER_FAILED", error: err instanceof Error ? err.message : String(err) });
		}
	}
}
