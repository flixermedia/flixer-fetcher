import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestDataSource } from "../../datasources/testDataSource.js";
import { DownloadItem } from "../../entities/downloadItem.entity.js";
import { RootFolder } from "../../entities/rootFolder.entity.js";
import { TrackedAlbum } from "../../entities/trackedAlbum.entity.js";
import { TrackedEpisode } from "../../entities/trackedEpisode.entity.js";
import { TrackedMedia } from "../../entities/trackedMedia.entity.js";
import { TrackedTrack } from "../../entities/trackedTrack.entity.js";
import { ImporterService } from "./importerService.js";

describe("ImporterService", () => {
	const tempDirs: string[] = [];

	afterEach(() => {
		for (const dir of tempDirs) {
			rmSync(dir, { recursive: true, force: true });
		}
		tempDirs.length = 0;
	});

	it("hardlinks completed movie file into formatted destination and updates TrackedMedia", async () => {
		const base = mkdtempSync(join(tmpdir(), "flixer-fetcher-imp-"));
		tempDirs.push(base);
		const dlDir = join(base, "dl");
		const libDir = join(base, "movies");
		const ds = await createTestDataSource();

		const root = await ds.getRepository(RootFolder).save(
			ds.getRepository(RootFolder).create({ mediaType: "movie", path: libDir }),
		);
		const media = await ds.getRepository(TrackedMedia).save(
			ds.getRepository(TrackedMedia).create({
				mediaType: "movie",
				title: "The Matrix",
				sortTitle: "Matrix",
				year: 1999,
				externalIds: { tmdbId: 603 },
				rootFolderId: root.id,
				tags: [],
			}),
		);

		const { mkdirSync } = await import("node:fs");
		mkdirSync(dlDir, { recursive: true });
		writeFileSync(join(dlDir, "The.Matrix.1999.1080p.BluRay-sample.mkv"), "small");
		writeFileSync(join(dlDir, "The.Matrix.1999.1080p.BluRay.mkv"), "real-movie-content");

		const download = await ds.getRepository(DownloadItem).save(
			ds.getRepository(DownloadItem).create({
				mediaId: media.id,
				protocol: "torrent",
				title: "The.Matrix.1999.1080p.BluRay-SPARKS",
				downloadUrl: "magnet:?xt=urn:btih:123",
				savePath: dlDir,
			}),
		);

		const importer = new ImporterService(ds);
		const result = await importer.importDownload(download);

		expect(result.mode).toBe("hardlink");
		expect(result.importedPaths).toHaveLength(1);
		expect(result.importedPaths[0]).toContain("The Matrix (1999) [Bluray-1080p].mkv");
		expect(existsSync(result.importedPaths[0])).toBe(true);

		const updated = await ds.getRepository(TrackedMedia).findOneByOrFail({ id: media.id });
		expect(updated.hasFile).toBe(true);
		expect(updated.currentQuality).toBe("Bluray-1080p");

		await ds.destroy();
	});

	it("collates multi-file season pack episodes into Season folder and updates TrackedEpisode rows", async () => {
		const base = mkdtempSync(join(tmpdir(), "flixer-fetcher-tv-"));
		tempDirs.push(base);
		const dlDir = join(base, "dl");
		const libDir = join(base, "tv");
		const ds = await createTestDataSource();

		const root = await ds.getRepository(RootFolder).save(
			ds.getRepository(RootFolder).create({ mediaType: "series", path: libDir }),
		);
		const media = await ds.getRepository(TrackedMedia).save(
			ds.getRepository(TrackedMedia).create({
				mediaType: "series",
				title: "Mini Show",
				sortTitle: "Mini Show",
				year: 2024,
				externalIds: { tmdbId: 999 },
				rootFolderId: root.id,
				tags: [],
			}),
		);
		const ep1 = await ds.getRepository(TrackedEpisode).save(
			ds.getRepository(TrackedEpisode).create({ mediaId: media.id, seasonNumber: 1, episodeNumber: 1, title: "Pilot", monitored: true }),
		);
		const ep2 = await ds.getRepository(TrackedEpisode).save(
			ds.getRepository(TrackedEpisode).create({ mediaId: media.id, seasonNumber: 1, episodeNumber: 2, title: "Finale", monitored: true }),
		);

		const { mkdirSync } = await import("node:fs");
		mkdirSync(dlDir, { recursive: true });
		writeFileSync(join(dlDir, "Mini.Show.S01E01.720p.WEB-DL.mkv"), "ep1-bytes");
		writeFileSync(join(dlDir, "Mini.Show.S01E02.720p.WEB-DL.mkv"), "ep2-bytes");

		const download = await ds.getRepository(DownloadItem).save(
			ds.getRepository(DownloadItem).create({
				mediaId: media.id,
				protocol: "torrent",
				title: "Mini.Show.S01.720p.WEB-DL",
				downloadUrl: "magnet:?xt=urn:btih:456",
				savePath: dlDir,
			}),
		);

		const importer = new ImporterService(ds);
		const result = await importer.importDownload(download);

		expect(result.importedPaths).toHaveLength(2);
		expect((await ds.getRepository(TrackedEpisode).findOneByOrFail({ id: ep1.id })).hasFile).toBe(true);
		expect((await ds.getRepository(TrackedEpisode).findOneByOrFail({ id: ep2.id })).hasFile).toBe(true);
		await ds.destroy();
	});

	it("collates individual TrackedTrack files into an album folder and marks album available when complete", async () => {
		const base = mkdtempSync(join(tmpdir(), "flixer-fetcher-music-"));
		tempDirs.push(base);
		const dlDir = join(base, "dl");
		const libDir = join(base, "music");
		const ds = await createTestDataSource();

		const root = await ds.getRepository(RootFolder).save(
			ds.getRepository(RootFolder).create({ mediaType: "music", path: libDir }),
		);
		const artist = await ds.getRepository(TrackedMedia).save(
			ds.getRepository(TrackedMedia).create({
				mediaType: "music",
				title: "Test Artist",
				sortTitle: "Test Artist",
				year: 2024,
				externalIds: { musicbrainzId: "mb-1" },
				rootFolderId: root.id,
				tags: [],
			}),
		);
		const album = await ds.getRepository(TrackedAlbum).save(
			ds.getRepository(TrackedAlbum).create({ mediaId: artist.id, title: "Test Album", monitored: true }),
		);
		const track = await ds.getRepository(TrackedTrack).save(
			ds.getRepository(TrackedTrack).create({ mediaId: artist.id, albumId: album.id, trackNumber: 1, title: "Opening Song", monitored: true }),
		);

		const { mkdirSync } = await import("node:fs");
		mkdirSync(dlDir, { recursive: true });
		writeFileSync(join(dlDir, "Test.Artist.Opening.Song.FLAC.flac"), "flac-bytes");

		const download = await ds.getRepository(DownloadItem).save(
			ds.getRepository(DownloadItem).create({
				mediaId: artist.id,
				albumId: album.id,
				trackId: track.id,
				protocol: "torrent",
				title: "Test Artist - Opening Song [FLAC]",
				downloadUrl: "magnet:?xt=urn:btih:789",
				savePath: dlDir,
			}),
		);

		const importer = new ImporterService(ds);
		const result = await importer.importDownload(download);

		expect(result.importedPaths[0]).toContain("01 - Opening Song.flac");
		expect((await ds.getRepository(TrackedTrack).findOneByOrFail({ id: track.id })).hasFile).toBe(true);
		expect((await ds.getRepository(TrackedAlbum).findOneByOrFail({ id: album.id })).hasFile).toBe(true);
		await ds.destroy();
	});
});
