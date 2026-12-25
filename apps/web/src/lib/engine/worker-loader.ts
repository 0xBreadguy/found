import { validatePublishedBundle, type PublishedBundle } from '@found/core';
import type {
	ExtractedMediaBlob,
	ParseWorkerRequest,
	ParseWorkerResponse
} from './parse.worker';

export interface LoadedLocalBundleResult {
	bundle: PublishedBundle;
	/**
	 * The same archive without its session-only `blob:` media: the copy that can
	 * be written to disk and validated again on a later visit.
	 */
	persistableBundle: PublishedBundle;
	/** Pictures read out of a .gdz/.zip, which live only as long as this tab. */
	sessionMediaCount: number;
	warnings: string[];
	sourceLabel: string;
}

export interface OpfsSavedArchive {
	bundle: PublishedBundle;
	sourceLabel: string;
	savedAt: string;
}

/** Refused before the file is read into memory; the worker bounds what it unpacks to. */
const MAX_LOCAL_FILE_BYTES = 200 * 1024 * 1024;

const activeObjectUrls = new Set<string>();
let sharedWorker: Worker | null = null;
let requestCounter = 0;

function getParseWorker(): Worker {
	if (!sharedWorker) {
		sharedWorker = new Worker(new URL('./parse.worker.ts', import.meta.url), {
			type: 'module'
		});
	}
	return sharedWorker;
}

/** A worker that has thrown is not trusted again: the next file gets a fresh one. */
function discardParseWorker(worker: Worker): void {
	worker.terminate();
	if (sharedWorker === worker) sharedWorker = null;
}

export function revokeActiveMediaUrls(): void {
	for (const url of activeObjectUrls) {
		try {
			URL.revokeObjectURL(url);
		} catch {
			// Ignore already-revoked URLs
		}
	}
	activeObjectUrls.clear();
}

export function disposeParseWorker(): void {
	if (sharedWorker) {
		sharedWorker.terminate();
		sharedWorker = null;
	}
	revokeActiveMediaUrls();
}

function withMedia(bundle: PublishedBundle, media: PublishedBundle['media']): PublishedBundle {
	return {
		...bundle,
		media,
		stats: { ...bundle.stats, mediaCount: media.length }
	} as PublishedBundle;
}

/**
 * A local archive shows only pictures that came out of the dropped file itself.
 * Every other `media.src` is a path this origin would resolve against the
 * hosted family site, so it is dropped rather than fetched.
 */
function attachExtractedMediaUrls(
	bundle: PublishedBundle,
	extractedMedia: ExtractedMediaBlob[]
): PublishedBundle {
	revokeActiveMediaUrls();

	const local = new Map<string, { src: string; mimeType: string }>();
	for (const item of extractedMedia) {
		const copy = new Uint8Array(item.bytes.byteLength);
		copy.set(item.bytes);
		const objectUrl = URL.createObjectURL(new Blob([copy], { type: item.mimeType }));
		activeObjectUrls.add(objectUrl);
		for (const id of item.mediaIds) {
			if (!local.has(id)) local.set(id, { src: objectUrl, mimeType: item.mimeType });
		}
	}

	return withMedia(
		bundle,
		bundle.media.flatMap((m) => {
			const match = local.get(m.id);
			return match ? [{ ...m, ...match }] : [];
		})
	);
}

/**
 * Parses a dropped local File (.json, .ged, or .gdz) completely off the main thread
 * inside a Web Worker with zero network requests.
 */
