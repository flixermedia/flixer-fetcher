import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import type { MediaDomain } from "./rootFolder.entity.js";

export interface QualityItemConfig {
	quality: string;
	allowed: boolean;
	order: number;
}

@Entity({ name: "quality_profiles" })
export class QualityProfile {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 128 })
	name!: string;

	@Column({ type: "varchar", length: 32 })
	mediaType!: MediaDomain;

	@Column({ type: "varchar", length: 64 })
	cutoffQuality!: string;

	@Column({ type: "int", default: 0 })
	minFormatScore!: number;

	@Column({ type: "int", default: 0 })
	cutoffFormatScore!: number;

	@Column({ type: "boolean", default: true })
	upgradeAllowed!: boolean;

	@Column({ type: "simple-json" })
	items!: QualityItemConfig[];

	@Column({ type: "simple-json" })
	formatScores!: Record<string, number>;

	@CreateDateColumn()
	createdAt!: Date;

	@UpdateDateColumn()
	updatedAt!: Date;
}
