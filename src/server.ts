import "@tsed/ajv";
import "@tsed/platform-fastify";
import { Configuration, Inject } from "@tsed/di";
import { application } from "@tsed/platform-http";
import type { PlatformFastifyPluginSettings } from "@tsed/platform-fastify";
import type { FastifyInstance } from "fastify";
import * as api from "./api.js";
import { config } from "./config/config.js";
import { DownloadManagerService } from "./engine/downloaders/downloadManagerService.js";
import { HuntarrService } from "./engine/huntarr/huntarrService.js";
import { ImporterService } from "./engine/importer/importerService.js";
import { IndexerService } from "./engine/indexers/indexerService.js";
import { FETCHER_QUEUES, JobScheduler } from "./jobs/jobScheduler.js";
import { verifyInternalAuth } from "./middleware/internalAuth.js";

@Configuration({
	acceptMimes: ["application/json", "application/xml"],
	httpPort: `${config.host}:${config.port}`,
	httpsPort: false,
	disableComponentsScan: true,
	mount: {
		"/": Object.values(api),
	},
	plugins: [
		{
			use: "@fastify/cors",
			options: {
				origin: true,
				methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
			},
		},
		"@fastify/accepts",
	] satisfies PlatformFastifyPluginSettings[],
	logger: {
		level: config.nodeEnv === "test" ? "off" : "info",
	},
})
export class Server {
	@Inject(DownloadManagerService)
	private readonly downloads!: DownloadManagerService;

	@Inject(ImporterService)
	private readonly importer!: ImporterService;

	@Inject(HuntarrService)
	private readonly huntarr!: HuntarrService;

	@Inject(IndexerService)
	private readonly indexers!: IndexerService;

	@Inject(JobScheduler)
	private readonly scheduler!: JobScheduler;

	$beforeRoutesInit(): void {
		const rawApp = application().rawApp as unknown as FastifyInstance;
		rawApp.addHook("onRequest", verifyInternalAuth);
	}

	$afterRoutesInit(): void {
		this.downloads.onDownloadCompleted(async (dl) => {
			await this.importer.importDownload(dl);
		});

		this.scheduler.registerHandler(FETCHER_QUEUES.DOWNLOAD_MONITOR, async () => {
			await this.downloads.pollActiveDownloads();
		});
		this.scheduler.registerHandler(FETCHER_QUEUES.RSS_SYNC, async () => {
			await this.indexers.search({ mediaType: "movie" }, "rss");
		});
		this.scheduler.registerHandler(FETCHER_QUEUES.HUNT_MISSING, async () => {
			await this.huntarr.runCycle("missing");
		});
		this.scheduler.registerHandler(FETCHER_QUEUES.HUNT_UPGRADE, async () => {
			await this.huntarr.runCycle("upgrade");
		});
	}
}
