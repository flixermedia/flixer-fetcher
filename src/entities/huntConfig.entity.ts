import { Column, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import type { MediaDomain } from "./rootFolder.entity.js";

@Entity({ name: "hunt_configs" })
export class HuntConfig {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 32, unique: true })
	mediaType!: MediaDomain;

	@Column({ type: "boolean", default: true })
	enabled!: boolean;

	@Column({ type: "int", default: 10 })
	missingBatchSize!: number;

	@Column({ type: "int", default: 5 })
	upgradeBatchSize!: number;

	@Column({ type: "int", default: 15 })
	intervalMinutes!: number;

	@Column({ type: "int", default: 24 })
	cooldownHours!: number;

	@Column({ type: "int", default: 2000 })
	sleepBetweenSearchesMs!: number;

	@UpdateDateColumn()
	updatedAt!: Date;
}
