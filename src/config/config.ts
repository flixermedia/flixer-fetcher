import "dotenv/config";

export interface FetcherConfig {
	port: number;
	host: string;
	nodeEnv: string;
	databaseUrl: string | null;
	databaseSchema: string;
	sqlitePath: string;
	secret: string;
	flixerUrl: string;
	indexerUrl: string;
	indexerSecret: string;
	flaresolverrUrl: string | null;
	tmdbApiKey: string | null;
	tvdbApiKey: string | null;
	downloadDir: string;
	stagingDir: string;
	btPort: number;
	maxActiveDownloads: number;
	allowPublicTrackers: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): FetcherConfig {
	return {
		port: Number.parseInt(env.PORT ?? "8099", 10) || 8099,
		host: env.HOST ?? "0.0.0.0",
		nodeEnv: env.NODE_ENV ?? "development",
		databaseUrl: env.DATABASE_URL?.trim() || null,
		databaseSchema: env.DATABASE_SCHEMA?.trim() || "fetcher",
		sqlitePath: env.SQLITE_PATH?.trim() || "./data/flixer-fetcher.db",
		secret: env.FETCHER_SECRET?.trim() || env.FLIXER_INTERNAL_SECRET?.trim() || "",
		flixerUrl: (env.FLIXER_URL ?? "http://localhost:8083").replace(/\/+$/, ""),
		indexerUrl: (env.INDEXER_URL ?? "http://localhost:8092").replace(/\/+$/, ""),
		indexerSecret: env.INDEXER_SECRET?.trim() || env.FLIXER_INTERNAL_SECRET?.trim() || "",
		flaresolverrUrl: env.FLARESOLVERR_URL?.trim() ? env.FLARESOLVERR_URL.replace(/\/+$/, "") : null,
		tmdbApiKey: env.TMDB_API_KEY?.trim() || null,
		tvdbApiKey: env.TVDB_API_KEY?.trim() || null,
		downloadDir: env.DOWNLOAD_DIR?.trim() || "./data/downloads",
		stagingDir: env.STAGING_DIR?.trim() || "./data/staging",
		btPort: Number.parseInt(env.BT_PORT ?? "6881", 10) || 6881,
		maxActiveDownloads: Number.parseInt(env.MAX_ACTIVE_DOWNLOADS ?? "5", 10) || 5,
		allowPublicTrackers: env.ALLOW_PUBLIC_TRACKERS !== "false",
	};
}

export const config: FetcherConfig = loadConfig();
