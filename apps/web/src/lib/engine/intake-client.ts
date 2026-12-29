import type { EventKind, IntakeKind, IntakeSubmission } from '@found/core/schema';

/**
 * A page the hosting site offers the signed-in reader, e.g. their own submissions or a
 * review queue. Only hosts that front the archive with their own sign-in (Cloudflare
 * Access, an SSO proxy) and answer `/api/intake/status` themselves send these.
 */
export interface HostLink {
	/** Same-origin path; anything else is dropped. */
	href: string;
	label: string;
	/** `submissions` also becomes the "track it" link on an intake receipt. */
	kind?: 'submissions' | 'review';
}

const MAX_HOST_LINKS = 4;
const MAX_LINK_LABEL = 40;
const MAX_SIGNED_IN_AS = 200;

export interface IntakeStatus {
	intakeEnabled: boolean;
	authRequired: boolean;
	authenticated: boolean;
	mode: 'worker' | 'static';
	/** Who the host's own sign-in says the reader is, for display only. */
	signedInAs?: string;
	links?: HostLink[];
	maxUploadBytes?: number;
	/** Ceiling on one whole submission: every attachment plus the form itself. */
	maxRequestBytes?: number;
	maxFiles?: number;
	acceptedTypes?: string[];
}

export interface DocumentSubmissionPayload {
	submitterName: string;
	submitterRelation?: string;
	title: string;
	notes: string;
	associatedPersonIds: string[];
	associatedMysteryId?: string;
	eventKind?: EventKind;
	approximateDate?: string;
	location?: string;
	files?: File[];
}

export interface DisputeSubmissionPayload {
	submitterName: string;
	submitterRelation?: string;
	targetPersonId: string;
	targetField?: string;
	currentValue?: string;
	proposedValue?: string;
	reason: string;
	evidenceCitation?: string;
}

export interface NodeSuggestionPayload {
	submitterName: string;
	submitterRelation?: string;
	proposedName: string;
	relationToPersonId: string;
	relationKind: 'parent' | 'spouse' | 'sibling' | 'child' | 'other';
	birthDate?: string;
	birthPlace?: string;
	deathDate?: string;
	deathPlace?: string;
	notes: string;
	evidenceCitation?: string;
}

export interface IntakeSubmissionResponse {
	ok: boolean;
	submissionId?: string;
	status?: 'quarantined' | 'exported-locally';
	submission?: IntakeSubmission;
	error?: string;
}

export interface ExportedSubmissionPackage {
	filename: string;
	json: string;
	payload: Record<string, unknown>;
}

const STATIC_FALLBACK_STATUS: IntakeStatus = {
	intakeEnabled: false,
	authRequired: false,
	authenticated: false,
	mode: 'static'
};

export async function fetchIntakeStatus(): Promise<IntakeStatus> {
	try {
		const res = await fetch('/api/intake/status', {
			method: 'GET',
			headers: { Accept: 'application/json' },
			credentials: 'same-origin'
		});
		if (!res.ok) return { ...STATIC_FALLBACK_STATUS };
		const contentType = res.headers.get('content-type') ?? '';
		if (!contentType.includes('application/json')) return { ...STATIC_FALLBACK_STATUS };
		const data = (await res.json()) as Partial<Record<keyof IntakeStatus, unknown>>;
		return {
			intakeEnabled: Boolean(data.intakeEnabled),
			authRequired: Boolean(data.authRequired),
			authenticated: Boolean(data.authenticated),
			mode: data.intakeEnabled ? 'worker' : 'static',
			signedInAs: parseSignedInAs(data.signedInAs),
			links: parseHostLinks(data.links),
			maxUploadBytes: typeof data.maxUploadBytes === 'number' ? data.maxUploadBytes : undefined,
			maxRequestBytes: typeof data.maxRequestBytes === 'number' ? data.maxRequestBytes : undefined,
			maxFiles: typeof data.maxFiles === 'number' ? data.maxFiles : undefined,
			acceptedTypes: Array.isArray(data.acceptedTypes) ? data.acceptedTypes : undefined
		};
	} catch {
		return { ...STATIC_FALLBACK_STATUS };
	}
}

function parseSignedInAs(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined;
	const trimmed = value.trim();
	return trimmed && trimmed.length <= MAX_SIGNED_IN_AS ? trimmed : undefined;
}

/**
 * Host links are advisory display data: malformed entries are dropped one by one, and only
 * same-origin paths survive, so a status response can never inject `javascript:` or an
 * off-site URL into the header.
 */
export function parseHostLinks(value: unknown): HostLink[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const links: HostLink[] = [];
	const seen = new Set<string>();
	for (const item of value) {
		if (links.length >= MAX_HOST_LINKS) break;
		if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
		const { href, label, kind } = item as Record<string, unknown>;
		if (typeof href !== 'string' || !/^\/(?![/\\])[^\s]*$/.test(href)) continue;
		if (seen.has(href)) continue;
		if (typeof label !== 'string') continue;
		const text = label.trim();
		if (!text || text.length > MAX_LINK_LABEL) continue;
		seen.add(href);
		links.push(kind === 'submissions' || kind === 'review' ? { href, label: text, kind } : { href, label: text });
	}
	return links.length ? links : undefined;
}

