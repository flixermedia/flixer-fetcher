import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const target = resolve(import.meta.dirname, "../node_modules/webtorrent/lib/torrent.js");
if (!existsSync(target)) {
	process.exit(0);
}

const original = readFileSync(target, "utf8");
const needle = "this._debugId = arr2hex(parsedTorrent.infoHash).substring(0, 7)";
const replacement =
	"this._debugId = (typeof parsedTorrent.infoHash === 'string' ? parsedTorrent.infoHash : arr2hex(parsedTorrent.infoHash)).substring(0, 7)";

if (original.includes(needle)) {
	writeFileSync(target, original.replaceAll(needle, replacement));
	console.log("Patched webtorrent/lib/torrent.js for string infoHash compatibility.");
}
