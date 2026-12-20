import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { Inject, Injectable, OnDestroy } from "@tsed/di";
import { BadRequest } from "@tsed/exceptions";
import { $log } from "@tsed/logger";
import { config } from "../../config/config.js";
import { FetcherDataSource } from "../../datasources/fetcherDataSource.js";
import { FetcherSetting } from "../../entities/fetcherSetting.entity.js";

const execFileAsync = promisify(execFile);

export interface TailscalePeerInfo {
	id: string;
	hostName: string;
	dnsName: string;
	tailscaleIPs: string[];
	os: string;
	online: boolean;
	exitNodeOption: boolean;
	exitNode: boolean;
}

export interface TailscaleStatusView {
	installed: boolean;
	running: boolean;
	backendState: string;
	authUrl: string | null;
	self: { hostName: string; tailscaleIPs: string[] } | null;
	exitNodeId: string | null;
	exitNodeName: string | null;
	peers: TailscalePeerInfo[];
	socksUrl: string;
}

const SOCKS_ADDR = "127.0.0.1:1055";
const SOCKS_URL = `socks5h://${SOCKS_ADDR}`;

@Injectable()
export class TailscaleService implements OnDestroy {
	private daemon: ChildProcess | null = null;
	private readonly stateDir = resolve(dirname(config.downloadDir), "tailscale");
	private readonly socketPath = resolve(this.stateDir, "tailscaled.sock");

	constructor(@Inject(FetcherDataSource) private readonly ds: FetcherDataSource) {}

	$onDestroy(): void {
		if (this.daemon && !this.daemon.killed) {
			this.daemon.kill("SIGTERM");
			this.daemon = null;
		}
	}

	private async isBinaryAvailable(): Promise<boolean> {
		try {
			await execFileAsync("tailscale", ["--version"], { timeout: 3_000 });
			await execFileAsync("tailscaled", ["--version"], { timeout: 3_000 });
			return true;
		} catch {
			return false;
		}
	}

	private async runCli(args: string[], timeoutMs = 10_000): Promise<{ stdout: string; stderr: string }> {
		return execFileAsync("tailscale", [`--socket=${this.socketPath}`, ...args], { timeout: timeoutMs });
	}

	private async ensureDaemon(): Promise<void> {
		if (existsSync(this.socketPath)) {
			try {
				await this.runCli(["status", "--json"], 2_500);
				return;
			} catch {
				// Stale socket or daemon not ready yet; fall through to spawn
			}
		}

		if (this.daemon && !this.daemon.killed) {
			return;
		}

		mkdirSync(this.stateDir, { recursive: true });
		const child = spawn(
			"tailscaled",
			[
				"--tun=userspace-networking",
				`--statedir=${this.stateDir}`,
				`--socket=${this.socketPath}`,
				`--socks5-server=${SOCKS_ADDR}`,
			],
			{ stdio: ["ignore", "pipe", "pipe"] },
		);

		child.on("exit", (code) => {
			if (this.daemon === child) this.daemon = null;
			$log.info({ event: "TAILSCALED_EXITED", code });
		});
		this.daemon = child;

		for (let i = 0; i < 20; i++) {
			await new Promise((r) => setTimeout(r, 250));
			if (existsSync(this.socketPath)) {
				try {
					await this.runCli(["status", "--json"], 2_000);
					return;
				} catch {
					// keep waiting
				}
			}
		}
		throw new BadRequest("Timed out waiting for userspace tailscaled to start.");
	}

