import { describe, expect, it } from "vitest";
import type { CustomFormat } from "../../entities/customFormat.entity.js";
import type { QualityProfile } from "../../entities/qualityProfile.entity.js";
import type { ReleaseCandidate } from "../indexers/types.js";
import { isUpgradeCandidate, rankScoredReleases, scoreRelease } from "./releaseScorer.js";

const movieProfile: QualityProfile = {
	id: "prof-1",
	name: "HD Movie",
	mediaType: "movie",
	cutoffQuality: "Bluray-1080p",
	minFormatScore: 0,
	cutoffFormatScore: 100,
	upgradeAllowed: true,
	items: [
		{ quality: "Bluray-1080p", allowed: true, order: 1 },
		{ quality: "WEBDL-1080p", allowed: true, order: 2 },
		{ quality: "WEBRip-1080p", allowed: true, order: 3 },
	],
	formatScores: {
		"cf-atmos": 50,
		"cf-bad-group": -200,
	},
	createdAt: new Date(),
	updatedAt: new Date(),
};

const customFormats: CustomFormat[] = [
	{
		id: "cf-atmos",
		name: "TrueHD Atmos",
		mediaType: "movie",
		includeWhenRenaming: false,
		specifications: [
			{
				name: "Atmos",
				implementation: "ReleaseTitleSpecification",
				negate: false,
				required: true,
				fields: { value: "\\b(truehd|atmos)\\b" },
			},
		],
		createdAt: new Date(),
		updatedAt: new Date(),
	},
	{
		id: "cf-bad-group",
		name: "Bad Group",
		mediaType: "movie",
		includeWhenRenaming: false,
		specifications: [
			{
				name: "YIFY",
				implementation: "ReleaseGroupSpecification",
				negate: false,
				required: true,
				fields: { value: "^YIFY$" },
			},
		],
		createdAt: new Date(),
		updatedAt: new Date(),
	},
];

function makeCandidate(title: string, seeders = 10): ReleaseCandidate {
	return {
		guid: title,
		title,
		downloadUrl: "magnet:?xt=urn:btih:1234",
		sizeBytes: 5 * 1024 ** 3,
		seeders,
		leechers: 1,
		protocol: "torrent",
		indexerId: "idx-1",
		indexerName: "Test",
		publishDate: new Date(),
		categories: [2000],
		flags: [],
	};
}

describe("releaseScorer", () => {
	it("scores TRaSH custom formats and rejects negative scores below minFormatScore", () => {
		const good = scoreRelease(makeCandidate("Movie.2024.1080p.BluRay.TrueHD.Atmos-FraMeSToR"), movieProfile, customFormats);
		const bad = scoreRelease(makeCandidate("Movie.2024.1080p.WEBRip-YIFY"), movieProfile, customFormats);

		expect(good.allowed).toBe(true);
		expect(good.customFormatScore).toBe(50);
		expect(good.matchedFormats).toEqual(["TrueHD Atmos"]);

		expect(bad.allowed).toBe(false);
		expect(bad.customFormatScore).toBe(-200);
	});

	it("ranks allowed higher quality and higher CF score first", () => {
		const web = scoreRelease(makeCandidate("Movie.2024.1080p.WEB-DL-FLUX"), movieProfile, customFormats);
		const blurayAtmos = scoreRelease(makeCandidate("Movie.2024.1080p.BluRay.TrueHD.Atmos-SPARKS"), movieProfile, customFormats);
		const ranked = rankScoredReleases([web, blurayAtmos]);
		expect(ranked[0].candidate.title).toContain("BluRay.TrueHD.Atmos");
	});

	it("detects upgrades until cutoff quality and cutoff format score", () => {
		const candidate = scoreRelease(makeCandidate("Movie.2024.1080p.BluRay.TrueHD.Atmos-SPARKS"), movieProfile, customFormats);
		expect(isUpgradeCandidate("WEBDL-1080p", 0, candidate, movieProfile)).toBe(true);
		expect(isUpgradeCandidate("Bluray-1080p", 100, candidate, movieProfile)).toBe(false);
	});
});
