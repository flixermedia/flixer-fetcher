import { describe, expect, it } from "vitest";
import type { Indexer } from "../../../entities/indexer.entity.js";
import { parseBtnResponse } from "./broadcasTheNet.js";
import { parseEztvResponse } from "./eztv.js";
import { parseFileListResponse } from "./fileList.js";
import { parseHdBitsResponse } from "./hdBits.js";
import { parseIpTorrentsHtml } from "./ipTorrents.js";
import { extractLimeTorrentsMagnet, parseLimeTorrentsHtml } from "./limeTorrents.js";
import { parseNyaaHtml } from "./nyaa.js";
import { getTrackerModule, listTrackerModules } from "./registry.js";
import { parseRuTrackerHtml } from "./ruTracker.js";
import { parseApiBayResponse } from "./thePirateBay.js";
import { parseTorrentGalaxyHtml } from "./torrentGalaxy.js";
import { parseTorrentLeechResponse } from "./torrentLeech.js";
import { validateTrackerSettings } from "./trackerModule.js";
import { extract1337xMagnet, parse1337xSearchHtml } from "./x1337.js";
import { parseYtsResponse } from "./yts.js";

const mockIndexer = (id: string, baseUrl = ""): Indexer =>
	({
		id,
		name: id,
		protocol: "module",
		baseUrl,
		apiKey: "",
		definitionId: id,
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
		failureCount: 0,
		lastError: null,
		disabledUntil: null,
		createdAt: new Date(),
		updatedAt: new Date(),
	}) as Indexer;

