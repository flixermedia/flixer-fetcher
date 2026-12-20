import { AsyncLocalStorage } from "node:async_hooks";
import axios, { type AxiosRequestConfig } from "axios";
import { HttpProxyAgent } from "http-proxy-agent";
import { HttpsProxyAgent } from "https-proxy-agent";
import { SocksProxyAgent } from "socks-proxy-agent";
import { config } from "../../../config/config.js";

export interface IndexerNetworkContext {
	flaresolverrUrl: string | null;
	proxyUrl: string | null;
}

const networkStorage = new AsyncLocalStorage<IndexerNetworkContext>();

export function runWithNetworkContext<T>(ctx: IndexerNetworkContext, fn: () => Promise<T>): Promise<T> {
	return networkStorage.run(ctx, fn);
}

export function buildProxyAgents(proxyUrl?: string | null): Pick<AxiosRequestConfig, "httpAgent" | "httpsAgent" | "proxy"> {
	const trimmed = proxyUrl?.trim();
	if (!trimmed) return {};
	if (/^socks/i.test(trimmed)) {
		const agent = new SocksProxyAgent(trimmed);
		return { httpAgent: agent, httpsAgent: agent, proxy: false };
	}
	return {
		httpAgent: new HttpProxyAgent(trimmed),
		httpsAgent: new HttpsProxyAgent(trimmed),
		proxy: false,
	};
}

export function getActiveProxyAgents(): Pick<AxiosRequestConfig, "httpAgent" | "httpsAgent" | "proxy"> {
	return buildProxyAgents(networkStorage.getStore()?.proxyUrl);
}

export async function fetchWithOptionalSolver(
	url: string,
	options: {
		headers?: Record<string, string>;
		timeoutMs?: number;
		responseType?: "text" | "json";
	} = {},
): Promise<string> {
	const reqConfig: AxiosRequestConfig = {
		timeout: options.timeoutMs ?? 15_000,
		responseType: "text",
		headers: {
			"User-Agent": "FlixerFetcher/0.1",
			...options.headers,
		},
		...getActiveProxyAgents(),
	};

	try {
		const res = await axios.get<string>(url, reqConfig);
		return typeof res.data === "string" ? res.data : JSON.stringify(res.data);
	} catch (err) {
		const status = axios.isAxiosError(err) ? err.response?.status : undefined;
		const storeCtx = networkStorage.getStore();
		const solverUrl = storeCtx !== undefined ? storeCtx.flaresolverrUrl : config.flaresolverrUrl;
		if ((status === 403 || status === 503) && solverUrl) {
			const solved = await axios.post<{ solution?: { response?: string } }>(
				`${solverUrl}/v1`,
				{ cmd: "request.get", url, maxTimeout: 30_000 },
				{ timeout: 35_000 },
			);
			if (solved.data?.solution?.response) {
				return solved.data.solution.response;
			}
		}
		throw err;
	}
}

export async function fetchJson<T>(
	url: string,
	options: { headers?: Record<string, string>; params?: Record<string, unknown>; timeoutMs?: number } = {},
): Promise<T> {
	const res = await axios.get<T>(url, {
		params: options.params,
		timeout: options.timeoutMs ?? 15_000,
		headers: {
			"User-Agent": "FlixerFetcher/0.1",
			Accept: "application/json",
			...options.headers,
		},
		...getActiveProxyAgents(),
	});
	return res.data;
}

export async function postJson<T>(
	url: string,
	body: unknown,
	options: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<T> {
	const res = await axios.post<T>(url, body, {
		timeout: options.timeoutMs ?? 15_000,
		headers: {
			"User-Agent": "FlixerFetcher/0.1",
			"Content-Type": "application/json",
			...options.headers,
		},
		...getActiveProxyAgents(),
	});
	return res.data;
}
