import { BlocklistItem } from "../entities/blocklistItem.entity.js";
import { CustomFormat } from "../entities/customFormat.entity.js";
import { DownloadItem } from "../entities/downloadItem.entity.js";
import { HuntConfig } from "../entities/huntConfig.entity.js";
import { Indexer } from "../entities/indexer.entity.js";
import { NamingConfig } from "../entities/namingConfig.entity.js";
import { QualityProfile } from "../entities/qualityProfile.entity.js";
import { ReleaseHistory } from "../entities/releaseHistory.entity.js";
import { RootFolder } from "../entities/rootFolder.entity.js";
import { TrackedAlbum } from "../entities/trackedAlbum.entity.js";
import { TrackedBook } from "../entities/trackedBook.entity.js";
import { TrackedEpisode } from "../entities/trackedEpisode.entity.js";
import { TrackedMedia } from "../entities/trackedMedia.entity.js";

export const ENTITIES = [
	RootFolder,
	QualityProfile,
	CustomFormat,
	TrackedMedia,
	TrackedEpisode,
	TrackedAlbum,
	TrackedBook,
	Indexer,
	DownloadItem,
	ReleaseHistory,
	BlocklistItem,
	NamingConfig,
	HuntConfig,
];