describe("Tracker Modules Registry & Parsers (all 13 trackers)", () => {
	it("registers all 13 tracker modules", () => {
		const ids = listTrackerModules().map((m) => m.id);
		expect(ids).toEqual([
			"1337x",
			"torrentgalaxy",
			"thepiratebay",
			"yts",
			"eztv",
			"nyaa",
			"limetorrents",
			"rutracker",
			"iptorrents",
			"torrentleech",
			"filelist",
			"hdbits",
			"broadcasthenet",
		]);
	});

	it("enforces required credentials before private/semi-private modules run", () => {
		const hdbits = getTrackerModule("hdbits")!;
		expect(() => validateTrackerSettings(hdbits, mockIndexer("hdbits"))).toThrow(/requires setting 'username'/);

		const idx = mockIndexer("hdbits");
		idx.settings = { username: "ash", passkey: "secret" };
		expect(() => validateTrackerSettings(hdbits, idx)).not.toThrow();
	});

	it("parses 1337x search rows and detail magnet", () => {
		const html = `
			<table class="table-list"><tbody><tr>
				<td class="name"><a href="/torrent/123/Dune/">Dune.2024.1080p</a></td>
				<td class="seeds">88</td>
				<td class="leeches">12</td>
				<td class="size">2.4 GB<span>88</span></td>
			</tr></tbody></table>`;
		const res = parse1337xSearchHtml(html, mockIndexer("1337x", "https://1337x.to"));
		expect(res).toHaveLength(1);
		expect(res[0].downloadUrl).toBe("https://1337x.to/torrent/123/Dune/");
		expect(res[0].seeders).toBe(88);

		const mag = extract1337xMagnet(`<a href="magnet:?xt=urn:btih:abc123">Magnet</a>`);
		expect(mag).toBe("magnet:?xt=urn:btih:abc123");
	});

	it("parses TorrentGalaxy HTML", () => {
		const html = `
			<div class="tgxtablerow">
				<a class="txlight" href="/torrent/456/Matrix">The Matrix 1999 1080p</a>
				<a href="/get/456.torrent">DL</a>
				<a href="magnet:?xt=urn:btih:mat123">Mag</a>
				<span class="badge badge-secondary">4.5 GB</span>
				<span title="Seeders/Leechers"><font>42</font><font>3</font></span>
			</div>`;
		const res = parseTorrentGalaxyHtml(html, mockIndexer("torrentgalaxy", "https://torrentgalaxy.to"));
		expect(res).toHaveLength(1);
		expect(res[0].title).toBe("The Matrix 1999 1080p");
		expect(res[0].seeders).toBe(42);
	});

	it("parses The Pirate Bay (apibay) JSON", () => {
		const res = parseApiBayResponse(
			[{ id: "99", name: "Ubuntu 24.04", info_hash: "AABBCC", seeders: "100", leechers: "5", size: "4000000000", added: "1700000000" }],
			mockIndexer("thepiratebay"),
		);
		expect(res).toHaveLength(1);
		expect(res[0].infoHash).toBe("aabbcc");
		expect(res[0].magnetUrl).toContain("xt=urn:btih:AABBCC");
	});

	it("parses YTS JSON", () => {
		const res = parseYtsResponse(
			{
				data: {
					movies: [
						{
							id: 10,
							title: "Arrival",
							year: 2016,
							imdb_code: "tt2543164",
							torrents: [{ url: "https://yts.mx/dl/1", hash: "HASH1", quality: "1080p", type: "bluray", seeds: 55, peers: 4, size_bytes: 2000000000 }],
						},
					],
				},
			},
			mockIndexer("yts"),
		);
		expect(res).toHaveLength(1);
		expect(res[0].title).toBe("Arrival (2016) [1080p] [BLURAY]-YTS");
		expect(res[0].imdbId).toBe("tt2543164");
	});

	it("parses EZTV JSON", () => {
		const res = parseEztvResponse(
			{
				torrents: [
					{
						id: 7,
						hash: "EZHASH",
						filename: "Severance.S02E01.1080p.mkv",
						magnet_url: "magnet:?xt=urn:btih:ezhash",
						torrent_url: "",
						imdb_id: "11280740",
						seeds: 90,
						peers: 10,
						size_bytes: "1500000000",
					},
				],
			},
			mockIndexer("eztv"),
		);
		expect(res).toHaveLength(1);
		expect(res[0].imdbId).toBe("tt11280740");
	});

	it("parses Nyaa HTML", () => {
		const html = `
			<table class="torrent-list"><tbody><tr>
				<td>Cat</td>
				<td><a href="/view/1">Frieren S01E01</a></td>
				<td><a href="/download/1.torrent">DL</a></td>
				<td>1.2 GiB</td><td>2026-01-01</td><td>75</td><td>2</td>
			</tr></tbody></table>`;
		const res = parseNyaaHtml(html, mockIndexer("nyaa", "https://nyaa.si"));
		expect(res).toHaveLength(1);
		expect(res[0].seeders).toBe(75);
	});

	it("parses LimeTorrents HTML and detail magnet", () => {
		const html = `
			<table class="table2"><tr>
				<td class="tdleft"><div class="tt-name"><a href="/Test-torrent-1.html">Test Release 1080p</a></div></td>
				<td class="tdnormal">1 year</td>
				<td class="tdnormal">2.0 GB</td>
				<td class="tdseed">33</td>
				<td class="tdleech">4</td>
			</tr></table>`;
		const res = parseLimeTorrentsHtml(html, mockIndexer("limetorrents", "https://www.limetorrents.lol"));
		expect(res).toHaveLength(1);
		expect(res[0].seeders).toBe(33);
		expect(extractLimeTorrentsMagnet(`<a href="magnet:?xt=urn:btih:lime">Mag</a>`)).toBe("magnet:?xt=urn:btih:lime");
	});

	it("parses RuTracker HTML", () => {
		const html = `
			<table id="tor-tbl"><tbody><tr class="tCenter">
				<td><a class="tLink" href="viewtopic.php?t=1">Pink Floyd - Animals (FLAC)</a></td>
				<td><a class="tr-dl" href="dl.php?t=1">DL</a></td>
				<td class="tor-size">450 MB</td>
				<td><b class="seedmed">19</b></td>
				<td class="leechmed">1</td>
			</tr></tbody></table>`;
		const res = parseRuTrackerHtml(html, mockIndexer("rutracker", "https://rutracker.org/forum"));
		expect(res).toHaveLength(1);
		expect(res[0].downloadUrl).toBe("https://rutracker.org/forum/dl.php?t=1");
	});

	it("parses IPTorrents HTML with freeleech flag", () => {
		const html = `
			<table id="torrents"><tbody><tr>
				<td>Cat</td>
				<td><a class="t_title" href="/details.php?id=1">Movie.2025.1080p</a><span class="free">FreeLeech</span></td>
				<td></td><td><a href="/download.php/1/m.torrent">DL</a></td>
				<td></td><td>8.0 GB</td><td></td><td>25</td><td>2</td>
			</tr></tbody></table>`;
		const res = parseIpTorrentsHtml(html, mockIndexer("iptorrents", "https://iptorrents.com"));
		expect(res).toHaveLength(1);
		expect(res[0].isFreeleech).toBe(true);
		expect(res[0].flags).toContain("freeleech");
	});

	it("parses TorrentLeech JSON", () => {
		const res = parseTorrentLeechResponse(
			{ torrentList: [{ fid: "55", name: "Show.S01E01", filename: "show.torrent", size: 1000, seeders: 20, leechers: 1, download_multiplier: 0 }] },
			mockIndexer("torrentleech", "https://www.torrentleech.org"),
		);
		expect(res).toHaveLength(1);
		expect(res[0].isFreeleech).toBe(true);
	});

	it("parses FileList JSON", () => {
		const res = parseFileListResponse(
			[{ id: 88, name: "Movie.1080p", size: 5000, seeders: 30, leechers: 2, download_link: "https://filelist.io/download.php?id=88", freeleech: 1 }],
			mockIndexer("filelist"),
		);
		expect(res).toHaveLength(1);
		expect(res[0].isFreeleech).toBe(true);
	});

	it("parses HDBits JSON", () => {
		const idx = mockIndexer("hdbits", "https://hdbits.org");
		idx.settings = { passkey: "pk123" };
		const res = parseHdBitsResponse(
			{ status: 0, data: [{ id: 12, name: "Film.2160p.Remux", hash: "HDB1", size: 60000, seeders: 15, leechers: 0, freeleech: "yes", imdb: { id: 1375666 } }] },
			idx,
		);
		expect(res).toHaveLength(1);
		expect(res[0].imdbId).toBe("tt1375666");
		expect(res[0].downloadUrl).toContain("passkey=pk123");
	});

	it("parses BroadcasTheNet JSON-RPC", () => {
		const res = parseBtnResponse(
			{ result: { torrents: { "1": { TorrentID: "1", ReleaseName: "Show.S02E03.1080p", DownloadURL: "https://btn/dl/1", Size: "2000", Seeders: "18", Leechers: "1", TvdbID: "999" } } } },
			mockIndexer("broadcasthenet"),
		);
		expect(res).toHaveLength(1);
		expect(res[0].tvdbId).toBe("999");
		expect(res[0].isFreeleech).toBe(true);
	});
});
