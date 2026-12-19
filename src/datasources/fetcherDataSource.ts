import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { injectable, logger } from "@tsed/di";
import { Client as PgClient } from "pg";
import { DataSource } from "typeorm";
import { config } from "../config/config.js";
import { ENTITIES } from "./entityList.js";
import { seedDefaultConfigs } from "./seedDefaults.js";

async function ensurePostgresSchema(url: string, schema: string): Promise<void> {
	const safeSchema = schema.replace(/[^a-zA-Z0-9_]/g, "");
	if (!safeSchema) {
		throw new Error(`Invalid PostgreSQL schema name: ${schema}`);
	}
	const client = new PgClient({ connectionString: url });
	await client.connect();
	try {
		await client.query(`CREATE SCHEMA IF NOT EXISTS "${safeSchema}"`);
	} finally {
		await client.end();
	}
}

export async function createFetcherDataSource(options?: { sqlitePath?: string; databaseUrl?: string | null; schema?: string }): Promise<DataSource> {
	const databaseUrl = options?.databaseUrl !== undefined ? options.databaseUrl : config.databaseUrl;
	const schema = options?.schema ?? config.databaseSchema;
	const sqlitePath = options?.sqlitePath ?? config.sqlitePath;

	let dataSource: DataSource;
	if (databaseUrl) {
		await ensurePostgresSchema(databaseUrl, schema);
		dataSource = new DataSource({
			type: "postgres",
			url: databaseUrl,
			schema,
			entities: ENTITIES,
			synchronize: true,
			logging: false,
		});
	} else {
		if (sqlitePath !== ":memory:") {
			mkdirSync(dirname(sqlitePath), { recursive: true });
		}
		dataSource = new DataSource({
			type: "better-sqlite3",
			database: sqlitePath,
			entities: ENTITIES,
			synchronize: true,
			logging: false,
		});
	}

	await dataSource.initialize();
	await seedDefaultConfigs(dataSource);
	return dataSource;
}

export const FetcherDataSource = injectable(Symbol.for("FetcherDataSource"))
	.type("typeorm:datasource")
	.asyncFactory(async () => {
		const ds = await createFetcherDataSource();
		logger().info(config.databaseUrl ? `Connected to PostgreSQL (schema: ${config.databaseSchema}).` : `Connected to SQLite (${config.sqlitePath}).`);
		return ds;
	})
	.hooks({
		$onDestroy(source) {
			return source.isInitialized ? source.destroy() : undefined;
		},
	})
	.token();

export type FetcherDataSource = DataSource;
