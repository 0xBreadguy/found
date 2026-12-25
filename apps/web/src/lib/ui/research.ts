import type { PublicPerson } from '@found/core/schema';
import type { NodeConfidenceStrength, RankedSignificantNode } from '$lib/engine';
import { archiveStore } from '$lib/stores/archive.svelte';
import { confidenceFor, peopleById, type Tier } from './format';

/** Significance record for a person (absent for redacted placeholders). */
export function sigFor(personId: string): RankedSignificantNode | undefined {
	return archiveStore.significanceHierarchy?.byPersonId.get(personId);
}

export function tierFor(personId: string): Tier | null {
	return sigFor(personId)?.tier ?? null;
}

/**
 * Node confidence strength. Reuses the copy the significance hierarchy already
 * computed with `computeNodeConfidence`, and computes (then memoises) the rest.
 */
export function confFor(person: PublicPerson): NodeConfidenceStrength {
	const known = sigFor(person.id)?.confidence;
	if (known) return known;
	return confidenceFor(person, archiveStore.bundle!);
}

export function personById(personId: string | null | undefined): PublicPerson | undefined {
	const bundle = archiveStore.bundle;
	if (!bundle || !personId) return undefined;
	return peopleById(bundle).get(personId);
}
