import "@tsed/ajv";
import "@tsed/platform-fastify";
import { Configuration, Inject } from "@tsed/di";
import { application } from "@tsed/platform-http";
import type { PlatformFastifyPluginSettings } from "@tsed/platform-fastify";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { QueryRunner } from "typeorm";
import * as api from "./api.js";
import { config } from "./config/config.js";
import { FetcherDataSource } from "./datasources/fetcherDataSource.js";
import { applyRlsSession, runInRlsScope, runWithRlsTransaction } from "./datasources/rlsContext.js";
import { FetcherSetting } from "./entities/fetcherSetting.entity.js";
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
	@Inject(FetcherDataSource)
	private readonly ds!: FetcherDataSource;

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

		if (config.databaseUrl) {
			const rlsQueryRunners = new WeakMap<FastifyRequest, { qr: QueryRunner; finished: boolean }>();
			const finishRls = async (request: FastifyRequest, commit: boolean): Promise<void> => {
				const entry = rlsQueryRunners.get(request);
				if (!entry || entry.finished) return;
				entry.finished = true;
				rlsQueryRunners.delete(request);
				try {
					if (entry.qr.isTransactionActive) {
						if (commit) await entry.qr.commitTransaction();
						else await entry.qr.rollbackTransaction();
					}
				} finally {
					await entry.qr.release();
				}
			};

			rawApp.addHook("onRequest", (request, _reply, done) => {
				const path = request.url.split("?")[0] || "";
				if (!this.ds?.isInitialized || !path.startsWith("/api/v1/")) {
					done();
					return;
				}
				const userIdHeader = request.headers["x-flixer-user-id"];
				const roleHeader = request.headers["x-flixer-user-role"];
				const identity = {
					userId: typeof userIdHeader === "string" ? userIdHeader : "",
					role: typeof roleHeader === "string" && roleHeader ? roleHeader : "admin",
				};

				const qr = this.ds.createQueryRunner();
				void qr
					.connect()
					.then(async () => {
						if (request.raw.aborted || request.raw.destroyed) {
							await qr.release().catch(() => {});
							done();
							return;
						}
						await qr.startTransaction();
						await applyRlsSession(qr, identity);
						rlsQueryRunners.set(request, { qr, finished: false });
						runInRlsScope(qr.manager, done);
					})
					.catch(async (err) => {
						if (qr.isTransactionActive) await qr.rollbackTransaction().catch(() => {});
						await qr.release().catch(() => {});
						done(err instanceof Error ? err : new Error(String(err)));
					});
			});

			rawApp.addHook("onResponse", async (request: FastifyRequest, reply: FastifyReply) => {
				await finishRls(request, reply.statusCode < 500);
			});
			rawApp.addHook("onError", async (request: FastifyRequest) => {
				await finishRls(request, false);
			});
			rawApp.addHook("onRequestAbort", async (request: FastifyRequest) => {
				await finishRls(request, false);
			});
		}
	}

	$afterRoutesInit(): void {
		const runSystemTask = <T>(fn: () => Promise<T>): Promise<T> =>
			config.databaseUrl ? runWithRlsTransaction(this.ds, { role: "admin" }, fn) : fn();

		if (this.ds?.isInitialized) {
			void runSystemTask(async () => {
				const row = await this.ds.getRepository(FetcherSetting).findOneBy({ key: "downloadDir" });
				if (row?.value?.trim()) {
					config.downloadDir = row.value.trim();
				}
			}).catch(() => {});
		}

		this.downloads.onDownloadCompleted(async (dl) => {
			await runSystemTask(() => this.importer.importDownload(dl));
		});
		this.downloads.onDownloadStalled(async (dl) => {
			await runSystemTask(() => this.huntarr.retryStalledDownload(dl));
		});

		this.scheduler.registerHandler(FETCHER_QUEUES.DOWNLOAD_MONITOR, async () => {
			await runSystemTask(() => this.downloads.pollActiveDownloads());
		});
		this.scheduler.registerHandler(FETCHER_QUEUES.RSS_SYNC, async () => {
			await runSystemTask(() => this.huntarr.processRssSync().then(() => undefined));
		});
		this.scheduler.registerHandler(FETCHER_QUEUES.HUNT_MISSING, async () => {
			await runSystemTask(() => this.huntarr.runCycle("missing").then(() => undefined));
		});
		this.scheduler.registerHandler(FETCHER_QUEUES.HUNT_UPGRADE, async () => {
			await runSystemTask(() => this.huntarr.runCycle("upgrade").then(() => undefined));
		});
	}
}
