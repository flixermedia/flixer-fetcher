import { randomUUID } from "node:crypto";
import { DataType, newDb } from "pg-mem";
import type { DataSource } from "typeorm";
import { ENTITIES } from "./entityList.js";
import { seedDefaultConfigs } from "./seedDefaults.js";

export async function createTestDataSource(): Promise<DataSource> {
	const db = newDb({ autoCreateForeignKeyIndices: true });
	db.public.registerFunction({
		name: "current_database",
		implementation: () => "flixer_test",
	});
	db.public.registerFunction({
		name: "version",
		implementation: () => "PostgreSQL 16.0 on x86_64-pc-linux-gnu",
	});
	db.public.registerFunction({
		name: "uuid_generate_v4",
		returns: DataType.uuid,
		implementation: () => randomUUID(),
		impure: true,
	});
	const ds: DataSource = await db.adapters.createTypeormDataSource({
		type: "postgres",
		entities: ENTITIES,
		synchronize: true,
		logging: false,
	});
	await ds.initialize();
	await seedDefaultConfigs(ds);
	return ds;
}
