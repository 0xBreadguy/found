import { validatePublishedBundle, type PublishedBundle } from '@found/core';
import type {
	ExtractedMediaBlob,
	ParseWorkerRequest,
	ParseWorkerResponse
} from './parse.worker';

export interface LoadedLocalBundleResult {
	bundle: PublishedBundle;
	warnings: string[];
	sourceLabel: string;
	mediaObjectUrls: Record<string, string>;
}

export interface OpfsSavedArchive {
	bundle: PublishedBundle;
	sourceLabel: string;
	savedAt: string;
}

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

function attachExtractedMediaUrls(
	bundle: PublishedBundle,
	extractedMedia: ExtractedMediaBlob[]
): { bundle: PublishedBundle; mediaObjectUrls: Record<string, string> } {
	revokeActiveMediaUrls();
	if (extractedMedia.length === 0) {
		return { bundle, mediaObjectUrls: {} };
	}

	const urlByExactPath = new Map<string, string>();
	const urlByBasename = new Map<string, string>();
	const mediaObjectUrls: Record<string, string> = {};

	for (const item of extractedMedia) {
		const copy = new Uint8Array(item.bytes.byteLength);
		copy.set(item.bytes);
		const blob = new Blob([copy], { type: item.mimeType });
		const objectUrl = URL.createObjectURL(blob);
		activeObjectUrls.add(objectUrl);

		const normalized = item.path.replace(/^\/+/, '').toLowerCase();
		const basename = normalized.split('/').pop() ?? normalized;
		urlByExactPath.set(normalized, objectUrl);
		if (!urlByBasename.has(basename)) {
			urlByBasename.set(basename, objectUrl);
		}
		mediaObjectUrls[item.path] = objectUrl;
	}

	if (bundle.media.length === 0) {
		return { bundle, mediaObjectUrls };
	}

	const patchedMedia = bundle.media.map((m) => {
		const cleaned = m.src.replace(/^(\.\/|\/)+/, '').toLowerCase();
		const base = cleaned.split('/').pop() ?? cleaned;
		const matched = urlByExactPath.get(cleaned) ?? urlByBasename.get(base);
		return matched ? { ...m, src: matched } : m;
	});

	return {
		bundle: { ...bundle, media: patchedMedia } as PublishedBundle,
		mediaObjectUrls
	};
}

/**
 * Parses a dropped local File (.json, .ged, or .gdz) completely off the main thread
 * inside a Web Worker with zero network requests.
 */
export async function loadBundleFromFile(file: File): Promise<LoadedLocalBundleResult> {
	const buffer = await file.arrayBuffer();
	const worker = getParseWorker();
	const id = ++requestCounter;

	const response = await new Promise<ParseWorkerResponse>((resolve, reject) => {
		const onMessage = (event: MessageEvent<ParseWorkerResponse>) => {
			if (event.data?.id !== id) return;
			cleanup();
			resolve(event.data);
		};
		const onError = (err: ErrorEvent) => {
			cleanup();
			reject(new Error(err.message || 'Web Worker failed while parsing file.'));
		};
		const cleanup = () => {
			worker.removeEventListener('message', onMessage);
			worker.removeEventListener('error', onError);
		};

		worker.addEventListener('message', onMessage);
		worker.addEventListener('error', onError);

		const request: ParseWorkerRequest = {
			id,
			fileName: file.name,
			buffer,
			referenceYear: new Date().getFullYear()
		};
		worker.postMessage(request, [buffer]);
	});

	if (!response.ok) {
		throw new Error(response.error);
	}

	const { bundle, mediaObjectUrls } = attachExtractedMediaUrls(
		response.bundle,
		response.extractedMedia
	);

	return {
		bundle,
		warnings: response.warnings,
		sourceLabel: response.sourceLabel,
		mediaObjectUrls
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
