import { describe, expect, test } from 'bun:test';
import {
	applyContentOverlay,
	createDemoArchive,
	createDemoBundle,
	createReviewedText,
	projectContentOverlay,
	type PrivateContentOverlay
} from '@found/core';
import { fetchValidatedOverlay, resolveOverlayUrl } from '../src/lib/i18n/overlay';
import {
	computeOverviewMetrics,
	computeRankedCorridors,
	computeSignificanceHierarchy,
	searchArchive
} from '../src/lib/engine';

describe('archive content overlay URL resolution & validated fetching', () => {
	test('resolves same-origin sibling overlay URLs and skips default locale or unsafe paths', () => {
		expect(resolveOverlayUrl('/family/published-bundle.json', 'de')).toBe('/family/overlay-de.json');
		expect(resolveOverlayUrl('/local-preview/published-bundle.json', 'de')).toBe(
			'/local-preview/overlay-de.json'
		);
		expect(resolveOverlayUrl('/demo/published-bundle.json?v=1', 'pt-br')).toBe(
			'/demo/overlay-pt-br.json'
		);
		expect(resolveOverlayUrl('./custom/bundle.json', 'de')).toBe('./custom/overlay-de.json');

		// Default English locale, local/in-memory bundles, traversal, and external URLs yield null.
		expect(resolveOverlayUrl('/family/published-bundle.json', 'en')).toBeNull();
		expect(resolveOverlayUrl(null, 'de')).toBeNull();
		expect(resolveOverlayUrl('https://evil.example/bundle.json', 'de')).toBeNull();
		expect(resolveOverlayUrl('//evil.example/bundle.json', 'de')).toBeNull();
		expect(resolveOverlayUrl('/../secret/bundle.json', 'de')).toBeNull();
		expect(resolveOverlayUrl('/family/published-bundle.json', '../secret')).toBeNull();
	});

	test('fails closed silently on 404, HTML gate/SPA fallback, invalid schema/PII, or stale/incompatible references', async () => {
		const archive = createDemoArchive();
		const bundle = createDemoBundle();
		const livingPerson = bundle.people.find((p) => p.isLiving || p.isRedactedPlaceholder)!;
		const validOverlay = projectContentOverlay(
			archive,
			{
				kind: 'private-content-overlay',
				schemaVersion: 1,
				archiveId: archive.archiveId,
				locale: 'de',
				generatedAt: '2026-01-01T00:00:00Z',
				title: 'Das Harrow-Familienarchiv'
			},
			{ mode: 'public-strict', referenceYear: 2026 }
		);

		const fakeFetch =
			(response: Response): typeof fetch =>
			(async () => response) as unknown as typeof fetch;

		// Valid JSON overlay passes.
		const loaded = await fetchValidatedOverlay(
			'/family/overlay-de.json',
			bundle,
			'de',
			fakeFetch(
				new Response(JSON.stringify(validOverlay), {
					status: 200,
					headers: { 'content-type': 'application/json; charset=utf-8' }
				})
			)
		);
		expect(loaded?.title).toBe('Das Harrow-Familienarchiv');

		// 404 and 200 HTML (passcode gate or SPA index.html fallback) return null cleanly.
		for (const res of [
			new Response('Not Found', { status: 404 }),
			new Response('<!doctype html><html><body>Gate</body></html>', {
				status: 200,
				headers: { 'content-type': 'text/html; charset=utf-8' }
			})
		]) {
			expect(
				await fetchValidatedOverlay('/family/overlay-de.json', bundle, 'de', fakeFetch(res))
			).toBeNull();
		}

		// Locale/archive/mode mismatches, PII, unknown keys, living targets, and dangling IDs all fail closed.
		for (const bad of [
			{ ...validOverlay, locale: 'fr' },
			{ ...validOverlay, archiveId: 'other-family' },
			{ ...validOverlay, projectionMode: 'family-passcode' },
			{ ...validOverlay, title: 'Mail leak@example.com' },
			{ ...validOverlay, unknownKey: true },
			{ ...validOverlay, people: { [livingPerson.id]: { occupation: 'Secret' } } },
			{ ...validOverlay, stories: { st_removed: { title: 'Stale story' } } },
			{ ...validOverlay, events: { ev_removed: { placeLabel: 'Stale event' } } }
		]) {
			expect(
				await fetchValidatedOverlay(
					'/family/overlay-de.json',
					bundle,
					'de',
					fakeFetch(
						new Response(JSON.stringify(bad), {
							status: 200,
							headers: { 'content-type': 'application/json' }
						})
					)
				)
			).toBeNull();
		}
	});

	test('preserves canonical significance tier and transatlantic classification when prose and countries are translated', () => {
		const archive = createDemoArchive();
		const target = archive.people.find((p) => p.livingStatus === 'deceased' && !p.significance)!;
		target.occupation = 'State Senator';
		target.publicSummary = createReviewedText(
			'A state senator and mayor of the harbor district.',
			'Editor',
			'2026-01-01T00:00:00Z'
		);
		const bundle = createDemoBundle();
		// Patch a copy of the canonical bundle with our synthetic senator figure to test regex-based Tier 1 stability.
		const canonical = structuredClone(bundle);
		const canonicalTarget = canonical.people.find((p) => p.id === target.id)!;
		delete canonicalTarget.significance;
		canonicalTarget.occupation = 'State Senator';
		canonicalTarget.summary = 'A state senator and mayor of the harbor district.';
		const anchorTarget = canonical.people.find(
			(p) =>
				p.id !== target.id &&
				!p.isLiving &&
				!p.isRedactedPlaceholder &&
				!p.significance &&
				!p.notableHighlight &&
				computeSignificanceHierarchy(canonical).byPersonId.get(p.id)?.tier === 3
		)!;
		const transatlantic = computeRankedCorridors(canonical).find((c) => c.isTransatlantic)!;

		const privateOverlay: PrivateContentOverlay = {
			kind: 'private-content-overlay',
			schemaVersion: 1,
			archiveId: archive.archiveId,
			locale: 'de',
			generatedAt: '2026-01-02T00:00:00Z',
			title: 'Das fiktive Harrow-Archiv',
			people: {
				[target.id]: {
					occupation: 'Landessenator',
					summary: createReviewedText(
						'Ein Landessenator und Bürgermeister des Hafenviertels.',
						'Editor',
						'2026-01-02T00:00:00Z'
					)
				},
				[anchorTarget.id]: {
					// Highlight present ONLY in the overlay must not promote canonical tier 3 to tier 2.
					notableHighlight: createReviewedText(
						'Wichtiger Vorfahre der Linie.',
						'Editor',
						'2026-01-02T00:00:00Z'
					)
				}
			},
			places: {
				[transatlantic.fromPlaceId]: {
					canonicalName: 'Übersetzter Abfahrtsort, Deutschland',
					country: 'Deutschland'
				},
				[transatlantic.toPlaceId]: {
					canonicalName: 'Übersetzter Zielort, Vereinigte Staaten',
					country: 'Vereinigte Staaten'
				}
			}
		};

		const overlay = projectContentOverlay(archive, privateOverlay, {
			mode: 'public-strict',
			referenceYear: 2026
		});
		const localized = applyContentOverlay(canonical, overlay);

		expect(computeOverviewMetrics(localized).title).toBe('Das fiktive Harrow-Archiv');
		expect(searchArchive(localized, 'Hafenviertels').people.some((p) => p.id === target.id)).toBe(
			true
		);

		// Tier & score remain identical to canonical English classification while displaying German prose.
		const canonicalSig = computeSignificanceHierarchy(canonical);
		const localizedSig = computeSignificanceHierarchy(localized, canonical);
		const canonicalNode = canonicalSig.byPersonId.get(target.id)!;
		const localizedNode = localizedSig.byPersonId.get(target.id)!;
		expect(canonicalNode.tier).toBe(1);
		expect(localizedNode.tier).toBe(canonicalNode.tier);
		expect(localizedNode.score).toBe(canonicalNode.score);
		expect(localizedNode.person.occupation).toBe('Landessenator');

		const canonicalAnchor = canonicalSig.byPersonId.get(anchorTarget.id)!;
		const localizedAnchor = localizedSig.byPersonId.get(anchorTarget.id)!;
		expect(canonicalAnchor.tier).toBe(3);
		expect(localizedAnchor.tier).toBe(3);
		expect(localizedAnchor.score).toBe(canonicalAnchor.score);

		// Transatlantic classification uses canonical country names while displaying localized labels.
		const localizedCorridor = computeRankedCorridors(localized, {
			canonicalBundle: canonical
		}).find((c) => c.id === transatlantic.id)!;
		expect(localizedCorridor.fromLabel).toBe('Übersetzter Abfahrtsort, Deutschland');
		expect(localizedCorridor.toLabel).toBe('Übersetzter Zielort, Vereinigte Staaten');
		expect(localizedCorridor.isTransatlantic).toBe(true);
	});
});
