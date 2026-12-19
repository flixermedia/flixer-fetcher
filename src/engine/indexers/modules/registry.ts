import { broadcasTheNetModule } from "./broadcasTheNet.js";
import { eztvModule } from "./eztv.js";
import { fileListModule } from "./fileList.js";
import { hdBitsModule } from "./hdBits.js";
import { ipTorrentsModule } from "./ipTorrents.js";
import { limeTorrentsModule } from "./limeTorrents.js";
import { nyaaModule } from "./nyaa.js";
import { ruTrackerModule } from "./ruTracker.js";
import { thePirateBayModule } from "./thePirateBay.js";
import { torrentGalaxyModule } from "./torrentGalaxy.js";
import { torrentLeechModule } from "./torrentLeech.js";
import type { TrackerModule } from "./trackerModule.js";
import { x1337Module } from "./x1337.js";
import { ytsModule } from "./yts.js";

const ALL_MODULES: TrackerModule[] = [
	x1337Module,
	torrentGalaxyModule,
	thePirateBayModule,
	ytsModule,
	eztvModule,
	nyaaModule,
	limeTorrentsModule,
	ruTrackerModule,
	ipTorrentsModule,
	torrentLeechModule,
	fileListModule,
	hdBitsModule,
	broadcasTheNetModule,
];

const MODULE_MAP = new Map<string, TrackerModule>(ALL_MODULES.map((m) => [m.id, m]));

export function getTrackerModule(id: string | null | undefined): TrackerModule | null {
	if (!id) return null;
	return MODULE_MAP.get(id.toLowerCase()) ?? null;
}

export function listTrackerModules(): TrackerModule[] {
	return [...ALL_MODULES];
}
