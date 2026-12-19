import "reflect-metadata";
import { tryCatch } from "@dschz/try-catch";
import { $log } from "@tsed/logger";
import { PlatformFastify } from "@tsed/platform-fastify";
import { Server } from "./server.js";

async function startServer(): Promise<void> {
	const [err, platform] = await tryCatch(async () => {
		const app = await PlatformFastify.bootstrap(Server);
		await app.listen();
		return app;
	});

	if (err) {
		$log.error({ event: "FETCHER_BOOTSTRAP_ERROR", error: err instanceof Error ? err.message : String(err) });
		process.exitCode = 1;
		return;
	}

	const close = async () => {
		$log.warn("Stopping flixer-fetcher gracefully...");
		await tryCatch(() => platform.stop());
		process.exit(0);
	};

	process.on("SIGINT", close);
	process.on("SIGTERM", close);
}

await startServer();
