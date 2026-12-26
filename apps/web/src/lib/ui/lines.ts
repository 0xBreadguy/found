import type { PublicPerson, PublishedBundle } from '@found/core/schema';
import { cleanName } from './format';

/** Birth surname as a reader would say it: "Ada Jane (Finch) Harrow" → "Finch". */
function birthSurname(person: PublicPerson): string | null {
	if (person.isRedactedPlaceholder) return null;
	const recorded = person.maidenName?.trim() || person.surname?.trim();
	if (recorded) return recorded;
	const name = cleanName(person.displayName);
	if (/^\[?unknown\]?$|^unnamed$/i.test(name)) return null;
	const maiden = name.match(/\(([\p{L}'’ -]+?)(?:\s*\/[^)]*)?\)/u)?.[1]?.trim();
	if (maiden) return maiden;
	return name.replace(/\s*\([^)]*\)/g, '').trim().split(/\s+/).pop() || null;
}

/**
 * Archives without curated branches still have a natural one: which grandparent
 * someone descends through. Fills `branch` from that so every line filter works
 * on a freshly imported tree. An archive that already names its branches is
 * returned untouched, and the result is always a new object — the input bundle
 * (and anything persisted from it) is never mutated.
 */
export function withAncestralLines(bundle: PublishedBundle): PublishedBundle {
	if (bundle.people.some((p) => p.branch?.trim())) return bundle;

	const people = new Map(bundle.people.map((p) => [p.id, p]));
	const parents = new Map<string, string[]>();
	for (const r of bundle.relationships) {
		if (r.kind === 'spouse' || r.kind === 'partner') continue;
		const list = parents.get(r.toId);
		if (list) list.push(r.fromId);
		else parents.set(r.toId, [r.fromId]);
	}

	const grandparents = [
		...new Set((parents.get(bundle.probandId) ?? []).flatMap((id) => parents.get(id) ?? []))
	];
	if (grandparents.length < 2) return bundle;

	// A living (redacted) grandparent has no name to lend, but the surname they
	// were born with is their father's: follow the paternal line to the first
	// ancestor who is on the public record.
	const lineSurname = (rootId: string): string | null => {
		const seen = new Set<string>();
		let id: string | undefined = rootId;
		while (id && !seen.has(id)) {
			seen.add(id);
			const person = people.get(id);
			const surname = person ? birthSurname(person) : null;
			if (surname) return surname;
			const ups: string[] = parents.get(id) ?? [];
			id = ups.find((p) => people.get(p)?.sex === 'M') ?? (ups.length === 1 ? ups[0] : undefined);
		}
		return null;
	};

	const lineOf = new Map<string, string>();
	const used = new Set<string>();
	grandparents.forEach((rootId, i) => {
		let label = lineSurname(rootId) ?? `Line ${i + 1}`;
		if (used.has(label.toLowerCase())) label = `${label} (${i + 1})`;
		used.add(label.toLowerCase());
		// First line to reach a shared ancestor keeps them (pedigree collapse).
		const stack = [rootId];
		while (stack.length > 0) {
			const id = stack.pop()!;
			if (lineOf.has(id)) continue;
			lineOf.set(id, label);
			for (const parent of parents.get(id) ?? []) stack.push(parent);
		}
	});

	return {
		...bundle,
		people: bundle.people.map((p) =>
			!p.isRedactedPlaceholder && lineOf.has(p.id) ? { ...p, branch: lineOf.get(p.id) } : p
		),
		mysteries: bundle.mysteries.map((m) =>
			!m.branch && lineOf.has(m.personId) ? { ...m, branch: lineOf.get(m.personId) } : m
		)
	};
}
