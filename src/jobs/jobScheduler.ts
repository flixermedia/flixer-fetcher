import { Inject, Injectable, OnDestroy, OnInit } from "@tsed/di";
import { $log } from "@tsed/logger";
import { PgBoss } from "pg-boss";
import { config } from "../config/config.js";

export const FETCHER_QUEUES = {
	RSS_SYNC: "fetcher-rss-sync",
	HUNT_MISSING: "fetcher-hunt-missing",
	HUNT_UPGRADE: "fetcher-hunt-upgrade",
	DOWNLOAD_MONITOR: "fetcher-download-monitor",
	IMPORT_COMPLETED: "fetcher-import-completed",
} as const;

type JobHandler = () => Promise<void>;

@Injectable()
export class JobScheduler implements OnInit, OnDestroy {
	private boss: PgBoss | null = null;
	private timers: NodeJS.Timeout[] = [];
	private handlers = new Map<string, JobHandler>();

	registerHandler(queue: string, handler: JobHandler): void {
		this.handlers.set(queue, handler);
	}

	async $onInit(): Promise<void> {
		if (config.databaseUrl) {
			try {
				this.boss = new PgBoss({
					connectionString: config.databaseUrl,
					schema: `${config.databaseSchema}_boss`,
				});
				this.boss.on("error", (err) => $log.error({ event: "PGBOSS_ERROR", error: err.message }));
				await this.boss.start();

				for (const [queue, handler] of this.handlers.entries()) {
					await this.boss.createQueue(queue);
					await this.boss.work(queue, async () => {
						await handler();
					});
				}
				await this.boss.schedule(FETCHER_QUEUES.RSS_SYNC, "*/15 * * * *");
				await this.boss.schedule(FETCHER_QUEUES.HUNT_MISSING, "*/10 * * * *");
				await this.boss.schedule(FETCHER_QUEUES.HUNT_UPGRADE, "*/20 * * * *");
				await this.boss.schedule(FETCHER_QUEUES.DOWNLOAD_MONITOR, "* * * * *");
				$log.info("pg-boss scheduler started.");
				return;
			} catch (err) {
				$log.warn(`pg-boss failed to start, falling back to in-process interval timers: ${err instanceof Error ? err.message : String(err)}`);
			}
		}

		if (config.nodeEnv !== "test") {
			this.startFallbackTimers();
		}
	}

	private startFallbackTimers(): void {
		const schedule = (queue: string, ms: number) => {
			const timer = setInterval(() => {
				const handler = this.handlers.get(queue);
				if (handler) {
					void handler().catch((err) => $log.error({ event: "JOB_TIMER_ERROR", queue, error: String(err) }));
				}
			}, ms);
			timer.unref();
			this.timers.push(timer);
		};
		schedule(FETCHER_QUEUES.DOWNLOAD_MONITOR, 5_000);
		schedule(FETCHER_QUEUES.RSS_SYNC, 15 * 60_000);
		schedule(FETCHER_QUEUES.HUNT_MISSING, 10 * 60_000);
		schedule(FETCHER_QUEUES.HUNT_UPGRADE, 20 * 60_000);
	}

	async trigger(queue: string): Promise<void> {
		if (this.boss) {
			await this.boss.send(queue, {});
			return;
		}
		const handler = this.handlers.get(queue);
		if (handler) {
			await handler();
		}
	}

	async $onDestroy(): Promise<void> {
		for (const timer of this.timers) {
			clearInterval(timer);
		}
		this.timers = [];
		if (this.boss) {
			await this.boss.stop();
			this.boss = null;
		}
	}
}
