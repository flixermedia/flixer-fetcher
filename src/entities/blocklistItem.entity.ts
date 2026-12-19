import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm";
import type { DownloadProtocol } from "./downloadItem.entity.js";

@Entity({ name: "blocklist" })
export class BlocklistItem {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 36, nullable: true })
	mediaId!: string | null;

	@Column({ type: "varchar", length: 512 })
	releaseTitle!: string;

	@Column({ type: "varchar", length: 512, nullable: true })
	guid!: string | null;

	@Column({ type: "varchar", length: 128, nullable: true })
	infoHash!: string | null;

	@Column({ type: "varchar", length: 16 })
	protocol!: DownloadProtocol;

	@Column({ type: "varchar", length: 36, nullable: true })
	indexerId!: string | null;

	@Column({ type: "text" })
	reason!: string;

	@CreateDateColumn()
	createdAt!: Date;
}
