/// <reference lib="webworker" />

import { unzipSync } from 'fflate';
import {
	assertSupportedSchemaVersion,
	parseGedcomToArchive,
	projectToPublicBundle,
	scanTextForPii,
	validatePublishedBundle,
	type MediaCategory,
	type PrivateArchive,
	type PublicMediaItem,
	type PublicPerson,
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
	/** Always taken from the extension allow-list below, never from the archive's own claim. */
	mimeType: string;
	bytes: Uint8Array;
	/** `bundle.media` ids this file is the content of. */
	mediaIds: string[];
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

/**
 * Types a local file may be shown as. Each becomes a same-origin `blob:` URL that
 * the lightbox can open in a new tab, so nothing that can carry script (SVG, HTML)
 * belongs here.
 */
const MIME_BY_EXT: Record<string, string> = {
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.avif': 'image/avif',
	'.pdf': 'application/pdf'
};

// A dropped archive is untrusted input: refuse a zip bomb before inflating any of it.
const MAX_ZIP_ENTRIES = 500;
const MAX_ENTRY_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;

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

const mib = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/** "Photos\\Ada.JPG", "./photos/ada.jpg" and "/photos/ada.jpg" are the same file. */
function normalizePath(path: string): string {
	return path
		.replace(/\\/g, '/')
		.replace(/^(?:\.\/|\/)+/, '')
		.toLowerCase();
}

function rebrand(
	bundle: PublishedBundle,
	patch: Partial<Omit<PublishedBundle, 'kind'>>
): PublishedBundle {
	return { ...bundle, ...patch } as PublishedBundle;
}

// --- Strict local privacy for family bundles ---

/**
 * A family-passcode bundle names living relatives who consented to a family
 * view. Local mode promises that nobody who may be alive is shown, so those
 * people become the same opaque placeholders a public bundle carries, and every
 * record that refers to them — or names them in its text — is withheld.
 */
function redactLivingForLocalView(bundle: PublishedBundle): { bundle: PublishedBundle; redacted: number } {
	const named = bundle.people.filter((p) => p.isLiving && !p.isRedactedPlaceholder);
	if (named.length === 0) {
		return { bundle: rebrand(bundle, { projectionMode: 'public-strict' }), redacted: 0 };
	}

	const living = new Set(bundle.people.filter((p) => p.isLiving).map((p) => p.id));
	const names: string[] = [];
	for (const p of named) {
		names.push(p.displayName, ...(p.nameVariants ?? []));
		if (p.givenName && p.surname) names.push(`${p.givenName} ${p.surname}`);
		if (p.givenName && p.maidenName) names.push(`${p.givenName} ${p.maidenName}`);
	}
	// A four-letter floor avoids withholding half the archive over a relative
	// recorded only as "Al".
	const scanNames = names.filter((n) => n.trim().length >= 4);
	const namesLiving = (value: unknown): boolean => {
		if (scanNames.length === 0 || value === undefined) return false;
		const text = typeof value === 'string' ? value : JSON.stringify(value);
		// Only the name rule matters here: every string already passed the
		// validator's own scan for addresses, phone numbers and the like.
		return scanTextForPii(text, scanNames).findings.some((f) => f.kind === 'living_name');
	};
	const touchesLiving = (ids: string[] | undefined) => ids?.some((id) => living.has(id)) ?? false;

	const sources = bundle.sources.filter((s) => !touchesLiving(s.personIds) && !namesLiving(s));
	const sourceIds = new Set(sources.map((s) => s.id));
	const refs = (ids: string[] | undefined) => ids?.filter((id) => sourceIds.has(id));

	const people: PublicPerson[] = bundle.people.map((p) => {
		if (p.isLiving) {
			return {
				id: p.id,
				generation: p.generation,
				ahnentafel: p.ahnentafel,
				displayName: 'Living Relative',
				isLiving: true,
				isRedactedPlaceholder: true,
				epistemic: 'candidate',
				confidence: 'unverified',
				researchStatus: 'living'
			};
		}
		const next: PublicPerson = { ...p, sourceIds: refs(p.sourceIds) };
		for (const key of ['summary', 'warmWith', 'notableHighlight', 'occupation'] as const) {
			if (namesLiving(next[key])) delete next[key];
		}
		if (next.significance && namesLiving(next.significance)) delete next.significance;
		next.tags = next.tags?.filter((t) => !namesLiving(t));
		next.contradictions = next.contradictions
			?.filter((c) => !namesLiving(c))
			.map((c) => ({ ...c, sourceIds: refs(c.sourceIds) }));
		return next;
	});

	const relationships = bundle.relationships.map((r) =>
		living.has(r.fromId) || living.has(r.toId)
			? { id: r.id, fromId: r.fromId, toId: r.toId, kind: r.kind, epistemic: r.epistemic }
			: { ...r, sourceIds: refs(r.sourceIds) }
	);
	const events = bundle.events
		.filter((e) => !touchesLiving(e.personIds) && !namesLiving([e.description, e.placeLabel]))
		.map((e) => ({ ...e, sourceIds: refs(e.sourceIds) }));
	const media = bundle.media
		.filter((m) => !touchesLiving(m.mentions) && !namesLiving([m.caption, m.src]))
		.map((m) => (m.sourceId && !sourceIds.has(m.sourceId) ? { ...m, sourceId: undefined } : m));
	const stories = bundle.stories.filter((s) => !touchesLiving(s.personIds) && !namesLiving(s));
	const mysteries = bundle.mysteries.filter((m) => !living.has(m.personId) && !namesLiving(m));
	const corridors = bundle.corridors.flatMap((c) => {
		if (!touchesLiving(c.personIds)) return [c];
		const personIds = c.personIds.filter((id) => !living.has(id));
		return personIds.length > 0 ? [{ ...c, personIds, count: personIds.length }] : [];
	});

	const redacted = rebrand(bundle, {
		projectionMode: 'public-strict',
		people,
		relationships,
		events,
		sources,
		media,
		stories,
		mysteries,
		corridors,
		stats: {
			...bundle.stats,
			livingRedactedCount: living.size,
			eventCount: events.length,
			sourceCount: sources.length,
			mediaCount: media.length,
			storyCount: stories.length,
			mysteryCount: mysteries.length
		}
	});
	// Round-trip through JSON so stripped `undefined` keys cannot trip the
	// validator, then let it prove no living person is left unredacted.
	return {
		bundle: validatePublishedBundle(JSON.parse(JSON.stringify(redacted))),
		redacted: named.length
	};
}

// --- JSON & GEDCOM payloads ---

interface ParsedPayload {
	bundle: PublishedBundle;
	warnings: string[];
	/** Media ids keyed by the normalized archive path they expect. */
	wanted: Map<string, string[]>;
}

function wantedFromBundle(bundle: PublishedBundle): Map<string, string[]> {
	const wanted = new Map<string, string[]>();
	for (const item of bundle.media) {
		if (/^[a-z][a-z0-9+.-]*:/i.test(item.src)) continue;
		const key = normalizePath(item.src);
		const ids = wanted.get(key);
		if (ids) ids.push(item.id);
		else wanted.set(key, [item.id]);
	}
	return wanted;
}

function parseJsonPayload(text: string, fileName: string, referenceYear: number): ParsedPayload {
	const parsed = JSON.parse(text) as Record<string, unknown>;
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error(`File "${fileName}" does not contain a valid JSON object.`);
	}

	assertSupportedSchemaVersion(parsed.schemaVersion);

	if (parsed.kind === 'published-bundle') {
		const validated = validatePublishedBundle(parsed);
		if (validated.projectionMode !== 'family-passcode') {
			return { bundle: validated, warnings: [], wanted: wantedFromBundle(validated) };
		}
		const { bundle, redacted } = redactLivingForLocalView(validated);
		return {
			bundle,
			warnings:
				redacted > 0
					? [
							`This family bundle named ${redacted} living ${redacted === 1 ? 'relative' : 'relatives'}. Local mode shows them as “Living Relative” and withholds records about them.`
						]
					: [],
			wanted: wantedFromBundle(bundle)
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
			],
			wanted: wantedFromBundle(bundle)
		};
	}

	throw new Error(
		`Unsupported JSON kind "${String(parsed.kind)}". Expected "published-bundle" or "private-archive".`
	);
}