	async getStatus(): Promise<TailscaleStatusView> {
		const installed = await this.isBinaryAvailable();
		if (!installed) {
			return {
				installed: false,
				running: false,
				backendState: "NotInstalled",
				authUrl: null,
				self: null,
				exitNodeId: null,
				exitNodeName: null,
				peers: [],
				socksUrl: SOCKS_URL,
			};
		}

		if (!existsSync(this.socketPath)) {
			return {
				installed: true,
				running: false,
				backendState: "Stopped",
				authUrl: null,
				self: null,
				exitNodeId: null,
				exitNodeName: null,
				peers: [],
				socksUrl: SOCKS_URL,
			};
		}

		try {
			const { stdout } = await this.runCli(["status", "--json"], 4_000);
			const parsed = JSON.parse(stdout) as {
				BackendState?: string;
				AuthURL?: string;
				Self?: { HostName?: string; TailscaleIPs?: string[] };
				ExitNodeStatus?: { ID?: string };
				Peer?: Record<
					string,
					{
						ID?: string;
						HostName?: string;
						DNSName?: string;
						TailscaleIPs?: string[];
						OS?: string;
						Online?: boolean;
						ExitNodeOption?: boolean;
						ExitNode?: boolean;
					}
				>;
			};

			const peers: TailscalePeerInfo[] = Object.entries(parsed.Peer ?? {})
				.map(([key, p]) => ({
					id: p.ID || key,
					hostName: p.HostName || p.DNSName?.split(".")[0] || key,
					dnsName: (p.DNSName || "").replace(/\.$/, ""),
					tailscaleIPs: p.TailscaleIPs ?? [],
					os: p.OS ?? "",
					online: Boolean(p.Online),
					exitNodeOption: Boolean(p.ExitNodeOption),
					exitNode: Boolean(p.ExitNode),
				}))
				.sort((a, b) => Number(b.exitNodeOption) - Number(a.exitNodeOption) || Number(b.online) - Number(a.online) || a.hostName.localeCompare(b.hostName));

			const activeExit = peers.find((p) => p.exitNode || (parsed.ExitNodeStatus?.ID && p.id === parsed.ExitNodeStatus.ID));

			return {
				installed: true,
				running: parsed.BackendState === "Running",
				backendState: parsed.BackendState ?? "Unknown",
				authUrl: parsed.AuthURL || null,
				self: parsed.Self
					? {
							hostName: parsed.Self.HostName ?? "flixer-fetcher",
							tailscaleIPs: parsed.Self.TailscaleIPs ?? [],
						}
					: null,
				exitNodeId: activeExit?.id ?? parsed.ExitNodeStatus?.ID ?? null,
				exitNodeName: activeExit?.hostName ?? null,
				peers,
				socksUrl: SOCKS_URL,
			};
		} catch {
			return {
				installed: true,
				running: false,
				backendState: "Stopped",
				authUrl: null,
				self: null,
				exitNodeId: null,
				exitNodeName: null,
				peers: [],
				socksUrl: SOCKS_URL,
			};
		}
	}

	async login(authKey?: string): Promise<TailscaleStatusView> {
		if (!(await this.isBinaryAvailable())) {
			throw new BadRequest("Tailscale CLI/daemon is not installed on this host.");
		}
		await this.ensureDaemon();

		const args = ["up", "--hostname=flixer-fetcher", "--accept-routes=false", "--timeout=4s"];
		if (authKey?.trim()) {
			args.push(`--authkey=${authKey.trim()}`);
		}

		try {
			await this.runCli(args, 8_000);
		} catch {
			// `tailscale up` exits/times out while waiting for interactive browser login; status --json still exposes AuthURL.
		}

		return this.getStatus();
	}

	async setExitNode(exitNodeId: string | null): Promise<TailscaleStatusView> {
		if (!(await this.isBinaryAvailable())) {
			throw new BadRequest("Tailscale CLI/daemon is not installed on this host.");
		}
		await this.ensureDaemon();
		const rawTarget = exitNodeId?.trim() || "";
		let target = rawTarget;
		if (rawTarget) {
			const status = await this.getStatus();
			const peer = status.peers.find(
				(p) => p.id === rawTarget || p.hostName === rawTarget || p.dnsName === rawTarget || p.tailscaleIPs.includes(rawTarget),
			);
			if (peer) {
				target = peer.tailscaleIPs[0] || peer.hostName;
			}
		}
		await this.runCli(["set", `--exit-node=${target}`, "--exit-node-allow-lan-access=true"], 8_000);

		const repo = this.ds.getRepository(FetcherSetting);
		await repo.save([
			repo.create({ key: "proxyKind", value: "tailscale" }),
			repo.create({ key: "proxyUrl", value: SOCKS_URL }),
			repo.create({ key: "proxyEnabled", value: target ? "true" : "false" }),
		]);

		return this.getStatus();
	}

	async logout(): Promise<TailscaleStatusView> {
		if (existsSync(this.socketPath)) {
			try {
				await this.runCli(["logout"], 6_000);
			} catch {
				// ignore if already logged out
			}
		}
		const repo = this.ds.getRepository(FetcherSetting);
		const kindRow = await repo.findOneBy({ key: "proxyKind" });
		if (kindRow?.value === "tailscale") {
			await repo.save(repo.create({ key: "proxyEnabled", value: "false" }));
		}
		return this.getStatus();
	}
}
