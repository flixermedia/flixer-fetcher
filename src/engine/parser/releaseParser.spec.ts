import { describe, expect, it } from "vitest";
import { parseReleaseTitle } from "./releaseParser.js";

describe("parseReleaseTitle", () => {
	it("parses 4K Remux movie with DV/Atmos and release group", () => {
		const parsed = parseReleaseTitle("Dune.Part.Two.2024.2160p.UHD.BluRay.Remux.DV.HDR.TrueHD.Atmos.HEVC-FraMeSToR");
		expect(parsed.cleanTitle).toBe("Dune Part Two");
		expect(parsed.year).toBe(2024);
		expect(parsed.resolution).toBe("2160p");
		expect(parsed.source).toBe("Remux");
		expect(parsed.quality).toBe("Remux-2160p");
		expect(parsed.videoCodec).toBe("HEVC");
		expect(parsed.hdr).toBe("DV");
		expect(parsed.audioCodec).toBe("TrueHD Atmos");
		expect(parsed.releaseGroup).toBe("FraMeSToR");
	});

	it("parses multi-episode TV release", () => {
		const parsed = parseReleaseTitle("Friends.S06E23-E24.1080p.WEB-DL.DDP5.1.H.264-NTb", "series");
		expect(parsed.cleanTitle).toBe("Friends");
		expect(parsed.season).toBe(6);
		expect(parsed.episode).toBe(23);
		expect(parsed.episodes).toEqual([23, 24]);
		expect(parsed.quality).toBe("WEBDL-1080p");
		expect(parsed.isSeasonPack).toBe(false);
	});

	it("parses season pack", () => {
		const parsed = parseReleaseTitle("Severance.S02.2160p.WEB-DL.x265-FLUX", "series");
		expect(parsed.season).toBe(2);
		expect(parsed.isSeasonPack).toBe(true);
		expect(parsed.quality).toBe("WEBDL-2160p");
	});

	it("parses lossless 24-bit FLAC music release", () => {
		const parsed = parseReleaseTitle("Michael Jackson - Thriller (1982) [24Bit-96kHz FLAC]", "music");
		expect(parsed.quality).toBe("FLAC-24bit");
		expect(parsed.year).toBe(1982);
	});

	it("parses EPUB and M4B book releases", () => {
		expect(parseReleaseTitle("Project Hail Mary - Andy Weir (2021) EPUB", "book").quality).toBe("EPUB");
		expect(parseReleaseTitle("Project Hail Mary (Unabridged) M4B", "book").quality).toBe("M4B");
	});
});