interface GedcomObject {
	file: string;
	title?: string;
	primary: boolean;
	/** INDI pointers (without the @s) this object is attached to. */
	people: Set<string>;
}

/**
 * Collects the multimedia links of a GEDCOM file: `OBJE` records and inline
 * `OBJE` structures, each with the individuals they hang from. Only the
 * person → file association is read; the core parser owns everything else.
 */
function readGedcomObjects(text: string): GedcomObject[] {
	const records = new Map<string, GedcomObject>();
	const inline: GedcomObject[] = [];
	const links: Array<{ person: string; pointer: string; primary: boolean }> = [];

	let person: string | null = null;
	let record: GedcomObject | null = null;
	let attached: GedcomObject | null = null;
	let link: { person: string; pointer: string; primary: boolean } | null = null;

	for (const raw of text.split(/\r\n?|\n/)) {
		const match = /^\s*(\d+)\s+(?:(@[^@\s]+@)\s+)?(\S+)(?:\s(.*))?$/.exec(raw);
		if (!match) continue;
		const level = Number(match[1]);
		const xref = match[2];
		const tag = match[3]!.toUpperCase();
		const value = (match[4] ?? '').trim();

		if (level === 0) {
			person = tag === 'INDI' && xref ? xref.slice(1, -1) : null;
			record = null;
			attached = null;
			link = null;
			if (tag === 'OBJE' && xref) {
				record = { file: '', primary: false, people: new Set() };
				records.set(xref, record);
			}
			continue;
		}

		if (record) {
			if (tag === 'FILE' && level === 1 && !record.file) record.file = value;
			else if (tag === 'TITL' && !record.title) record.title = value;
			else if (tag === '_PRIM' && /^y/i.test(value)) record.primary = true;
			continue;
		}

		if (!person) continue;
		if (level === 1) {
			attached = null;
			link = null;
			if (tag !== 'OBJE') continue;
			if (/^@[^@\s]+@$/.test(value)) {
				link = { person, pointer: value, primary: false };
				links.push(link);
			} else {
				attached = { file: '', primary: false, people: new Set([person]) };
				inline.push(attached);
			}
		} else if (attached) {
			if (tag === 'FILE' && !attached.file) attached.file = value;
			else if (tag === 'TITL' && !attached.title) attached.title = value;
			else if (tag === '_PRIM' && /^y/i.test(value)) attached.primary = true;
		} else if (link && tag === '_PRIM' && /^y/i.test(value)) {
			link.primary = true;
		}
	}

	for (const { person: who, pointer, primary } of links) {
		const target = records.get(pointer);
		if (!target) continue;
		target.people.add(who);
		if (primary) target.primary = true;
	}
	return [...records.values(), ...inline].filter((o) => o.file && o.people.size > 0);
}

