import type { DownloadProtocol } from "../../entities/downloadItem.entity.js";
import type { MediaDomain } from "../../entities/rootFolder.entity.js";

export interface IndexerSearchQuery {
	query?: string;
	mediaType: MediaDomain;
	imdbId?: string;
	tmdbId?: string | number;
	tvdbId?: string | number;
	season?: number;
	episode?: number;
	artist?: string;
	album?: string;
	author?: string;
	book?: string;
	categories?: number[];
	limit?: number;
}

export interface ReleaseCandidate {
	guid: string;
	title: string;
	downloadUrl: string;
	magnetUrl?: string;
	infoHash?: string;
	sizeBytes: number;
	seeders: number;
	leechers: number;
	protocol: DownloadProtocol;
	indexerId: string;
	indexerName: string;
	publishDate: Date;
	categories: number[];
	imdbId?: string;
	tmdbId?: string;
	tvdbId?: string;
	isFreeleech?: boolean;
	flags: string[];
}
