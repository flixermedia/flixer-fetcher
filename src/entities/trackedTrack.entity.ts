import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";
import { DATE_COLUMN_TYPE } from "./columnTypes.js";

@Entity({ name: "tracked_tracks" })
export class TrackedTrack {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 36 })
	mediaId!: string;

	@Column({ type: "varchar", length: 36 })
	albumId!: string;

	@Column({ type: "int" })
	trackNumber!: number;

	@Column({ type: "varchar", length: 512 })
	title!: string;

	@Column({ type: "boolean", default: true })
	monitored!: boolean;

	@Column({ type: "boolean", default: false })
	hasFile!: boolean;

	@Column({ type: "varchar", length: 1024, nullable: true })
	filePath!: string | null;

	@Column({ type: "varchar", length: 64, nullable: true })
	currentQuality!: string | null;

	@Column({ type: DATE_COLUMN_TYPE, nullable: true })
	lastHuntedAt!: Date | null;
}
