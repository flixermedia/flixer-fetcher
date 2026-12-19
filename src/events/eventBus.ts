import { EventEmitter } from "node:events";

export type FetcherEventType =
	| "download.queued"
	| "download.progress"
	| "download.completed"
	| "download.failed"
	| "download.stalled"
	| "import.completed"
	| "import.failed"
	| "hunt.started"
	| "hunt.completed"
	| "indexer.health";

export interface FetcherEvent<T = Record<string, unknown>> {
	type: FetcherEventType;
	timestamp: string;
	payload: T;
}

class FetcherEventBus extends EventEmitter {
	publish<T = Record<string, unknown>>(type: FetcherEventType, payload: T): void {
		const event: FetcherEvent<T> = {
			type,
			timestamp: new Date().toISOString(),
			payload,
		};
		this.emit("event", event);
		this.emit(type, event);
	}
}

export const eventBus = new FetcherEventBus();
eventBus.setMaxListeners(100);
