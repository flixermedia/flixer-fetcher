import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { DATE_COLUMN_TYPE } from "./columnTypes.js";
import type { MediaDomain } from "./rootFolder.entity.js";

export interface ExternalMediaIds {
	tmdbId?: string | number;
	imdbId?: string;
	tvdbId?: string | number;
	musicbrainzId?: string;
	openlibraryId?: string;
	flixerDbId?: string;
}

@Entity({ name: "tracked_media" })
export class TrackedMedia {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 32 })
	mediaType!: MediaDomain;

	@Column({ type: "varchar", length: 512 })
	title!: string;

	@Column({ type: "varchar", length: 512 })
	sortTitle!: string;

	@Column({ type: "int", nullable: true })
	year!: number | null;

	@Column({ type: "simple-json" })
	externalIds!: ExternalMediaIds;

	@Column({ type: "boolean", default: true })
	monitored!: boolean;

	@Column({ type: "varchar", length: 36, nullable: true })
	qualityProfileId!: string | null;

	@Column({ type: "varchar", length: 36, nullable: true })
	rootFolderId!: string | null;

	@Column({ type: "varchar", length: 64, default: "wanted" })
	status!: string;

	@Column({ type: "varchar", length: 1024, nullable: true })
	path!: string | null;

	@Column({ type: "boolean", default: false })
	hasFile!: boolean;

	@Column({ type: "varchar", length: 1024, nullable: true })
	currentFilePath!: string | null;

	@Column({ type: "varchar", length: 64, nullable: true })
	currentQuality!: string | null;

	@Column({ type: "int", default: 0 })
	currentFormatScore!: number;

	@Column({ type: "simple-json" })
	tags!: string[];

	@Column({ name: "request_id", type: "varchar", length: 64, nullable: true })
	requestId!: string | null;

	@Column({ name: "requested_by_user_id", type: "varchar", length: 64, nullable: true })
	requestedByUserId!: string | null;

	@Column({ name: "requested_by_name", type: "varchar", length: 120, nullable: true })
	requestedByName!: string | null;

	@Column({ type: DATE_COLUMN_TYPE, nullable: true })
	lastHuntedAt!: Date | null;

	@CreateDateColumn()
	addedAt!: Date;

	@UpdateDateColumn()
	updatedAt!: Date;
}
