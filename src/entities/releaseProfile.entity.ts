import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";
import type { MediaDomain } from "./rootFolder.entity.js";

export interface PreferredTerm {
	term: string;
	score: number;
}

@Entity({ name: "release_profiles" })
export class ReleaseProfile {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 120 })
	name!: string;

	@Column({ type: "varchar", length: 24 })
	mediaType!: MediaDomain;

	@Column({ type: "boolean", default: true })
	enabled!: boolean;

	@Column({ type: "jsonb", default: () => "'[]'" })
	requiredTerms!: string[];

	@Column({ type: "jsonb", default: () => "'[]'" })
	ignoredTerms!: string[];

	@Column({ type: "jsonb", default: () => "'[]'" })
	preferredTerms!: PreferredTerm[];

	@Column({ type: "int", nullable: true })
	minSizeMb!: number | null;

	@Column({ type: "int", nullable: true })
	maxSizeMb!: number | null;

	@Column({ type: "int", default: 0 })
	delayMinutes!: number;
}