export async function unlockFamilyAccess(
	passcode: string
): Promise<{ ok: boolean; error?: string }> {
	try {
		const res = await fetch('/api/auth/unlock', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ passcode })
		});
		if (!res.ok) {
			const errBody = (await res.json().catch(() => null)) as {
				error?: string;
				message?: string;
			} | null;
			return {
				ok: false,
				error: errBody?.message ?? errBody?.error ?? `Unlock failed (${res.status})`
			};
		}
		return { ok: true };
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
	}
}

export async function logoutFamilyAccess(): Promise<{ ok: boolean }> {
	try {
		const res = await fetch('/api/auth/logout', {
			method: 'POST',
			credentials: 'same-origin'
		});
		return { ok: res.ok };
	} catch {
		return { ok: false };
	}
}

export async function submitDocument(
	input: FormData | DocumentSubmissionPayload
): Promise<IntakeSubmissionResponse> {
	let body: FormData;
	if (input instanceof FormData) {
		body = input;
	} else {
		body = new FormData();
		body.set('submitterName', input.submitterName);
		if (input.submitterRelation) body.set('submitterRelation', input.submitterRelation);
		body.set('title', input.title);
		body.set('notes', input.notes);
		body.set('associatedPersonIds', JSON.stringify(input.associatedPersonIds));
		if (input.associatedMysteryId) body.set('associatedMysteryId', input.associatedMysteryId);
		if (input.eventKind) body.set('eventKind', input.eventKind);
		if (input.approximateDate) body.set('approximateDate', input.approximateDate);
		if (input.location) body.set('location', input.location);
		for (const file of input.files ?? []) {
			body.append('files', file, file.name);
		}
	}

	try {
		const res = await fetch('/api/intake/upload', {
			method: 'POST',
			credentials: 'same-origin',
			body
		});
		const data = (await res.json().catch(() => null)) as {
			id?: string;
			submissionId?: string;
			submission?: IntakeSubmission;
			error?: string;
			message?: string;
		} | null;
		if (!res.ok) {
			return {
				ok: false,
				error: data?.message ?? data?.error ?? `Submission failed (${res.status})`
			};
		}
		return {
			ok: true,
			submissionId: data?.submissionId ?? data?.id,
			status: 'quarantined',
			submission: data?.submission
		};
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
	}
}

export async function submitDispute(
	payload: DisputeSubmissionPayload
): Promise<IntakeSubmissionResponse> {
	try {
		const res = await fetch('/api/intake/dispute', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify(payload)
		});
		const data = (await res.json().catch(() => null)) as {
			id?: string;
			submissionId?: string;
			submission?: IntakeSubmission;
			error?: string;
			message?: string;
		} | null;
		if (!res.ok) {
			return {
				ok: false,
				error: data?.message ?? data?.error ?? `Dispute submission failed (${res.status})`
			};
		}
		return {
			ok: true,
			submissionId: data?.submissionId ?? data?.id,
			status: 'quarantined',
			submission: data?.submission
		};
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
	}
}

export async function submitNodeSuggestion(
	payload: NodeSuggestionPayload
): Promise<IntakeSubmissionResponse> {
	try {
		const res = await fetch('/api/intake/suggest', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify(payload)
		});
		const data = (await res.json().catch(() => null)) as {
			id?: string;
			submissionId?: string;
			submission?: IntakeSubmission;
			error?: string;
			message?: string;
		} | null;
		if (!res.ok) {
			return {
				ok: false,
				error: data?.message ?? data?.error ?? `Suggestion failed (${res.status})`
			};
		}
		return {
			ok: true,
			submissionId: data?.submissionId ?? data?.id,
			status: 'quarantined',
			submission: data?.submission
		};
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
	}
}

/**
 * Offline/static-mode fallback: packages a submission into a self-contained JSON receipt
 * and triggers a clean local download so contributors can email/send it to the archive owner.
 */
export function exportSubmissionPackage(
	kind: IntakeKind,
	payload: DocumentSubmissionPayload | DisputeSubmissionPayload | NodeSuggestionPayload,
	options: { triggerDownload?: boolean } = {}
): ExportedSubmissionPackage {
	const now = new Date();
	const timestamp = now.toISOString();
	const slugTime = timestamp.replace(/[:.]/g, '-').slice(0, 19);
	const filename = `found-submission-${kind}-${slugTime}.json`;

	// Strip non-serializable File instances to clean metadata summaries
	const sanitizedPayload: Record<string, unknown> = { ...payload };
	if ('files' in payload && Array.isArray(payload.files)) {
		sanitizedPayload.attachedFileNames = payload.files.map((f) => ({
			name: f.name,
			mimeType: f.type || 'application/octet-stream',
			sizeBytes: f.size
		}));
		delete sanitizedPayload.files;
	}

	const envelope = {
		format: 'found-intake-receipt',
		version: 1,
		kind,
		exportedAt: timestamp,
		note: 'Send this JSON receipt (plus any referenced original scans/photos) to the archive maintainer for verification.',
		submission: sanitizedPayload
	};

	const json = JSON.stringify(envelope, null, 2);

	if (options.triggerDownload !== false && typeof document !== 'undefined') {
		const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = filename;
		document.body.appendChild(anchor);
		anchor.click();
		document.body.removeChild(anchor);
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	return { filename, json, payload: envelope };
}