function guessCategory(label: string, mimeType: string): MediaCategory {
	if (/census/i.test(label)) return 'census';
	if (/grave|headstone|tomb|cemetery|burial/i.test(label)) return 'headstone';
	if (/obit/i.test(label)) return 'obituary';
	if (/military|draft|army|navy|regiment|enlist|pension/i.test(label)) return 'military';
	if (/birth|baptis|christen|marriage|death|certificate|register|licen[cs]e/i.test(label)) return 'vital-record';
	return mimeType === 'application/pdf' ? 'document' : 'portrait';
}

function parseGedcomPayload(text: string, fileName: string, referenceYear: number): ParsedPayload {
	const rawResult = parseGedcomToArchive(text, {
		title: fileName.replace(/\.(ged|gdz|zip)$/i, '') || 'Imported Family Tree'
	}) as PrivateArchive | { archive: PrivateArchive; warnings?: string[] };

	const archive = 'archive' in rawResult ? rawResult.archive : rawResult;
	const parserWarnings =
		'warnings' in rawResult && Array.isArray(rawResult.warnings) ? rawResult.warnings : [];

	let bundle = projectToPublicBundle(archive, {
		mode: 'public-strict',
		referenceYear,
		keepRedactedPlaceholders: true
	});

	const warnings = [
		...parserWarnings,
		'Imported GEDCOM locally in Web Worker and projected strictly in public-strict mode (zero network requests).'
	];
	// Should the projection itself ever publish GEDCOM media, it is the authority.
	if (bundle.media.length > 0) return { bundle, warnings, wanted: wantedFromBundle(bundle) };

	// GEDCOM pictures. Core's strict projection withholds them (no reviewed
	// caption, EXIF not stripped), which is right for publishing and wrong for
	// someone looking at their own file on their own device. Here a file is kept
	// only when every individual it hangs from is a published, deceased person,
	// and its caption is used only when it names nobody who was withheld.
	const wanted = new Map<string, string[]>();
	const shown = new Map(
		bundle.people.filter((p) => !p.isLiving && !p.isRedactedPlaceholder).map((p) => [p.id, p])
	);
	const shownIds = new Set(bundle.people.map((p) => p.id));
	const withheld = archive.people
		.filter((p) => !shown.has(p.id))
		.flatMap((p) => [p.displayName, ...(p.nameVariants ?? [])])
		.filter((n) => typeof n === 'string' && n.trim().length >= 4);
	const media: PublicMediaItem[] = [];

	for (const object of readGedcomObjects(text)) {
		const mimeType = MIME_BY_EXT[getExtension(object.file)];
		if (!mimeType) continue;
		// The core parser names people `p_<pointer>`.
		const mentions = [...object.people].map((pointer) => `p_${pointer}`);
		if (!mentions.every((id) => shown.has(id))) continue;
		if (mentions.some((id) => !shownIds.has(id))) continue;

		const basename = object.file.replace(/\\/g, '/').split('/').pop() ?? object.file;
		const label = object.title?.trim() || basename;
		const subject = shown.get(mentions[0]!)!.displayName;
		const category = object.primary ? 'portrait' : guessCategory(label, mimeType);
		const fallback = mimeType === 'application/pdf' ? `Document — ${subject}` : `Photograph — ${subject}`;
		const item: PublicMediaItem = {
			id: `m_local_${media.length + 1}`,
			category,
			src: object.file,
			mimeType,
			caption: scanTextForPii(label, withheld).clean ? label : fallback,
			mentions
		};
		if (object.primary) media.unshift(item);
		else media.push(item);

		const key = normalizePath(object.file);
		const ids = wanted.get(key);
		if (ids) ids.push(item.id);
		else wanted.set(key, [item.id]);
	}

	if (media.length > 0) {
		bundle = rebrand(bundle, {
			media,
			stats: { ...bundle.stats, mediaCount: media.length }
		});
	}

	return { bundle, warnings, wanted };
}

