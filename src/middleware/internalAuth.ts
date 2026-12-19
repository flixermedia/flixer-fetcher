import { timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config/config.js";

const PUBLIC_PATHS = new Set(["/healthz", "/readyz", "/api/v1/healthz", "/api/v1/readyz"]);

function safeEquals(a: string, b: string): boolean {
	const bufA = Buffer.from(a);
	const bufB = Buffer.from(b);
	if (bufA.length !== bufB.length) return false;
	return timingSafeEqual(bufA, bufB);
}

export function extractAuthToken(req: FastifyRequest): string {
	const authHeader = req.headers.authorization;
	if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
		return authHeader.slice(7).trim();
	}
	const secretHeader = req.headers["x-flixer-secret"] ?? req.headers["x-api-key"];
	if (typeof secretHeader === "string") {
		return secretHeader.trim();
	}
	const query = req.query as Record<string, unknown> | undefined;
	if (query && typeof query.apikey === "string") {
		return query.apikey.trim();
	}
	return "";
}

export async function verifyInternalAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
	const pathname = req.url.split("?")[0];
	if (PUBLIC_PATHS.has(pathname)) {
		return;
	}
	if (!config.secret) {
		return;
	}
	const token = extractAuthToken(req);
	if (!token || !safeEquals(token, config.secret)) {
		await reply.code(401).send({ error: "unauthorized", message: "Invalid or missing fetcher secret" });
	}
}
