import { accessSync, constants, mkdirSync, readdirSync, statfsSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { Controller, Inject } from "@tsed/di";
import { BadRequest, NotFound } from "@tsed/exceptions";
import { BodyParams, PathParams, QueryParams } from "@tsed/platform-params";
import { Delete, Enum, Get, Patch, Post } from "@tsed/schema";
import axios from "axios";
import { config } from "../../config/config.js";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { BlocklistItem } from "../../entities/blocklistItem.entity.js";
import { FetcherSetting } from "../../entities/fetcherSetting.entity.js";
import { Indexer } from "../../entities/indexer.entity.js";
import { NamingConfig } from "../../entities/namingConfig.entity.js";
import { ReleaseHistory } from "../../entities/releaseHistory.entity.js";
import { RootFolder, type MediaDomain } from "../../entities/rootFolder.entity.js";
import { buildProxyAgents } from "../../engine/indexers/modules/httpHelper.js";
import { TailscaleService } from "../../engine/proxy/tailscaleService.js";

@Controller("/api/v1/settings")
export class SettingsController {
	constructor(
		@Inject(FetcherDataSource) private readonly ds: FetcherDataSource,
		@Inject(TailscaleService) private readonly tailscale: TailscaleService,
	) {}

	@Get("/root-folders")
	async listRootFolders(@QueryParams("mediaType") @Enum("movie", "series", "music", "book") mediaType?: MediaDomain) {
		const repo = this.ds.getRepository(RootFolder);
		return mediaType ? repo.findBy({ mediaType }) : repo.find();
	}

	@Post("/root-folders")
	async createRootFolder(@BodyParams() body: Partial<RootFolder>) {
		const repo = this.ds.getRepository(RootFolder);
		return repo.save(repo.create(body));
	}

	@Delete("/root-folders/:id")
	async deleteRootFolder(@PathParams("id") id: string) {
		const res = await this.ds.getRepository(RootFolder).delete({ id });
		if ((res.affected ?? 0) === 0) throw new NotFound(`Root folder '${id}' not found`);
		return { deleted: true, id };
	}

	@Get("/naming")
	async listNaming() {
		return this.ds.getRepository(NamingConfig).find();
	}

	@Patch("/naming/:mediaType")
	async updateNaming(
		@PathParams("mediaType") @Enum("movie", "series", "music", "book") mediaType: MediaDomain,
		@BodyParams() body: Partial<NamingConfig>,
	) {
		const repo = this.ds.getRepository(NamingConfig);
		const existing = await repo.findOneBy({ mediaType });
		if (!existing) throw new NotFound(`Naming config for '${mediaType}' not found`);
		Object.assign(existing, body);
		return repo.save(existing);
	}

	@Get("/history")
	async listHistory(@QueryParams("limit") limit = 100) {
		return this.ds.getRepository(ReleaseHistory).find({
			order: { createdAt: "DESC" },
			take: Math.min(Number(limit) || 100, 500),
		});
	}

	@Get("/blocklist")
	async listBlocklist() {
		return this.ds.getRepository(BlocklistItem).find({ order: { createdAt: "DESC" } });
	}

	@Delete("/blocklist/:id")
	async removeBlocklist(@PathParams("id") id: string) {
		const res = await this.ds.getRepository(BlocklistItem).delete({ id });
		if ((res.affected ?? 0) === 0) throw new NotFound(`Blocklist item '${id}' not found`);
		return { deleted: true, id };
	}

	@Get("/cleanup")
	async getCleanupSettings() {
		const row = await this.ds.getRepository(FetcherSetting).findOneBy({ key: "downloadCleanupMinutes" });
		const parsed = row ? Number.parseInt(row.value, 10) : 0;
		return { downloadCleanupMinutes: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0 };
	}

	@Patch("/cleanup")
	async updateCleanupSettings(@BodyParams() body: { downloadCleanupMinutes?: number }) {
		const raw = Number(body?.downloadCleanupMinutes ?? 0);
		const minutes = Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
		const repo = this.ds.getRepository(FetcherSetting);
		await repo.save(repo.create({ key: "downloadCleanupMinutes", value: String(minutes) }));
		return { downloadCleanupMinutes: minutes };
	}

	@Get("/stall")
	async getStallSettings() {
		const rows = await this.ds.getRepository(FetcherSetting).find({
			where: [{ key: "stallTimeoutMinutes" }, { key: "stallRetryEnabled" }],
		});
		const map = new Map(rows.map((r) => [r.key, r.value]));
		const parsed = map.has("stallTimeoutMinutes") ? Number.parseInt(map.get("stallTimeoutMinutes")!, 10) : 15;
		const stallTimeoutMinutes = Number.isFinite(parsed) && parsed >= 0 ? parsed : 15;
		const stallRetryEnabled = map.has("stallRetryEnabled") ? map.get("stallRetryEnabled") !== "false" : true;
		return { stallTimeoutMinutes, stallRetryEnabled };
	}

	@Patch("/stall")
	async updateStallSettings(@BodyParams() body: { stallTimeoutMinutes?: number; stallRetryEnabled?: boolean }) {
		const current = await this.getStallSettings();
		const raw = body?.stallTimeoutMinutes !== undefined ? Number(body.stallTimeoutMinutes) : current.stallTimeoutMinutes;
		const stallTimeoutMinutes = Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : current.stallTimeoutMinutes;
		const stallRetryEnabled = typeof body?.stallRetryEnabled === "boolean" ? body.stallRetryEnabled : current.stallRetryEnabled;
		const repo = this.ds.getRepository(FetcherSetting);
		await repo.save([
			repo.create({ key: "stallTimeoutMinutes", value: String(stallTimeoutMinutes) }),
			repo.create({ key: "stallRetryEnabled", value: String(stallRetryEnabled) }),
		]);
		return { stallTimeoutMinutes, stallRetryEnabled };
	}

	@Get("/flaresolverr")
	async getFlaresolverrSettings() {
		const rows = await this.ds.getRepository(FetcherSetting).find({
			where: [{ key: "flaresolverrEnabled" }, { key: "flaresolverrUrl" }],
		});
		const map = new Map(rows.map((r) => [r.key, r.value]));
		const url = (map.get("flaresolverrUrl") ?? config.flaresolverrUrl ?? "").trim();
		const enabled = map.has("flaresolverrEnabled") ? map.get("flaresolverrEnabled") === "true" : Boolean(url);
		return { enabled, url };
	}

	@Patch("/flaresolverr")
	async updateFlaresolverrSettings(@BodyParams() body: { enabled?: boolean; url?: string }) {
		const repo = this.ds.getRepository(FetcherSetting);
		const current = await this.getFlaresolverrSettings();
		const enabled = typeof body?.enabled === "boolean" ? body.enabled : current.enabled;
		const url = typeof body?.url === "string" ? body.url.trim().replace(/\/+$/, "") : current.url;
		await repo.save([
			repo.create({ key: "flaresolverrEnabled", value: String(enabled) }),
			repo.create({ key: "flaresolverrUrl", value: url }),
		]);
		return { enabled, url };
	}

	@Post("/flaresolverr/test")
	async testFlaresolverr(@BodyParams() body?: { url?: string }) {
		const current = await this.getFlaresolverrSettings();
		const target = (typeof body?.url === "string" && body.url.trim() ? body.url.trim() : current.url).replace(/\/+$/, "");
		if (!target) {
			return { ok: false, message: "Enter a FlareSolverr URL first." };
		}
		try {
			const res = await axios.post<{ status?: string; version?: string; message?: string }>(
				`${target}/v1`,
				{ cmd: "sessions.list" },
				{ timeout: 10_000 },
			);
			const ok = res.status >= 200 && res.status < 300 && res.data?.status !== "error";
			return {
				ok,
				version: res.data?.version,
				message: ok ? `Connected${res.data?.version ? ` (v${res.data.version})` : ""}` : res.data?.message || `HTTP ${res.status}`,
			};
		} catch (err) {
			return {
				ok: false,
				message: err instanceof Error ? err.message : String(err),
			};
		}
	}

	@Get("/proxy")
	async getProxySettings() {
		const rows = await this.ds.getRepository(FetcherSetting).find({
			where: [{ key: "proxyEnabled" }, { key: "proxyUrl" }, { key: "proxyKind" }],
		});
		const map = new Map(rows.map((r) => [r.key, r.value]));
		const envUrl = process.env.FETCHER_PROXY_URL?.trim() || "";
		const url = (map.get("proxyUrl") ?? envUrl).trim();
		const enabled = map.has("proxyEnabled") ? map.get("proxyEnabled") === "true" : Boolean(url);
		const kind = (map.get("proxyKind") ?? "tailscale") as "tailscale" | "vpn" | "custom";
		return { enabled, url, kind };
	}

	@Patch("/proxy")
	async updateProxySettings(@BodyParams() body: { enabled?: boolean; url?: string; kind?: "tailscale" | "vpn" | "custom" }) {
		const repo = this.ds.getRepository(FetcherSetting);
		const current = await this.getProxySettings();
		const enabled = typeof body?.enabled === "boolean" ? body.enabled : current.enabled;
		const url = typeof body?.url === "string" ? body.url.trim() : current.url;
		const kind = body?.kind && ["tailscale", "vpn", "custom"].includes(body.kind) ? body.kind : current.kind;
		if (url && !/^(https?|socks4a?|socks5h?):\/\/.+/i.test(url)) {
			throw new BadRequest("Proxy URL must start with http://, https://, socks5://, or socks5h://");
		}
		await repo.save([
			repo.create({ key: "proxyEnabled", value: String(enabled) }),
			repo.create({ key: "proxyUrl", value: url }),
			repo.create({ key: "proxyKind", value: kind }),
		]);
		return { enabled, url, kind };
	}

	@Post("/proxy/test")
	async testProxy(@BodyParams() body?: { url?: string }) {
		const current = await this.getProxySettings();
		const target = (typeof body?.url === "string" && body.url.trim() ? body.url.trim() : current.url).trim();
		if (!target) {
			return { ok: false, message: "Enter a VPN or Tailscale proxy URL first." };
		}
		if (!/^(https?|socks4a?|socks5h?):\/\/.+/i.test(target)) {
			return { ok: false, message: "Proxy URL must start with http://, https://, socks5://, or socks5h://" };
		}
		try {
			const res = await axios.get<{ ip?: string }>("https://api.ipify.org?format=json", {
				timeout: 10_000,
				...buildProxyAgents(target),
			});
			const exitIp = typeof res.data?.ip === "string" ? res.data.ip : undefined;
			return {
				ok: res.status >= 200 && res.status < 300,
				exitIp,
				message: exitIp ? `Proxy connected (Exit IP: ${exitIp})` : "Proxy connected",
			};
		} catch (err) {
			return {
				ok: false,
				message: err instanceof Error ? err.message : String(err),
			};
		}
	}

	@Get("/tailscale/status")
	async getTailscaleStatus() {
		return this.tailscale.getStatus();
	}

	@Post("/tailscale/login")
	async loginTailscale(@BodyParams() body?: { authKey?: string }) {
		return this.tailscale.login(body?.authKey);
	}

	@Post("/tailscale/exit-node")
	async setTailscaleExitNode(@BodyParams() body?: { exitNodeId?: string | null }) {
		return this.tailscale.setExitNode(body?.exitNodeId ?? null);
	}

	@Post("/tailscale/logout")
	async logoutTailscale() {
		return this.tailscale.logout();
	}

	@Get("/download-dir")
	async getDownloadDir() {
		const defaultDownloadDir = resolve((process.env.DOWNLOAD_DIR?.trim() || "./data/downloads"));
		const row = await this.ds.getRepository(FetcherSetting).findOneBy({ key: "downloadDir" });
		const dir = resolve((row?.value || config.downloadDir).trim());
		return { downloadDir: dir, defaultDownloadDir };
	}

	@Patch("/download-dir")
	async updateDownloadDir(@BodyParams() body: { downloadDir?: string }) {
		const raw = typeof body?.downloadDir === "string" ? body.downloadDir.trim() : "";
		if (!raw) {
			throw new BadRequest("Download folder path is required.");
		}
		const target = resolve(raw);
		try {
			mkdirSync(target, { recursive: true });
			accessSync(target, constants.W_OK);
		} catch (err) {
			throw new BadRequest(`Folder '${target}' is not writable: ${err instanceof Error ? err.message : String(err)}`);
		}
		await this.ds.getRepository(FetcherSetting).save(this.ds.getRepository(FetcherSetting).create({ key: "downloadDir", value: target }));
		config.downloadDir = target;
		return { downloadDir: target };
	}

	@Get("/folders")
	async browseFolders(@QueryParams("path", String) rawPath?: string) {
		const defaultDir = resolve((process.env.DOWNLOAD_DIR?.trim() || "./data/downloads"));
		mkdirSync(defaultDir, { recursive: true });
		const rel = (rawPath ?? "").trim().replace(/^\/+|\/+$/g, "");
		const target = rel ? resolve(defaultDir, rel) : defaultDir;
		const relCheck = relative(defaultDir, target);
		if (relCheck.startsWith("..") || relCheck === "..") {
			throw new BadRequest("Path is outside the default download folder.");
		}
		const entries = readdirSync(target, { withFileTypes: true })
			.filter((d) => d.isDirectory() && !d.name.startsWith("."))
			.map((d) => d.name)
			.sort((a, b) => a.localeCompare(b));
		const parentRel = relCheck ? dirname(relCheck) : null;
		return {
			path: relCheck || "",
			fullPath: target,
			parent: parentRel === "." ? "" : parentRel,
			directories: entries,
		};
	}

	@Get("/health")
	async systemHealth() {
		const checks: Array<{ level: "warn" | "error"; message: string }> = [];
		const { downloadDir: dlDir } = await this.getDownloadDir();

		try {
			const stats = statfsSync(dlDir);
			const freeGb = (Number(stats.bavail) * Number(stats.bsize)) / 1024 ** 3;
			if (freeGb < 2) {
				checks.push({ level: "error", message: `Low disk space in download folder (${freeGb.toFixed(1)} GB free): ${dlDir}` });
			}
		} catch {
			checks.push({ level: "error", message: `Download folder is unreachable: ${dlDir}` });
		}

		const roots = await this.ds.getRepository(RootFolder).find();
		for (const root of roots) {
			try {
				accessSync(root.path, constants.W_OK);
			} catch {
				checks.push({ level: "warn", message: `Root folder is not writable: ${root.path}` });
			}
		}

		const indexers = await this.ds.getRepository(Indexer).find();
		const enabledIndexers = indexers.filter((i) => i.enabled);
		if (enabledIndexers.length === 0) {
			checks.push({ level: "warn", message: "No indexers are enabled; automated and interactive searches will return no results." });
		}
		const degraded = enabledIndexers.filter((i) => i.healthStatus === "degraded");
		if (degraded.length > 0) {
			checks.push({
				level: "warn",
				message: `${degraded.length} enabled indexer(s) are degraded: ${degraded.map((i) => i.name).join(", ")}`,
			});
		}

		return {
			status: checks.some((c) => c.level === "error") ? "error" : checks.length > 0 ? "warning" : "healthy",
			checks,
		};
	}
}
