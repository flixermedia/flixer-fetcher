import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { DATE_COLUMN_TYPE } from "./columnTypes.js";

@Entity({ name: "tracked_episodes" })
export class TrackedEpisode {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 36 })
	mediaId!: string;

	@Column({ type: "int" })
	seasonNumber!: number;

	@Column({ type: "int" })
	episodeNumber!: number;

	@Column({ type: "int", nullable: true })
	absoluteEpisodeNumber!: number | null;

	@Column({ type: "varchar", length: 512 })
	title!: string;

	@Column({ type: "varchar", length: 32, nullable: true })
	airDate!: string | null;

	@Column({ type: "boolean", default: true })
	monitored!: boolean;

	@Column({ type: "boolean", default: false })
	hasFile!: boolean;

	@Column({ type: "varchar", length: 1024, nullable: true })
	filePath!: string | null;

	@Column({ type: "varchar", length: 64, nullable: true })
	currentQuality!: string | null;

	@Column({ type: "int", default: 0 })
	currentFormatScore!: number;

	@Column({ type: DATE_COLUMN_TYPE, nullable: true })
	lastHuntedAt!: Date | null;

	@CreateDateColumn()
	createdAt!: Date;

	@UpdateDateColumn()
	updatedAt!: Date;
}
