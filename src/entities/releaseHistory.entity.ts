import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm";
import type { DownloadProtocol } from "./downloadItem.entity.js";

export type ReleaseEventType = "grabbed" | "imported" | "failed" | "deleted";

@Entity({ name: "release_history" })
export class ReleaseHistory {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 36, nullable: true })
	mediaId!: string | null;

	@Column({ type: "varchar", length: 36, nullable: true })
	episodeId!: string | null;

	@Column({ type: "varchar", length: 36, nullable: true })
	albumId!: string | null;

	@Column({ type: "varchar", length: 36, nullable: true })
	trackId!: string | null;

	@Column({ type: "varchar", length: 36, nullable: true })
	bookId!: string | null;

	@Column({ type: "varchar", length: 36, nullable: true })
	indexerId!: string | null;

	@Column({ type: "varchar", length: 512 })
	releaseTitle!: string;

	@Column({ type: "varchar", length: 512, nullable: true })
	guid!: string | null;

	@Column({ type: "varchar", length: 16 })
	protocol!: DownloadProtocol;

	@Column({ type: "bigint", default: 0 })
	sizeBytes!: number;

	@Column({ type: "varchar", length: 64, nullable: true })
	quality!: string | null;

	@Column({ type: "int", default: 0 })
	customFormatScore!: number;

	@Column({ type: "varchar", length: 32 })
	eventType!: ReleaseEventType;

	@CreateDateColumn()
	createdAt!: Date;
}
