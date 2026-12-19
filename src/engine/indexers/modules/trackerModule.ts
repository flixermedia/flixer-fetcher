import type { Indexer } from "../../../entities/indexer.entity.js";
import type { MediaDomain } from "../../../entities/rootFolder.entity.js";
import type { IndexerSearchQuery, ReleaseCandidate } from "../types.js";

export interface TrackerSettingField {
	key: string;
	label: string;
	type: "string" | "secret" | "boolean";
	required: boolean;
	placeholder?: string;
}

export interface TrackerModule {
	readonly id: string;
	readonly name: string;
	readonly type: "public" | "semi-private" | "private";
	readonly defaultBaseUrl: string;
	readonly description: string;
	readonly supportedMediaTypes: MediaDomain[];
	readonly requiredSettings: TrackerSettingField[];

	search(indexer: Indexer, query: IndexerSearchQuery): Promise<ReleaseCandidate[]>;
	resolveDownload?(indexer: Indexer, candidate: ReleaseCandidate): Promise<string>;
}

export function validateTrackerSettings(module: TrackerModule, indexer: Indexer): void {
	const settings = indexer.settings ?? {};
	for (const field of module.requiredSettings) {
		if (!field.required) continue;
		const val = settings[field.key];
		if (val === undefined || val === null || String(val).trim() === "") {
			throw new Error(`Tracker '${module.name}' requires setting '${field.key}'`);
		}
	}
}
