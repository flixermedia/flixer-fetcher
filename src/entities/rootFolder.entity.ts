import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm";

export type MediaDomain = "movie" | "series" | "music" | "book";

@Entity({ name: "root_folders" })
export class RootFolder {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 32 })
	mediaType!: MediaDomain;

	@Column({ type: "varchar", length: 1024, unique: true })
	path!: string;

	@Column({ type: "varchar", length: 36, nullable: true })
	defaultProfileId!: string | null;

	@CreateDateColumn()
	createdAt!: Date;
}
