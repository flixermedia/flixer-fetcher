import { injectable, logger } from "@tsed/di";
import { Client as PgClient } from "pg";
import { DataSource } from "typeorm";
import { config } from "../config/config.js";
import { ENTITIES } from "./entityList.js";
import { wrapRlsDataSource } from "./rlsContext.js";
import { seedDefaultConfigs } from "./seedDefaults.js";

function sanitizeSchema(schema: string): string {
	const safeSchema = schema.replace(/[^a-zA-Z0-9_]/g, "");
	if (!safeSchema) {
		throw new Error(`Invalid PostgreSQL schema name: ${schema}`);
	}
	return safeSchema;
}

async function ensurePostgresSchema(url: string, schema: string): Promise<void> {
	const safeSchema = sanitizeSchema(schema);
	const client = new PgClient({ connectionString: url });
	await client.connect();
	try {
		await client.query(`CREATE SCHEMA IF NOT EXISTS "${safeSchema}"`);
	} finally {
		await client.end();
	}
}

/** Ensures the restricted flixer_app role, helper functions, schema grants, and admin RLS policies exist on all fetcher tables. */
export async function ensureFetcherRlsPolicies(dataSource: DataSource, schema: string): Promise<void> {
	const safeSchema = sanitizeSchema(schema);
	const qr = dataSource.createQueryRunner();
	await qr.connect();
	try {
		await qr.query(`
			DO $$
			BEGIN
				IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'flixer_app') THEN
					CREATE ROLE flixer_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
				END IF;
			END
			$$;
		`);
		await qr.query(`
			CREATE OR REPLACE FUNCTION public.app_current_user_id() RETURNS uuid
			LANGUAGE sql STABLE AS $$
				SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
			$$;
		`);
		await qr.query(`
			CREATE OR REPLACE FUNCTION public.app_current_user_role() RETURNS text
			LANGUAGE sql STABLE AS $$
				SELECT COALESCE(NULLIF(current_setting('app.user_role', true), ''), 'anonymous');
			$$;
		`);
		await qr.query(`GRANT USAGE ON SCHEMA "${safeSchema}" TO flixer_app`);
		await qr.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "${safeSchema}" TO flixer_app`);
		await qr.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${safeSchema}" TO flixer_app`);
		await qr.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA "${safeSchema}" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO flixer_app`);
		await qr.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA "${safeSchema}" GRANT USAGE, SELECT ON SEQUENCES TO flixer_app`);

		for (const meta of dataSource.entityMetadatas) {
			const table = meta.tableName.replace(/"/g, "");
			await qr.query(`ALTER TABLE "${safeSchema}"."${table}" ENABLE ROW LEVEL SECURITY`);
			await qr.query(`DROP POLICY IF EXISTS "rls_fetcher_admin" ON "${safeSchema}"."${table}"`);
			await qr.query(`
				CREATE POLICY "rls_fetcher_admin" ON "${safeSchema}"."${table}"
				AS PERMISSIVE FOR ALL TO "flixer_app"
				USING (public.app_current_user_role() = 'admin')
				WITH CHECK (public.app_current_user_role() = 'admin')
			`);
		}
	} finally {
		await qr.release();
	}
}

export async function createFetcherDataSource(options?: { databaseUrl?: string | null; schema?: string }): Promise<DataSource> {
	const databaseUrl = options?.databaseUrl !== undefined ? options.databaseUrl : config.databaseUrl;
	const schema = options?.schema ?? config.databaseSchema;

	if (!databaseUrl) {
		throw new Error("DATABASE_URL must be set to initialize the PostgreSQL DataSource.");
	}

	await ensurePostgresSchema(databaseUrl, schema);
	const dataSource = new DataSource({
		type: "postgres",
		url: databaseUrl,
		schema,
		entities: ENTITIES,
		synchronize: true,
		logging: false,
	});

	await dataSource.initialize();
	await ensureFetcherRlsPolicies(dataSource, schema);
	await seedDefaultConfigs(dataSource);
	return dataSource;
}

export const FetcherDataSource = injectable(Symbol.for("FetcherDataSource"))
	.type("typeorm:datasource")
	.asyncFactory(async () => {
		const ds = await createFetcherDataSource();
		logger().info(`Connected to PostgreSQL (schema: ${config.databaseSchema}) with RLS enabled.`);
		return wrapRlsDataSource(ds);
	})
	.hooks({
		$onDestroy(source) {
			return source.isInitialized ? source.destroy() : undefined;
		},
	})
	.token();

export type FetcherDataSource = DataSource;
