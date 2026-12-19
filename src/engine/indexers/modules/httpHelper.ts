import axios, { type AxiosRequestConfig } from "axios";
import { config } from "../../../config/config.js";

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
	};

	try {
		const res = await axios.get<string>(url, reqConfig);
		return typeof res.data === "string" ? res.data : JSON.stringify(res.data);
	} catch (err) {
		const status = axios.isAxiosError(err) ? err.response?.status : undefined;
		if ((status === 403 || status === 503) && config.flaresolverrUrl) {
			const solved = await axios.post<{ solution?: { response?: string } }>(
				`${config.flaresolverrUrl}/v1`,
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
			Accept: "application/json",
			...options.headers,
		},
	});
	return res.data;
}