export async function loadBundleFromFile(file: File): Promise<LoadedLocalBundleResult> {
	if (file.size > MAX_LOCAL_FILE_BYTES) {
		throw new Error(
			`"${file.name}" is larger than ${Math.round(MAX_LOCAL_FILE_BYTES / (1024 * 1024))} MB, the most local mode will open.`
		);
	}
	const buffer = await file.arrayBuffer();
	const worker = getParseWorker();
	const id = ++requestCounter;

	const response = await new Promise<ParseWorkerResponse>((resolve, reject) => {
		const onMessage = (event: MessageEvent<ParseWorkerResponse>) => {
			if (event.data?.id !== id) return;
			cleanup();
			resolve(event.data);
		};
		const onError = (err: ErrorEvent | MessageEvent) => {
			cleanup();
			discardParseWorker(worker);
			const detail = 'message' in err && typeof err.message === 'string' ? err.message : '';
			reject(new Error(detail || 'The file could not be read. Try dropping it again.'));
		};
		const cleanup = () => {
			worker.removeEventListener('message', onMessage);
			worker.removeEventListener('error', onError);
			worker.removeEventListener('messageerror', onError);
		};

		worker.addEventListener('message', onMessage);
		worker.addEventListener('error', onError);
		worker.addEventListener('messageerror', onError);

		const request: ParseWorkerRequest = {
			id,
			fileName: file.name,
			buffer,
			referenceYear: new Date().getUTCFullYear()
		};
		worker.postMessage(request, [buffer]);
	});

	if (!response.ok) {
		throw new Error(response.error);
	}

	const bundle = attachExtractedMediaUrls(response.bundle, response.extractedMedia);

	return {
		bundle,
		persistableBundle: withMedia(response.bundle, []),
		sessionMediaCount: bundle.media.length,
		warnings: response.warnings,
		sourceLabel: response.sourceLabel
	};
}

// --- Optional Origin Private File System (OPFS) Local Persistence ---

const OPFS_DIR_NAME = 'found-local-archive';
const OPFS_BUNDLE_FILE = 'published-bundle.json';
const OPFS_META_FILE = 'meta.json';

export function isOpfsSupported(): boolean {
	return (
		typeof navigator !== 'undefined' &&
		typeof navigator.storage !== 'undefined' &&
		typeof navigator.storage.getDirectory === 'function'
	);
}

async function getOpfsArchiveDir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
	if (!isOpfsSupported()) return null;
	try {
		const root = await navigator.storage.getDirectory();
		return await root.getDirectoryHandle(OPFS_DIR_NAME, { create });
	} catch {
		return null;
	}
}

export async function saveToOpfs(
	bundle: PublishedBundle,
	sourceLabel: string
): Promise<boolean> {
	const dir = await getOpfsArchiveDir(true);
	if (!dir) return false;
	try {
		const bundleHandle = await dir.getFileHandle(OPFS_BUNDLE_FILE, { create: true });
		const bundleWritable = await bundleHandle.createWritable();
		await bundleWritable.write(JSON.stringify(bundle));
		await bundleWritable.close();

		const metaHandle = await dir.getFileHandle(OPFS_META_FILE, { create: true });
		const metaWritable = await metaHandle.createWritable();
		await metaWritable.write(
			JSON.stringify({ sourceLabel, savedAt: new Date().toISOString() })
		);
		await metaWritable.close();
		return true;
	} catch {
		return false;
	}
}

export async function loadFromOpfs(): Promise<OpfsSavedArchive | null> {
	const dir = await getOpfsArchiveDir(false);
	if (!dir) return null;
	try {
		const bundleHandle = await dir.getFileHandle(OPFS_BUNDLE_FILE);
		const bundleFile = await bundleHandle.getFile();
		const parsed = JSON.parse(await bundleFile.text()) as unknown;
		const bundle = validatePublishedBundle(parsed);

		let sourceLabel = 'Saved local archive';
		let savedAt = bundle.generatedAt;
		try {
			const metaHandle = await dir.getFileHandle(OPFS_META_FILE);
			const metaFile = await metaHandle.getFile();
			const meta = JSON.parse(await metaFile.text()) as {
				sourceLabel?: string;
				savedAt?: string;
			};
			if (typeof meta.sourceLabel === 'string') sourceLabel = meta.sourceLabel;
			if (typeof meta.savedAt === 'string') savedAt = meta.savedAt;
		} catch {
			// Meta file optional
		}

		return { bundle, sourceLabel, savedAt };
	} catch {
		return null;
	}
}

export async function clearOpfs(): Promise<boolean> {
	if (!isOpfsSupported()) return false;
	try {
		const root = await navigator.storage.getDirectory();
		await root.removeEntry(OPFS_DIR_NAME, { recursive: true });
		return true;
	} catch {
		return false;
	}
}
