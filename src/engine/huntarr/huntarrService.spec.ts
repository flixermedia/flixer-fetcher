import { describe, expect, it, vi } from "vitest";
import { createFetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { TrackedMedia } from "../../entities/trackedMedia.entity.js";
import { DownloadManagerService } from "../downloaders/downloadManagerService.js";
import { IndexerService } from "../indexers/indexerService.js";
import { HuntarrService } from "./huntarrService.js";

describe("HuntarrService", () => {
	it("searches missing monitored movies, grabs best release, and respects cooldown", async () => {
		const ds = await createFetcherDataSource({ sqlitePath: ":memory:", databaseUrl: null });
		await ds.getRepository(TrackedMedia).save(
			ds.getRepository(TrackedMedia).create({
				mediaType: "movie",
				title: "Inception",
				sortTitle: "Inception",
				year: 2010,
				externalIds: { imdbId: "tt1375666" },
				monitored: true,
				hasFile: false,
				tags: [],
			}),
		);

		const fakeIndexers = {
			search: vi.fn().mockResolvedValue([
				{
					guid: "rel-1",
					title: "Inception.2010.1080p.BluRay-SPARKS",
					downloadUrl: "magnet:?xt=urn:btih:1111",
					sizeBytes: 10 * 1024 ** 3,
					seeders: 50,
					leechers: 2,
					protocol: "torrent",
					indexerId: "idx-1",
					indexerName: "MockIndexer",
					publishDate: new Date(),
					categories: [2000],
					flags: [],
				},
			]),
		} as unknown as IndexerService;

		const downloads = new DownloadManagerService(ds);
		const enqueueSpy = vi.spyOn(downloads, "enqueueRelease").mockResolvedValue({} as never);

		const huntarr = new HuntarrService(ds, fakeIndexers, downloads);
		const firstRun = await huntarr.runCycle("missing", "movie");
		expect(firstRun).toEqual([{ mediaType: "movie", searched: 1, grabbed: 1 }]);
		expect(enqueueSpy).toHaveBeenCalledTimes(1);

		// Second run within cooldownHours should skip the movie
		const secondRun = await huntarr.runCycle("missing", "movie");
		expect(secondRun).toEqual([{ mediaType: "movie", searched: 0, grabbed: 0 }]);

		await ds.destroy();
	});
});
