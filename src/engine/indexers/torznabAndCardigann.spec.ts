import { describe, expect, it } from "vitest";
import { parseCardigannHtml } from "./cardigannRunner.js";
import { buildTorznabXml, parseTorznabXml } from "./torznabClient.js";

describe("Torznab & Cardigann parsers", () => {
	it("round-trips ReleaseCandidates through buildTorznabXml and parseTorznabXml", () => {
		const xml = buildTorznabXml([
			{
				guid: "guid-1",
				title: "Arrival.2016.2160p.BluRay.Remux-FraMeSToR",
				downloadUrl: "https://tracker.test/dl/1.torrent",
				magnetUrl: "magnet:?xt=urn:btih:abcdef",
				infoHash: "abcdef",
				sizeBytes: 42_000_000_000,
				seeders: 45,
				leechers: 5,
				protocol: "torrent",
				indexerId: "idx-1",
				indexerName: "TestTracker",
				publishDate: new Date("2026-01-01T00:00:00Z"),
				categories: [2045],
				flags: [],
			},
		]);

		const parsed = parseTorznabXml(xml, { id: "idx-1", name: "TestTracker", protocol: "torznab" });
		expect(parsed).toHaveLength(1);
		expect(parsed[0].title).toBe("Arrival.2016.2160p.BluRay.Remux-FraMeSToR");
		expect(parsed[0].sizeBytes).toBe(42_000_000_000);
		expect(parsed[0].seeders).toBe(45);
		expect(parsed[0].infoHash).toBe("abcdef");
	});

	it("parses Cardigann HTML table rows", () => {
		const html = `
			<table class="torrent-list"><tbody>
				<tr>
					<td>Cat</td>
					<td><a href="/view/123">Frieren S01E01 1080p</a></td>
					<td><a href="/download/123.torrent">DL</a><a href="magnet:?xt=urn:btih:999">Mag</a></td>
					<td>1.5 GiB</td>
					<td>2026-01-02</td>
					<td>120</td>
					<td>10</td>
				</tr>
			</tbody></table>
		`;

		const results = parseCardigannHtml(
			html,
			{
				id: "nyaa",
				name: "Nyaa",
				type: "public",
				links: ["https://nyaa.si"],
				search: {
					paths: [{ path: "?q={{ .Keywords }}" }],
					rows: { selector: "table.torrent-list tbody tr" },
					fields: {
						title: { selector: "td:nth-child(2) a:last-child" },
						details: { selector: "td:nth-child(2) a:last-child", attribute: "href" },
						download: { selector: "td:nth-child(3) a[href$='.torrent']", attribute: "href" },
						magnet: { selector: "td:nth-child(3) a[href^='magnet:']", attribute: "href" },
						size: { selector: "td:nth-child(4)" },
						seeders: { selector: "td:nth-child(6)" },
						leechers: { selector: "td:nth-child(7)" },
					},
				},
			},
			{ id: "idx-nyaa", name: "Nyaa", baseUrl: "https://nyaa.si" },
		);

		expect(results).toHaveLength(1);
		expect(results[0].title).toBe("Frieren S01E01 1080p");
		expect(results[0].downloadUrl).toBe("https://nyaa.si/download/123.torrent");
		expect(results[0].magnetUrl).toBe("magnet:?xt=urn:btih:999");
		expect(results[0].seeders).toBe(120);
		expect(results[0].sizeBytes).toBe(Math.round(1.5 * 1024 ** 3));
	});
});
