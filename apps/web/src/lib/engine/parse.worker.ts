/// <reference lib="webworker" />

import { unzipSync } from 'fflate';
import {
	assertSupportedSchemaVersion,
	parseGedcomToArchive,
	projectToPublicBundle,
	validatePublishedBundle,
	type PrivateArchive,
	type PublishedBundle
} from '@found/core';

export interface ParseWorkerRequest {
	id: number;
	fileName: string;
	buffer: ArrayBuffer;
	referenceYear?: number;
}

export interface ExtractedMediaBlob {
	/** Path inside the .gdz/.zip archive (normalized with forward slashes) */
	path: string;
	mimeType: string;
	bytes: Uint8Array;
}

export interface ParseWorkerSuccess {
	id: number;
	ok: true;
	bundle: PublishedBundle;
	warnings: string[];
	sourceLabel: string;
	extractedMedia: ExtractedMediaBlob[];
}

export interface ParseWorkerFailure {
	id: number;
	ok: false;
	error: string;
}

export type ParseWorkerResponse = ParseWorkerSuccess | ParseWorkerFailure;

const MIME_BY_EXT: Record<string, string> = {
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.avif': 'image/avif',
	'.svg': 'image/svg+xml',
	'.pdf': 'application/pdf'
};

function decodeTextBytes(bytes: Uint8Array): string {
	// Detect UTF-16 LE/BE BOM or UTF-8 BOM
	if (bytes.length >= 2) {
		if (bytes[0] === 0xff && bytes[1] === 0xfe) {
			return new TextDecoder('utf-16le').decode(bytes.subarray(2));
		}
		if (bytes[0] === 0xfe && bytes[1] === 0xff) {
			return new TextDecoder('utf-16be').decode(bytes.subarray(2));
		}
	}
	if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
		return new TextDecoder('utf-8').decode(bytes.subarray(3));
	}
	return new TextDecoder('utf-8').decode(bytes);
}

function getExtension(path: string): string {
	const idx = path.lastIndexOf('.');
	return idx >= 0 ? path.slice(idx).toLowerCase() : '';
}

function parseJsonPayload(
	text: string,
	fileName: string,
	referenceYear: number
): { bundle: PublishedBundle; warnings: string[] } {
	const parsed = JSON.parse(text) as Record<string, unknown>;
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error(`File "${fileName}" does not contain a valid JSON object.`);
	}

	assertSupportedSchemaVersion(parsed.schemaVersion);

	if (parsed.kind === 'published-bundle') {
		return {
			bundle: validatePublishedBundle(parsed),
			warnings: []
		};
	}

	if (parsed.kind === 'private-archive') {
		const archive = parsed as unknown as PrivateArchive;
		const bundle = projectToPublicBundle(archive, {
			mode: 'public-strict',
			referenceYear,
			keepRedactedPlaceholders: true
		});
		return {
			bundle,
			warnings: [
				'Loaded private archive locally and projected strictly in public-strict mode (living relatives redacted in-browser; zero network upload).'
			]
		};
	}

	throw new Error(
		`Unsupported JSON kind "${String(parsed.kind)}". Expected "published-bundle" or "private-archive".`
	);
}

function parseGedcomPayload(
	text: string,
	fileName: string,
	referenceYear: number
): { bundle: PublishedBundle; warnings: string[] } {
	const rawResult = parseGedcomToArchive(text, {
		title: fileName.replace(/\.(ged|gdz|zip)$/i, '') || 'Imported Family Tree'
	}) as PrivateArchive | { archive: PrivateArchive; warnings?: string[] };

	const archive = 'archive' in rawResult ? rawResult.archive : rawResult;
	const parserWarnings =
		'warnings' in rawResult && Array.isArray(rawResult.warnings) ? rawResult.warnings : [];

	const bundle = projectToPublicBundle(archive, {
		mode: 'public-strict',
		referenceYear,
		keepRedactedPlaceholders: true
	});

	return {
		bundle,
		warnings: [
			...parserWarnings,
			'Imported GEDCOM locally in Web Worker and projected strictly in public-strict mode (zero network requests).'
		]
	};
}