// --- ZIP containers (.gdz / .zip) ---

interface ZipEntry {
	name: string;
	size: number;
}

/**
 * Reads only the central directory. Nothing is inflated, so an archive that
 * declares more than this tab should hold is refused before it costs memory.
 * (fflate inflates each entry into a buffer of its declared size, so a lying
 * header cannot exceed what is checked here.)
 */
function listZipEntries(bytes: Uint8Array, fileName: string): ZipEntry[] {
	const entries: ZipEntry[] = [];
	let total = 0;
	unzipSync(bytes, {
		filter(file) {
			if (file.name.endsWith('/') || file.name.startsWith('__MACOSX/')) return false;
			if (entries.length >= MAX_ZIP_ENTRIES) {
				throw new Error(
					`Archive "${fileName}" holds more than ${MAX_ZIP_ENTRIES} files. Local mode opens archives up to that size.`
				);
			}
			if (file.originalSize > MAX_ENTRY_BYTES) {
				throw new Error(
					`"${file.name}" in "${fileName}" unpacks to more than ${mib(MAX_ENTRY_BYTES)}, the limit for one file.`
				);
			}
			total += file.originalSize;
			if (total > MAX_TOTAL_BYTES) {
				throw new Error(
					`Archive "${fileName}" unpacks to more than ${mib(MAX_TOTAL_BYTES)}, the limit for local mode.`
				);
			}
			entries.push({ name: file.name, size: file.originalSize });
			return false;
		}
	});
	return entries.sort((a, b) => a.name.localeCompare(b.name));
}

