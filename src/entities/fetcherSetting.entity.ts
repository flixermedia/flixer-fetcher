import { Column, Entity, PrimaryColumn, UpdateDateColumn } from "typeorm";
import { DATE_COLUMN_TYPE } from "./columnTypes.js";

@Entity("fetcher_settings")
export class FetcherSetting {
	@PrimaryColumn({ type: "varchar", length: 120 })
	key!: string;

	@Column({ type: "text" })
	value!: string;

	@UpdateDateColumn({ name: "updated_at", type: DATE_COLUMN_TYPE })
	updatedAt!: Date;
}
