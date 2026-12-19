import { describe, expect, it } from "vitest";
import { hasSuspiciousFiles } from "./downloadClientAdapter.js";
import { decodeYenc, parseNzbXml } from "./nativeNzbEngine.js";

describe("Native NZB & Download Safety", () => {
	it("parses NZB XML files and segments", () => {
		const xml = `<?xml version="1.0" encoding="utf-8" ?>
		<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">
			<file subject="test.mkv">
				<groups><group>alt.binaries.teevee</group></groups>
				<segments>
					<segment bytes="1024" number="1">part1@usenet.test</segment>
				</segments>
			</file>
		</nzb>`;
		const files = parseNzbXml(xml);
		expect(files).toHaveLength(1);
		expect(files[0].groups).toEqual(["alt.binaries.teevee"]);
		expect(files[0].segments[0].messageId).toBe("part1@usenet.test");
	});

	it("decodes yEnc payloads", () => {
		const payload = "Hello";
		const encoded = Buffer.from(
			payload
				.split("")
				.map((ch) => String.fromCharCode((ch.charCodeAt(0) + 42) % 256))
				.join(""),
			"latin1",
		);
		const yenc = Buffer.concat([
			Buffer.from("=ybegin line=128 size=5 name=test.txt\r\n", "latin1"),
			encoded,
			Buffer.from("\r\n=yend size=5\r\n", "latin1"),
		]);
		expect(decodeYenc(yenc).toString("utf8")).toBe("Hello");
	});

	it("flags suspicious executable files", () => {
		expect(hasSuspiciousFiles(["Movie.2024.mkv"])).toBeNull();
		expect(hasSuspiciousFiles(["Movie.2024.mkv.exe"])).toContain("Blocked suspicious executable");
	});
});
