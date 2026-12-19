import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import type { MediaDomain } from "./rootFolder.entity.js";

export type CustomFormatSpecType =
	| "ReleaseTitleSpecification"
	| "ReleaseGroupSpecification"
	| "SourceSpecification"
	| "ResolutionSpecification"
	| "QualityModifierSpecification"
	| "LanguageSpecification"
	| "IndexerFlagSpecification"
	| "SizeSpecification"
	| "EditionSpecification"
	| "AudioCodecSpecification";

export interface CustomFormatSpec {
	name: string;
	implementation: CustomFormatSpecType;
	negate: boolean;
	required: boolean;
	fields: Record<string, unknown>;
}

@Entity({ name: "custom_formats" })
export class CustomFormat {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "varchar", length: 128 })
	name!: string;

	@Column({ type: "varchar", length: 32 })
	mediaType!: MediaDomain;

	@Column({ type: "boolean", default: false })
	includeWhenRenaming!: boolean;

	@Column({ type: "simple-json" })
	specifications!: CustomFormatSpec[];

	@CreateDateColumn()
	createdAt!: Date;

	@UpdateDateColumn()
	updatedAt!: Date;
}
