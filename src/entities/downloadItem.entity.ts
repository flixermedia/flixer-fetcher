import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { DATE_COLUMN_TYPE } from "./columnTypes.js";

export type DownloadProtocol = "torrent" | "usenet";
export type DownloadClientType = "native-bt" | "native-nzb" | "deluge" | "qbittorrent" | "sabnzbd";
export type DownloadStatus =
	| "queued"
	| "downloading"
	| "seeding"
	| "unpacking"
	| "importing"
	| "imported"
	| "completed"
	| "failed"
	| "paused"
	| "stalled";

@Entity({ name: "downloads" })
export class DownloadItem {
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

	@Column({ type: "varchar", length: 16 })
	protocol!: DownloadProtocol;

	@Column({ type: "varchar", length: 32, default: "native-bt" })
	clientType!: DownloadClientType;

	@Column({ type: "varchar", length: 256, nullable: true })
	externalId!: string | null;

	@Column({ type: "varchar", length: 512 })
	title!: string;

	@Column({ type: "text" })
	downloadUrl!: string;

	@Column({ type: "varchar", length: 32, default: "queued" })
	status!: DownloadStatus;

	@Column({ type: "float", default: 0 })
	progress!: number;

	@Column({ type: "bigint", default: 0 })
	sizeBytes!: number;

	@Column({ type: "bigint", default: 0 })
	downloadedBytes!: number;

	@Column({ type: "bigint", default: 0 })
	uploadedBytes!: number;

	@Column({ type: "int", default: 0 })
	downloadSpeed!: number;

	@Column({ type: "int", default: 0 })
	uploadSpeed!: number;

	@Column({ type: "int", nullable: true })
	etaSeconds!: number | null;

	@Column({ type: "float", default: 0 })
	ratio!: number;

	@Column({ type: "boolean", default: false })
	isPrivate!: boolean;

	@Column({ type: "varchar", length: 1024, nullable: true })
	savePath!: string | null;

	@Column({ type: "text", nullable: true })
	errorMessage!: string | null;

	@CreateDateColumn()
	addedAt!: Date;

	@UpdateDateColumn()
	updatedAt!: Date;

	@Column({ type: DATE_COLUMN_TYPE, nullable: true })
	lastProgressAt!: Date | null;

	@Column({ type: DATE_COLUMN_TYPE, nullable: true })
	completedAt!: Date | null;
}