function inflateEntries(bytes: Uint8Array, names: Set<string>): Record<string, Uint8Array> {
	if (names.size === 0) return {};
	return unzipSync(bytes, { filter: (file) => names.has(file.name) });
}

function processZip(req: ParseWorkerRequest, bytes: Uint8Array, referenceYear: number): ParseWorkerSuccess {
	const entries = listZipEntries(bytes, req.fileName);
	const dataEntry =
		entries.find((e) => getExtension(e.name) === '.ged') ??
		entries.find((e) => getExtension(e.name) === '.json');
	if (!dataEntry) {
		throw new Error(`Archive "${req.fileName}" does not contain a .ged or Found .json file.`);
	}

	const dataBytes = inflateEntries(bytes, new Set([dataEntry.name]))[dataEntry.name];
	if (!dataBytes) throw new Error(`Could not read "${dataEntry.name}" from "${req.fileName}".`);
	const text = decodeTextBytes(dataBytes);
	const { bundle, warnings, wanted } =
		getExtension(dataEntry.name) === '.ged'
			? parseGedcomPayload(text, req.fileName, referenceYear)
			: parseJsonPayload(text, dataEntry.name, referenceYear);

	// Only pictures the tree actually refers to are inflated; the rest of the
	// archive is never unpacked. An exact path wins over a bare file name.
	const byPath = new Map<string, ZipEntry>();
	const byBasename = new Map<string, ZipEntry>();
	for (const entry of entries) {
		if (!MIME_BY_EXT[getExtension(entry.name)]) continue;
		const path = normalizePath(entry.name);
		byPath.set(path, entry);
		const basename = path.split('/').pop() ?? path;
		if (!byBasename.has(basename)) byBasename.set(basename, entry);
	}
	const matched = new Map<string, string[]>();
	for (const [path, ids] of wanted) {
		const entry = byPath.get(path) ?? byBasename.get(path.split('/').pop() ?? path);
		if (!entry) continue;
		const list = matched.get(entry.name);
		if (list) list.push(...ids);
		else matched.set(entry.name, [...ids]);
	}

	const inflated = inflateEntries(bytes, new Set(matched.keys()));
	const extractedMedia: ExtractedMediaBlob[] = [];
	for (const [name, mediaIds] of matched) {
		const entryBytes = inflated[name];
		if (!entryBytes) continue;
		// A standalone buffer, so each picture can be transferred on its own.
		const copy = new Uint8Array(entryBytes.byteLength);
		copy.set(entryBytes);
		extractedMedia.push({
			path: name.replace(/\\/g, '/'),
			mimeType: MIME_BY_EXT[getExtension(name)]!,
			bytes: copy,
			mediaIds
		});
	}

	return {
		id: req.id,
		ok: true,
		bundle,
		warnings,
		sourceLabel: `${req.fileName} (${dataEntry.name})`,
		extractedMedia
	};
}

function processBuffer(req: ParseWorkerRequest): ParseWorkerSuccess {
	const referenceYear = req.referenceYear ?? new Date().getFullYear();
	const bytes = new Uint8Array(req.buffer);
	const ext = getExtension(req.fileName);

	if (ext === '.gdz' || ext === '.zip') return processZip(req, bytes, referenceYear);

	const done = ({ bundle, warnings }: ParsedPayload): ParseWorkerSuccess => ({
		id: req.id,
		ok: true,
		bundle,
		warnings,
		sourceLabel: req.fileName,
		extractedMedia: []
	});

	if (ext === '.ged') return done(parseGedcomPayload(decodeTextBytes(bytes), req.fileName, referenceYear));
	if (ext === '.json') return done(parseJsonPayload(decodeTextBytes(bytes), req.fileName, referenceYear));

	// Sniff content if extension is non-standard
	const text = decodeTextBytes(bytes).trimStart();
	if (text.startsWith('{')) return done(parseJsonPayload(text, req.fileName, referenceYear));
	if (text.startsWith('0 HEAD') || /\n0 @[^@]+@ INDI/.test(text)) {
		return done(parseGedcomPayload(text, req.fileName, referenceYear));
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
