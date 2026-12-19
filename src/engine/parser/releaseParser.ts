import type { MediaDomain } from "../../entities/rootFolder.entity.js";

export interface ParsedRelease {
	rawTitle: string;
	cleanTitle: string;
	year: number | null;
	season: number | null;
	episode: number | null;
	episodes: number[];
	absoluteEpisode: number | null;
	isSeasonPack: boolean;
	resolution: string | null;
	source: string | null;
	quality: string;
	videoCodec: string | null;
	hdr: string | null;
	audioCodec: string | null;
	releaseGroup: string | null;
	edition: string | null;
	proper: boolean;
	repack: boolean;
}

function detectResolution(title: string): string | null {
	if (/\b(2160p|4k|uhd)\b/i.test(title)) return "2160p";
	if (/\b1080[pi]\b/i.test(title)) return "1080p";
	if (/\b720p\b/i.test(title)) return "720p";
	if (/\b(480p|576p)\b/i.test(title)) return "480p";
	return null;
}

function detectSource(title: string): string | null {
	if (/\bremux\b/i.test(title)) return "Remux";
	if (/\b(blu-?ray|bdrip|brrip|bdremux)\b/i.test(title)) return "Bluray";
	if (/\b(web-?dl|webdl)\b/i.test(title)) return "WEBDL";
	if (/\b(web-?rip|webrip)\b/i.test(title)) return "WEBRip";
	if (/\bhdtv\b/i.test(title)) return "HDTV";
	if (/\bdvd(rip)?\b/i.test(title)) return "DVD";
	return null;
}

function detectVideoCodec(title: string): string | null {
	if (/\b(x265|h\.?265|hevc)\b/i.test(title)) return "HEVC";
	if (/\b(x264|h\.?264|avc)\b/i.test(title)) return "x264";
	if (/\bav1\b/i.test(title)) return "AV1";
	return null;
}

function detectHdr(title: string): string | null {
	if (/\b(dv|dovi|dolby\.?vision)\b/i.test(title)) return "DV";
	if (/\bhdr10\+/i.test(title)) return "HDR10+";
	if (/\bhdr10?\b/i.test(title)) return "HDR";
	return null;
}

function detectAudioCodec(title: string): string | null {
	if (/\b(truehd|atmos)\b/i.test(title)) return "TrueHD Atmos";
	if (/\b(dts-?hd\.?\s?ma|dts-?x)\b/i.test(title)) return "DTS-HD MA";
	if (/\b(eac3|ddp|dd\+)\b/i.test(title)) return "EAC3";
	if (/\b(ac3|dd5\.?1)\b/i.test(title)) return "AC3";
	if (/\baac\b/i.test(title)) return "AAC";
	if (/\bflac\b/i.test(title)) return "FLAC";
	return null;
}

function detectEdition(title: string): string | null {
	const match = title.match(/\b(director'?s\.?cut|extended|unrated|theatrical|imax|criterion|remastered)\b/i);
	return match ? match[1].replace(/\./g, " ") : null;
}

function detectMusicQuality(title: string): string {
	if (/\b(24[- ]?bit|24bit|96khz|192khz|hi-?res)\b/i.test(title) && /\bflac\b/i.test(title)) return "FLAC-24bit";
	if (/\b(flac|alac|wav|lossless)\b/i.test(title)) return "FLAC";
	if (/\b320(\s?kbps)?\b/i.test(title) || /\bmp3[- ]?320\b/i.test(title)) return "MP3-320";
	if (/\bv0\b/i.test(title)) return "MP3-V0";
	if (/\bmp3\b/i.test(title)) return "MP3-320";
	return "Unknown";
}

function detectBookQuality(title: string): string {
	if (/\bepub\b/i.test(title)) return "EPUB";
	if (/\bazw3\b/i.test(title)) return "AZW3";
	if (/\bm4b\b/i.test(title)) return "M4B";
	if (/\bmp3\b/i.test(title)) return "MP3";
	if (/\bpdf\b/i.test(title)) return "PDF";
	return "Unknown";
}

export function parseReleaseTitle(rawTitle: string, mediaType: MediaDomain = "movie"): ParsedRelease {
	const normalized = rawTitle.trim();

	if (mediaType === "music") {
		const yearMatch = normalized.match(/\b(19\d{2}|20\d{2})\b/);
		return {
			rawTitle,
			cleanTitle: normalized,
			year: yearMatch ? Number.parseInt(yearMatch[1], 10) : null,
			season: null,
			episode: null,
			episodes: [],
			absoluteEpisode: null,
			isSeasonPack: false,
			resolution: null,
			source: null,
			quality: detectMusicQuality(normalized),
			videoCodec: null,
			hdr: null,
			audioCodec: detectAudioCodec(normalized),
			releaseGroup: null,
			edition: null,
			proper: /\bproper\b/i.test(normalized),
			repack: /\brepack\b/i.test(normalized),
		};
	}

	if (mediaType === "book") {
		const yearMatch = normalized.match(/\b(19\d{2}|20\d{2})\b/);
		return {
			rawTitle,
			cleanTitle: normalized,
			year: yearMatch ? Number.parseInt(yearMatch[1], 10) : null,
			season: null,
			episode: null,
			episodes: [],
			absoluteEpisode: null,
			isSeasonPack: false,
			resolution: null,
			source: null,
			quality: detectBookQuality(normalized),
			videoCodec: null,
			hdr: null,
			audioCodec: null,
			releaseGroup: null,
			edition: null,
			proper: false,
			repack: false,
		};
	}

	const resolution = detectResolution(normalized);
	const source = detectSource(normalized);
	const quality = source && resolution ? `${source}-${resolution}` : source || resolution || "Unknown";

	let season: number | null = null;
	let episode: number | null = null;
	const episodes: number[] = [];
	let isSeasonPack = false;

	const seMatch = normalized.match(/\bS(\d{1,2})(?:E(\d{1,3})(?:[-E]+(\d{1,3}))?)?\b/i);
	if (seMatch) {
		season = Number.parseInt(seMatch[1], 10);
		if (seMatch[2]) {
			const firstEp = Number.parseInt(seMatch[2], 10);
			episode = firstEp;
			const lastEp = seMatch[3] ? Number.parseInt(seMatch[3], 10) : firstEp;
			for (let e = firstEp; e <= Math.min(lastEp, firstEp + 50); e++) {
				episodes.push(e);
			}
		} else {
			isSeasonPack = true;
		}
	}

	const yearMatch = normalized.match(/\b(19\d{2}|20\d{2})\b/);
	const groupMatch = normalized.match(/-([A-Za-z0-9]{2,20})(?:\.[a-z0-9]{2,4})?$/);
	const cleanTitle = normalized
		.replace(/\bS\d{1,2}(?:E\d{1,3}(?:[-E]+\d{1,3})?)?\b.*/i, "")
		.replace(/\b(19\d{2}|20\d{2})\b.*/, "")
		.replace(/[._]+/g, " ")
		.trim();

	return {
		rawTitle,
		cleanTitle: cleanTitle || normalized,
		year: yearMatch ? Number.parseInt(yearMatch[1], 10) : null,
		season,
		episode,
		episodes,
		absoluteEpisode: null,
		isSeasonPack,
		resolution,
		source,
		quality,
		videoCodec: detectVideoCodec(normalized),
		hdr: detectHdr(normalized),
		audioCodec: detectAudioCodec(normalized),
		releaseGroup: groupMatch ? groupMatch[1] : null,
		edition: detectEdition(normalized),
		proper: /\bproper\b/i.test(normalized),
		repack: /\brepack\b/i.test(normalized),
	};
}
