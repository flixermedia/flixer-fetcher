import type { DataSource } from "typeorm";
import { listTrackerModules } from "../engine/indexers/modules/registry.js";
import { HuntConfig } from "../entities/huntConfig.entity.js";
import { Indexer } from "../entities/indexer.entity.js";
import { NamingConfig } from "../entities/namingConfig.entity.js";
import { QualityProfile } from "../entities/qualityProfile.entity.js";
import type { MediaDomain } from "../entities/rootFolder.entity.js";

const DOMAINS: MediaDomain[] = ["movie", "series", "music", "book"];

export async function seedDefaultConfigs(dataSource: DataSource): Promise<void> {
	const huntRepo = dataSource.getRepository(HuntConfig);
	const indexerRepo = dataSource.getRepository(Indexer);
	const namingRepo = dataSource.getRepository(NamingConfig);
	const profileRepo = dataSource.getRepository(QualityProfile);

	for (const mediaType of DOMAINS) {
		const existingHunt = await huntRepo.findOneBy({ mediaType });
		if (!existingHunt) {
			await huntRepo.save(huntRepo.create({ mediaType }));
		}
		const existingNaming = await namingRepo.findOneBy({ mediaType });
		if (!existingNaming) {
			await namingRepo.save(namingRepo.create({ mediaType }));
		}
	}

	const profileCount = await profileRepo.count();
	if (profileCount === 0) {
		await profileRepo.save([
			profileRepo.create({
				name: "HD/4K Movie (TRaSH)",
				mediaType: "movie",
				cutoffQuality: "Bluray-1080p",
				minFormatScore: 0,
				cutoffFormatScore: 100,
				upgradeAllowed: true,
				items: [
					{ quality: "Remux-2160p", allowed: true, order: 1 },
					{ quality: "Bluray-2160p", allowed: true, order: 2 },
					{ quality: "WEBDL-2160p", allowed: true, order: 3 },
					{ quality: "Remux-1080p", allowed: true, order: 4 },
					{ quality: "Bluray-1080p", allowed: true, order: 5 },
					{ quality: "WEBDL-1080p", allowed: true, order: 6 },
					{ quality: "WEBRip-1080p", allowed: true, order: 7 },
					{ quality: "Bluray-720p", allowed: true, order: 8 },
					{ quality: "WEBDL-720p", allowed: true, order: 9 },
				],
				formatScores: {},
			}),
			profileRepo.create({
				name: "HD TV/Anime",
				mediaType: "series",
				cutoffQuality: "WEBDL-1080p",
				minFormatScore: 0,
				cutoffFormatScore: 100,
				upgradeAllowed: true,
				items: [
					{ quality: "Bluray-1080p", allowed: true, order: 1 },
					{ quality: "WEBDL-1080p", allowed: true, order: 2 },
					{ quality: "WEBRip-1080p", allowed: true, order: 3 },
					{ quality: "HDTV-1080p", allowed: true, order: 4 },
					{ quality: "WEBDL-720p", allowed: true, order: 5 },
					{ quality: "HDTV-720p", allowed: true, order: 6 },
				],
				formatScores: {},
			}),
			profileRepo.create({
				name: "Lossless Music (FLAC)",
				mediaType: "music",
				cutoffQuality: "FLAC-24bit",
				minFormatScore: 0,
				cutoffFormatScore: 100,
				upgradeAllowed: true,
				items: [
					{ quality: "FLAC-24bit", allowed: true, order: 1 },
					{ quality: "FLAC", allowed: true, order: 2 },
					{ quality: "MP3-320", allowed: true, order: 3 },
					{ quality: "MP3-V0", allowed: true, order: 4 },
				],
				formatScores: {},
			}),
			profileRepo.create({
				name: "eBook / Audiobook",
				mediaType: "book",
				cutoffQuality: "EPUB",
				minFormatScore: 0,
				cutoffFormatScore: 100,
				upgradeAllowed: true,
				items: [
					{ quality: "EPUB", allowed: true, order: 1 },
					{ quality: "AZW3", allowed: true, order: 2 },
					{ quality: "M4B", allowed: true, order: 3 },
					{ quality: "MP3", allowed: true, order: 4 },
					{ quality: "PDF", allowed: true, order: 5 },
				],
				formatScores: {},
			}),
		]);
	}

	const indexerCount = await indexerRepo.count();
	if (indexerCount === 0) {
		const publicModules = listTrackerModules().filter(
			(mod) => mod.type === "public" && mod.requiredSettings.every((field) => !field.required),
		);
		if (publicModules.length > 0) {
			await indexerRepo.save(
				publicModules.map((mod) =>
					indexerRepo.create({
						name: mod.name,
						protocol: "module",
						baseUrl: mod.defaultBaseUrl,
						apiKey: "",
						definitionId: mod.id,
						categories: [],
						settings: {},
						priority: 25,
						enableRss: true,
						enableInteractiveSearch: true,
						enableAutomaticSearch: true,
						enabled: true,
						useFlaresolverr: false,
						useProxy: false,
						proxyUrl: null,
						seedRatioLimit: null,
						seedTimeMinutes: null,
						healthStatus: "healthy",
					}),
				),
			);
		}
	}
}
