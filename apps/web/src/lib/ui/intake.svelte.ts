import {
	exportSubmissionPackage,
	submitDispute,
	submitDocument,
	submitNodeSuggestion,
	type DisputeSubmissionPayload,
	type DocumentSubmissionPayload,
	type NodeSuggestionPayload
} from '$lib/engine';
import { archiveStore } from '$lib/stores/archive.svelte';

export type IntakeOutcome =
	| { ok: true; mode: 'sent' | 'exported'; reference: string }
	| { ok: false; error: string };

type Submission =
	| { kind: 'document'; payload: DocumentSubmissionPayload }
	| { kind: 'dispute'; payload: DisputeSubmissionPayload }
	| { kind: 'node_suggestion'; payload: NodeSuggestionPayload };

/** Who is contributing — remembered for the session so nobody retypes it. */
export const contributor = $state({ name: '', relation: '' });

/**
 * True when a contribution would be sent to the family's review queue. A tree
 * opened from this device is never the hosted family archive, so a note about
 * it must not land in that family's inbox: it becomes a local receipt instead.
 */
export function intakeIsLive(): boolean {
	return archiveStore.intakeStatus.intakeEnabled && archiveStore.sourceKind !== 'local-file';
}

/**
 * Sends a contribution to the quarantined review queue when the archive has a
 * live intake worker, and otherwise packages it as a local JSON receipt that
 * never leaves the device.
 */
export async function deliver(submission: Submission): Promise<IntakeOutcome> {
	if (!intakeIsLive()) return saveLocally(submission);
	const response =
		submission.kind === 'document'
			? await submitDocument(submission.payload)
			: submission.kind === 'dispute'
				? await submitDispute(submission.payload)
				: await submitNodeSuggestion(submission.payload);
	if (response.ok) {
		return { ok: true, mode: 'sent', reference: response.submissionId ?? 'received' };
	}
	return { ok: false, error: response.error ?? 'The submission could not be sent.' };
}

export function saveLocally(submission: Submission): IntakeOutcome {
	try {
		const pkg = exportSubmissionPackage(submission.kind, submission.payload);
		return { ok: true, mode: 'exported', reference: pkg.filename };
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : 'Could not create the receipt file.' };
	}
}
