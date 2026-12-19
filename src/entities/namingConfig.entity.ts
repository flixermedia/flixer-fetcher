import { Column, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import type { MediaDomain } from "./rootFolder.entity.js";

@Entity({ name: "naming_configs" })
export class NamingConfig {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 32, unique: true })
	mediaType!: MediaDomain;

	@Column({ type: "varchar", length: 512, default: "{Title} ({Year})/{Title} ({Year}) [{Quality}]" })
	primaryFormat!: string;

	@Column({ type: "varchar", length: 256, default: "Season {Season:00}" })
	seasonFolderFormat!: string;

	@Column({ type: "varchar", length: 512, default: "{SeriesTitle} - S{Season:00}E{Episode:00} - {EpisodeTitle} [{Quality}]" })
	episodeFormat!: string;

	@Column({ type: "varchar", length: 512, default: "{Artist}/{Album} ({Year})/{Track:00} - {Title}" })
	musicFormat!: string;

	@Column({ type: "varchar", length: 512, default: "{Author}/{Title} ({Year})/{Title}" })
	bookFormat!: string;

	@Column({ type: "boolean", default: true })
	replaceIllegalChars!: boolean;

	@UpdateDateColumn()
	updatedAt!: Date;
}
