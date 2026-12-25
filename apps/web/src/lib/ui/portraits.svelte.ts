import { SvelteSet } from 'svelte/reactivity';
import type { PublicMediaItem, PublishedBundle } from '@found/core/schema';
import { isPdf } from './format';

const portraitCache = new WeakMap<object, Map<string, PublicMediaItem[]>>();

/** Sources that failed to decode: treated exactly as if no portrait existed. */
const broken = new SvelteSet<string>();

function portraitsByPerson(bundle: PublishedBundle): Map<string, PublicMediaItem[]> {
	let byPerson = portraitCache.get(bundle);
	if (!byPerson) {
		byPerson = new Map();
		for (const item of bundle.media) {
			if (item.category !== 'portrait' || isPdf(item) || !item.src) continue;
			for (const personId of item.mentions) {
				const list = byPerson.get(personId);
				if (list) list.push(item);
				else byPerson.set(personId, [item]);
			}
		}
		portraitCache.set(bundle, byPerson);
	}
	return byPerson;
}

/**
 * The first portrait in `bundle.media` that mentions this person, or `undefined`
 * when there is none — which is the normal case for an imported `.ged`, and the
 * caller then keeps its plain typographic layout.
 */
export function getPrimaryPortrait(
	personId: string,
	bundle: PublishedBundle | null | undefined
): PublicMediaItem | undefined {
	if (!bundle || bundle.media.length === 0) return undefined;
	return portraitsByPerson(bundle)
		.get(personId)
		?.find((item) => !broken.has(item.src));
}

/** Call from an `<img onerror>`: the portrait quietly gives way to the next one, or to none. */
export function markPortraitBroken(item: PublicMediaItem): void {
	broken.add(item.src);
}
