import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { DATE_COLUMN_TYPE } from "./columnTypes.js";

export type IndexerProtocol = "torznab" | "newznab" | "cardigann" | "module" | "rss";
export type IndexerHealth = "healthy" | "degraded" | "disabled";

@Entity({ name: "indexers" })
export class Indexer {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 128 })
	name!: string;

	@Column({ type: "varchar", length: 32 })
	protocol!: IndexerProtocol;

	@Column({ type: "varchar", length: 1024 })
	baseUrl!: string;

	@Column({ type: "varchar", length: 512, default: "" })
	apiKey!: string;

	@Column({ type: "varchar", length: 128, nullable: true })
	definitionId!: string | null;

	@Column({ type: "simple-json" })
	categories!: number[];

	@Column({ type: "simple-json" })
	settings!: Record<string, unknown>;

	@Column({ type: "int", default: 25 })
	priority!: number;

	@Column({ type: "boolean", default: true })
	enableRss!: boolean;

	@Column({ type: "boolean", default: true })
	enableInteractiveSearch!: boolean;

	@Column({ type: "boolean", default: true })
	enableAutomaticSearch!: boolean;

	@Column({ type: "boolean", default: true })
	enabled!: boolean;

	@Column({ type: "boolean", default: false })
	useFlaresolverr!: boolean;

	@Column({ type: "boolean", default: false })
	useProxy!: boolean;

	@Column({ type: "varchar", length: 512, nullable: true })
	proxyUrl!: string | null;

	@Column({ type: "float", nullable: true })
	seedRatioLimit!: number | null;

	@Column({ type: "int", nullable: true })
	seedTimeMinutes!: number | null;

	@Column({ type: "varchar", length: 32, default: "healthy" })
	healthStatus!: IndexerHealth;

	@Column({ type: "int", default: 0 })
	failureCount!: number;

	@Column({ type: "text", nullable: true })
	lastError!: string | null;

	@Column({ type: DATE_COLUMN_TYPE, nullable: true })
	disabledUntil!: Date | null;

	@CreateDateColumn()
	createdAt!: Date;

	@UpdateDateColumn()
	updatedAt!: Date;
}