function processBuffer(req: ParseWorkerRequest): ParseWorkerSuccess {
	const referenceYear = req.referenceYear ?? new Date().getFullYear();
	const bytes = new Uint8Array(req.buffer);
	const ext = getExtension(req.fileName);

	if (ext === '.gdz' || ext === '.zip') {
		const entries = unzipSync(bytes);
		const entryNames = Object.keys(entries).sort();

		const extractedMedia: ExtractedMediaBlob[] = [];
		let gedEntryName: string | null = null;
		let jsonEntryName: string | null = null;

		for (const name of entryNames) {
			if (name.endsWith('/') || name.startsWith('__MACOSX/')) continue;
			const entryBytes = entries[name];
			if (!entryBytes) continue;
			const eExt = getExtension(name);

			if (eExt === '.ged' && !gedEntryName) {
				gedEntryName = name;
			} else if (eExt === '.json' && !jsonEntryName) {
				jsonEntryName = name;
			} else if (MIME_BY_EXT[eExt]) {
				// Copy into a clean standalone ArrayBuffer so it can be transferred safely
				const copy = new Uint8Array(entryBytes.byteLength);
				copy.set(entryBytes);
				extractedMedia.push({
					path: name.replace(/\\/g, '/'),
					mimeType: MIME_BY_EXT[eExt]!,
					bytes: copy
				});
			}
		}

		if (gedEntryName && entries[gedEntryName]) {
			const text = decodeTextBytes(entries[gedEntryName]!);
			const { bundle, warnings } = parseGedcomPayload(text, req.fileName, referenceYear);
			return {
				id: req.id,
				ok: true,
				bundle,
				warnings,
				sourceLabel: `${req.fileName} (${gedEntryName})`,
				extractedMedia
			};
		}

		if (jsonEntryName && entries[jsonEntryName]) {
			const text = decodeTextBytes(entries[jsonEntryName]!);
			const { bundle, warnings } = parseJsonPayload(text, jsonEntryName, referenceYear);
			return {
				id: req.id,
				ok: true,
				bundle,
				warnings,
				sourceLabel: `${req.fileName} (${jsonEntryName})`,
				extractedMedia
			};
		}

		throw new Error(
			`Archive "${req.fileName}" does not contain a .ged or Found .json file.`
		);
	}

	if (ext === '.ged') {
		const text = decodeTextBytes(bytes);
		const { bundle, warnings } = parseGedcomPayload(text, req.fileName, referenceYear);
		return {
			id: req.id,
			ok: true,
			bundle,
			warnings,
			sourceLabel: req.fileName,
			extractedMedia: []
		};
	}

	if (ext === '.json') {
		const text = decodeTextBytes(bytes);
		const { bundle, warnings } = parseJsonPayload(text, req.fileName, referenceYear);
		return {
			id: req.id,
			ok: true,
			bundle,
			warnings,
			sourceLabel: req.fileName,
			extractedMedia: []
		};
	}

	// Sniff content if extension is non-standard
	const text = decodeTextBytes(bytes).trimStart();
	if (text.startsWith('{')) {
		const { bundle, warnings } = parseJsonPayload(text, req.fileName, referenceYear);
		return {
			id: req.id,
			ok: true,
			bundle,
			warnings,
			sourceLabel: req.fileName,
			extractedMedia: []
		};
	}
	if (text.startsWith('0 HEAD') || /\n0 @[^@]+@ INDI/.test(text)) {
		const { bundle, warnings } = parseGedcomPayload(text, req.fileName, referenceYear);
		return {
			id: req.id,
			ok: true,
			bundle,
			warnings,
			sourceLabel: req.fileName,
			extractedMedia: []
		};
	}

	throw new Error(
		`Unsupported file format "${req.fileName}". Drop a .json, .ged (GEDCOM), or .gdz (GEDZIP) file.`
	);
}

self.addEventListener('message', (event: MessageEvent<ParseWorkerRequest>) => {
	const req = event.data;
	try {
		const result = processBuffer(req);
		const transferables: Transferable[] = result.extractedMedia.map((m) => m.bytes.buffer);
		self.postMessage(result, transferables);
	} catch (err) {
		const failure: ParseWorkerResponse = {
			id: req.id,
			ok: false,
			error: err instanceof Error ? err.message : String(err)
		};
		self.postMessage(failure);
	}
});
