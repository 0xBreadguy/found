<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import maplibregl from 'maplibre-gl';
	import type { EpistemicGrade, PublicPerson } from '@found/core/schema';
	import AtlasMapCanvas from '../AtlasMapCanvas.svelte';
	import Icon from '../Icon.svelte';
	import LineageSelect from '../LineageSelect.svelte';
	import TierMark from '../TierMark.svelte';
	import PersonLine from '../PersonLine.svelte';
	import type { AtlasMapHandle, RankedCorridor } from '$lib/engine';
	import {
		MIN_COARSE_NODE_RADIUS,
		MIN_PRECISE_NODE_RADIUS,
		SELECTION_COLLAR_GAP,
		bubbleZoomScale,
		buildPersonYearSpans,
		countHiddenUndatedPeople,
		matchesLineageSide,
		matchesPersonYearRange
	} from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import {
		GRADE_ORDER,
		GRADE_SHORT,
		cleanName,
		fmtCoord,
		fmtInt,
		precisionLabel,
		prefersReducedMotion,
		rankJourneys,
		shortName,
		shortPlace,
		yearOf
	} from '$lib/ui/format';
	import { personById } from '$lib/ui/research';
	import { fadeIn, fadeOut, popIn, popOut, sheetIn, sheetOut } from '$lib/ui/motion';

	const bundle = $derived(archiveStore.bundle!);
	const sig = $derived(archiveStore.significanceHierarchy);
	const place = $derived(archiveStore.selectedPlace);

	let handle: AtlasMapHandle | null = $state(null);
	let panelOpen = $state(!ui.isMobile);
	let panelTab = $state<'corridors' | 'notable'>('corridors');
	let activeCorridorId = $state<string | null>(null);
	let pmtilesStatus = $state<string | null>(null);
	let hoveredPlaceId = $state<string | null>(null);
	let hoverPos = $state<{ x: number; y: number } | null>(null);
	let cityLabelsHost: HTMLDivElement | null = $state(null);

	const placesById = $derived(new Map(bundle.places.map((p) => [p.id, p])));
	const mappedPlaces = $derived(bundle.places.filter((p) => typeof p.lat === 'number').length);
	const personSpans = $derived(buildPersonYearSpans(bundle));
	const matchingPeopleIds = $derived.by(() => {
		const yearRange = archiveStore.yearRange;
		const branchFilter = archiveStore.branchFilter?.trim().toLowerCase() || null;
		const sideFilter = archiveStore.sideFilter;
		const sides = archiveStore.lineageSides;
		const epistemicFilter = archiveStore.epistemicFilter;
		const ids = new Set<string>();
		for (const person of bundle.people) {
			if (branchFilter && (person.branch ?? '').trim().toLowerCase() !== branchFilter) continue;
			if (sideFilter && !matchesLineageSide(person.id, sideFilter, sides)) continue;
			if (epistemicFilter && person.epistemic !== epistemicFilter) continue;
			if (yearRange && !matchesPersonYearRange(personSpans.get(person.id), yearRange)) continue;
			ids.add(person.id);
		}
		return ids;
	});
	const hiddenUndatedCount = $derived(
		archiveStore.yearRange
			? countHiddenUndatedPeople(bundle, {
					branch: archiveStore.branchFilter,
					epistemic: archiveStore.epistemicFilter,
					mappedOnly: true,
					personSpans
				})
			: 0
	);
	const placePersonCounts = $derived.by(() => {
		const yearRange = archiveStore.yearRange;
		const counts = new Map<string, Set<string>>();
		const add = (placeId: string | undefined, personId: string) => {
			if (!placeId || !matchingPeopleIds.has(personId)) return;
			let set = counts.get(placeId);
			if (!set) {
				set = new Set();
				counts.set(placeId, set);
			}
			set.add(personId);
		};
		for (const person of bundle.people) {
			if (!matchingPeopleIds.has(person.id)) continue;
			if (!yearRange) {
				add(person.birthPlaceId, person.id);
				add(person.deathPlaceId, person.id);
				add(person.burialPlaceId, person.id);
			} else {
				const [minY, maxY] = yearRange;
				const bY = person.birth?.sortYear ?? person.birth?.earliestYear;
				const dY = person.death?.sortYear ?? person.death?.latestYear;
				if (bY !== undefined && bY <= maxY && (dY ?? bY + 80) >= minY) add(person.birthPlaceId, person.id);
				if (dY !== undefined && dY >= minY && dY <= maxY) {
					add(person.deathPlaceId, person.id);
					add(person.burialPlaceId, person.id);
				}
			}
		}
		for (const event of bundle.events) {
			if (!event.placeId) continue;
			if (yearRange) {
				const evYear = event.date?.sortYear ?? event.date?.earliestYear ?? event.date?.latestYear;
				if (evYear === undefined || evYear < yearRange[0] || evYear > yearRange[1]) continue;
			}
			for (const personId of event.personIds) add(event.placeId, personId);
		}
		const totals = new Map<string, number>();
		for (const [id, set] of counts) totals.set(id, set.size);
		return totals;
	});
	const hoveredPlace = $derived(hoveredPlaceId ? (placesById.get(hoveredPlaceId) ?? null) : null);
	const hoveredCount = $derived(hoveredPlace ? (placePersonCounts.get(hoveredPlace.id) ?? 0) : 0);

	// --- Corridors ---

	const journeys = $derived(rankJourneys(archiveStore.corridors));
	const journeyList = $derived(journeys.slice(0, 16));
	const activeCorridor = $derived(
		activeCorridorId ? (archiveStore.corridors.find((c) => c.id === activeCorridorId) ?? null) : null
	);

	function sidePadding() {
		return ui.isMobile
			? { top: 90, bottom: 190, left: 40, right: 40 }
			: { top: 110, bottom: 170, left: panelOpen ? 380 : 80, right: 400 };
	}

	async function flyCorridor(corridor: RankedCorridor) {
		activeCorridorId = corridor.id;
		archiveStore.selectPlace(null);
		if (ui.isMobile) panelOpen = false;
		await tick();
		const bounds = new maplibregl.LngLatBounds();
		bounds.extend(corridor.fromCoords);
		bounds.extend(corridor.toCoords);
		handle?.map.fitBounds(bounds, { padding: sidePadding(), maxZoom: 6.2, duration: 1100, essential: true });
	}

	$effect(() => {
		const request = ui.corridorFocus;
		if (!request || !handle) return;
		untrack(() => {
			const corridor = archiveStore.corridors.find((c) => c.id === request.corridorId);
			if (corridor) void flyCorridor(corridor);
		});
	});

	function selectPlace(placeId: string | null) {
		activeCorridorId = null;
		archiveStore.selectPlace(placeId);
		if (placeId && ui.isMobile) panelOpen = false;
	}

	// --- Place detail ---

	const placePeople = $derived.by(() => {
		if (!place) return [];
		const yearRange = archiveStore.yearRange;
		const roles = new Map<string, Set<string>>();
		const add = (personId: string, role: string) => {
			if (!matchingPeopleIds.has(personId)) return;
			const set = roles.get(personId);
			if (set) set.add(role);
			else roles.set(personId, new Set([role]));
		};
		for (const person of bundle.people) {
			if (!matchingPeopleIds.has(person.id)) continue;
			if (!yearRange) {
				if (person.birthPlaceId === place.id) add(person.id, 'born');
				if (person.deathPlaceId === place.id) add(person.id, 'died');
				if (person.burialPlaceId === place.id) add(person.id, 'buried');
			} else {
				const [minY, maxY] = yearRange;
				const bY = person.birth?.sortYear ?? person.birth?.earliestYear;
				const dY = person.death?.sortYear ?? person.death?.latestYear;
				if (person.birthPlaceId === place.id && bY !== undefined && bY <= maxY && (dY ?? bY + 80) >= minY) {
					add(person.id, 'born');
				}
				if (person.deathPlaceId === place.id && dY !== undefined && dY >= minY && dY <= maxY) {
					add(person.id, 'died');
				}
				if (person.burialPlaceId === place.id && dY !== undefined && dY >= minY && dY <= maxY) {
					add(person.id, 'buried');
				}
			}
		}
		for (const event of bundle.events) {
			if (event.placeId !== place.id) continue;
			if (yearRange) {
				const evYear = event.date?.sortYear ?? event.date?.earliestYear ?? event.date?.latestYear;
				if (evYear === undefined || evYear < yearRange[0] || evYear > yearRange[1]) continue;
			}
			for (const personId of event.personIds) add(personId, 'recorded');
		}
		const rows: Array<{ person: PublicPerson; note: string; tier: number; year: number }> = [];
		for (const [personId, set] of roles) {
			const person = personById(personId);
			if (!person) continue;
			const named = [...set].filter((r) => r !== 'recorded');
			rows.push({
				person,
				note: (named.length > 0 ? named : ['recorded']).join(' · ') + ' here',
				tier: sig?.byPersonId.get(personId)?.tier ?? 5,
				year: yearOf(person.birth) ?? yearOf(person.death) ?? 9999
			});
		}
		return rows.sort((a, b) => a.tier - b.tier || a.year - b.year);
	});

	const placeCorridors = $derived(
		place
			? archiveStore.corridors
					.filter((c) => c.fromPlaceId === place.id || c.toPlaceId === place.id)
					.sort((a, b) => b.distanceKm - a.distanceKm)
					.slice(0, 5)
			: []
	);

	// --- Year scrubber ---

	const extent = $derived(archiveStore.yearExtent);
	const range = $derived<[number, number]>(archiveStore.yearRange ?? extent ?? [0, 0]);
	const filtered = $derived(archiveStore.yearRange !== null);

	/** A mistyped year (12, 20231) must not ask for a million bars. */
	const BAR_FLOOR = 1000;
	const BAR_CEILING = 2100;
	const MAX_BARS = 100;

	const decadeBars = $derived.by(() => {
		if (!extent || !Number.isFinite(extent[0]) || !Number.isFinite(extent[1])) return [];
		const start = Math.floor(Math.max(BAR_FLOOR, extent[0]) / 10) * 10;
		const end = Math.floor(Math.min(BAR_CEILING, extent[1]) / 10) * 10;
		if (end < start) return [];
		// Decades by default; a very long span widens the bucket instead of adding bars.
		const width = 10 * Math.ceil(((end - start) / 10 + 1) / MAX_BARS);
		const branchFilter = archiveStore.branchFilter?.trim().toLowerCase() || null;
		const epistemicFilter = archiveStore.epistemicFilter;
		const counts = new Map<number, number>();
		for (const event of bundle.events) {
			const year = event.date?.sortYear;
			if (year === undefined || year < start || year >= end + 10) continue;
			if (branchFilter || epistemicFilter) {
				const matchesAny = event.personIds.some((pid) => {
					const person = personById(pid);
					if (!person) return false;
					if (branchFilter && (person.branch ?? '').trim().toLowerCase() !== branchFilter) return false;
					if (epistemicFilter && person.epistemic !== epistemicFilter) return false;
					return true;
				});
				if (!matchesAny) continue;
			}
			const bucket = start + Math.floor((year - start) / width) * width;
			counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
		}
		let max = 1;
		for (const n of counts.values()) if (n > max) max = n;
		const bars: Array<{ decade: number; last: number; h: number }> = [];
		for (let d = start; d <= end; d += width) {
			bars.push({ decade: d, last: d + width - 1, h: (counts.get(d) ?? 0) / max });
		}
		return bars;
	});

	let pendingRange: [number, number] | null = null;
	let rangeFrame = 0;
	function commitRange(next: [number, number]) {
		pendingRange = next;
		if (rangeFrame) return;
		rangeFrame = requestAnimationFrame(() => {
			rangeFrame = 0;
			if (!pendingRange || !extent) return;
			const [lo, hi] = pendingRange;
			archiveStore.setYearRange(lo <= extent[0] && hi >= extent[1] ? null : [lo, hi]);
		});
	}
	function onLow(value: number) {
		stopPlay();
		commitRange([Math.min(value, range[1] - 10), range[1]]);
	}
	function onHigh(value: number) {
		stopPlay();
		commitRange([range[0], Math.max(value, range[0] + 10)]);
	}
	function resetYears() {
		stopPlay();
		pendingRange = null;
		archiveStore.setYearRange(null);
	}

	// --- Playback: let the archive's years run so the migrations appear in order ---

	/** A century takes a little over three seconds. */
	const YEARS_PER_SECOND = 30;
	/** Reduced motion: the same pace, taken in clean quarter-century steps. */
	const DISCRETE_STEP = 25;
	const SLIDER_STEP = 5;

	let playing = $state(false);
	let playFrame = 0;
	let playTimer: ReturnType<typeof setInterval> | undefined;

	function stopPlay() {
		if (!playing) return;
		playing = false;
		if (playFrame) cancelAnimationFrame(playFrame);
		playFrame = 0;
		clearInterval(playTimer);
		playTimer = undefined;
	}

	/** Pausing by hand leaves the window on the slider's own grid, where a drag will pick it up. */
	function pausePlay() {
		stopPlay();
		const current = archiveStore.yearRange;
		if (!current || !extent) return;
		const snap = (year: number) =>
			Math.min(extent[1], extent[0] + Math.round((year - extent[0]) / SLIDER_STEP) * SLIDER_STEP);
		const lo = snap(current[0]);
		const hi = Math.max(snap(current[1]), lo + 10);
		archiveStore.setYearRange(lo <= extent[0] && hi >= extent[1] ? null : [lo, Math.min(hi, extent[1])]);
	}

	function startPlay() {
		if (!extent || playing) return;
		const [start, end] = extent;
		if (end - start < 20) return;
		if (rangeFrame) cancelAnimationFrame(rangeFrame);
		rangeFrame = 0;
		pendingRange = null;

		// A window the reader has set slides forward at its own width. Otherwise
		// the span opens at the first year and grows, so every earlier migration
		// stays on the map while the later ones arrive.
		const current = archiveStore.yearRange;
		const slide = current !== null && current[0] > start;
		const width = slide ? current[1] - current[0] : 0;
		let head: number;
		if (slide) head = current[1] >= end ? start + width : current[1];
		else if (current && current[1] < end) head = current[1];
		else head = start + Math.min(DISCRETE_STEP, end - start);

		const show = (year: number) => {
			const hi = Math.min(end, Math.round(year));
			if (!slide && hi >= end) archiveStore.setYearRange(null);
			else archiveStore.setYearRange([slide ? hi - width : start, hi]);
			if (hi >= end) stopPlay();
		};

		playing = true;
		show(head);
		if (!playing) return;

		if (prefersReducedMotion()) {
			playTimer = setInterval(() => {
				head += DISCRETE_STEP;
				show(head);
			}, (DISCRETE_STEP / YEARS_PER_SECOND) * 1000);
			return;
		}

		let last = performance.now();
		let shown = Math.round(head);
		const frame = (now: number) => {
			playFrame = 0;
			if (!playing) return;
			// A backgrounded tab must not leap decades on its return.
			head += (Math.min(now - last, 100) / 1000) * YEARS_PER_SECOND;
			last = now;
			if (Math.round(head) !== shown) {
				shown = Math.round(head);
				show(head);
			}
			if (playing) playFrame = requestAnimationFrame(frame);
		};
		playFrame = requestAnimationFrame(frame);
	}

	function togglePlay() {
		if (playing) pausePlay();
		else startPlay();
	}

	onDestroy(stopPlay);
	const pct = (year: number) =>
		extent ? ((year - extent[0]) / Math.max(1, extent[1] - extent[0])) * 100 : 0;

	// --- Notable-place markers (the significance hierarchy, on the map) ---

	interface NotablePlace {
		placeId: string;
		lng: number;
		lat: number;
		tier: 1 | 2;
		score: number;
		people: PublicPerson[];
		label: string;
		placeName: string;
	}

	const notablePlaces = $derived.by<NotablePlace[]>(() => {
		const groups = new Map<string, NotablePlace>();
		const branchFilter = archiveStore.branchFilter?.trim().toLowerCase() || null;
		const sideFilter = archiveStore.sideFilter;
		const sides = archiveStore.lineageSides;
		const epistemicFilter = archiveStore.epistemicFilter;
		const yearRange = archiveStore.yearRange;
		const nodes = [...(sig?.byTier.tier1 ?? []), ...(sig?.byTier.tier2 ?? [])];
		for (const node of nodes) {
			if (branchFilter && (node.person.branch ?? '').trim().toLowerCase() !== branchFilter) continue;
			if (sideFilter && !matchesLineageSide(node.person.id, sideFilter, sides)) continue;
			if (epistemicFilter && node.person.epistemic !== epistemicFilter) continue;
			if (yearRange && !matchesPersonYearRange(personSpans.get(node.person.id), yearRange)) continue;
			const placeId = node.person.birthPlaceId ?? node.person.deathPlaceId;
			const where = placeId ? placesById.get(placeId) : undefined;
			if (!where || typeof where.lat !== 'number' || typeof where.lng !== 'number') continue;
			const tier = node.tier as 1 | 2;
			const existing = groups.get(where.id);
			if (existing) {
				existing.people.push(node.person);
				if (tier < existing.tier) existing.tier = tier;
				existing.score = Math.max(existing.score, node.score);
			} else {
				groups.set(where.id, {
					placeId: where.id,
					lng: where.lng,
					lat: where.lat,
					tier,
					score: node.score,
					people: [node.person],
					label: '',
					placeName: shortPlace(where.canonicalName, 2)
				});
			}
		}
		const list = [...groups.values()].sort((a, b) => a.tier - b.tier || b.score - a.score);
		for (const item of list) {
			const first = shortName(item.people[0]!.displayName, 22);
			item.label = item.people.length > 1 ? `${first} +${item.people.length - 1}` : first;
		}
		return list;
	});

	$effect(() => {
		const map = handle?.map;
		const items = notablePlaces;
		const host = cityLabelsHost;
		if (!map) return;

		const pins: Array<{ marker: maplibregl.Marker; el: HTMLButtonElement; item: NotablePlace }> = [];
		for (const item of items) {
			const el = document.createElement('button');
			el.type = 'button';
			el.className = `atlas-pin atlas-pin--${item.tier}`;
			el.setAttribute(
				'aria-label',
				`${item.people.map((p) => cleanName(p.displayName)).join(', ')} — ${item.placeName}`
			);
			const glyph = document.createElement('span');
			glyph.className = 'atlas-pin-glyph';
			const label = document.createElement('span');
			label.className = 'atlas-pin-label';
			const personSpan = document.createElement('span');
			personSpan.className = 'atlas-pin-person';
			personSpan.textContent = item.label;
			const placeSpan = document.createElement('span');
			placeSpan.className = 'atlas-pin-place';
			placeSpan.textContent = shortPlace(item.placeName, 1);
			label.append(personSpan, placeSpan);
			el.append(glyph, label);
			el.addEventListener('click', (event) => {
				event.stopPropagation();
				selectPlace(item.placeId);
				ui.openPerson(item.people[0]!.id);
			});
			// Offset slightly to the node's upper-right shoulder so the underlying
			// place glyph (● or ⊙) remains visible and clickable.
			const marker = new maplibregl.Marker({ element: el, anchor: 'left', offset: [5, -8] })
				.setLngLat([item.lng, item.lat])
				.addTo(map);
			pins.push({ marker, el, item });
		}

		// Reusable pools for cluster place-count numerals and cartographic city labels.
		const MAX_CLUSTER_LABELS = 36;
		const MAX_CITY_LABELS = 28;
		const clusterPool: HTMLSpanElement[] = [];
		const cityPool: HTMLSpanElement[] = [];
		if (host) {
			host.replaceChildren();
			for (let i = 0; i < MAX_CLUSTER_LABELS; i++) {
				const span = document.createElement('span');
				span.className = 'cluster-count num';
				span.style.display = 'none';
				host.append(span);
				clusterPool.push(span);
			}
			for (let i = 0; i < MAX_CITY_LABELS; i++) {
				const span = document.createElement('span');
				span.className = 'city-label';
				span.style.display = 'none';
				host.append(span);
				cityPool.push(span);
			}
		}

		interface Box {
			left: number;
			right: number;
			top: number;
			bottom: number;
		}
		const clashes = (boxes: Box[], b: Box, padX = 6, padY = 2) =>
			boxes.some(
				(r) =>
					b.left < r.right + padX &&
					b.right > r.left - padX &&
					b.top < r.bottom + padY &&
					b.bottom > r.top - padY
			);

		const PRECISION_RANK: Record<string, number> = {
			exact: 0,
			city: 0,
			county: 1,
			region: 2,
			country: 3
		};

		// Label de-cluttering: tier I always wins, tier II labels appear once the
		// reader has zoomed in, notable pins reveal their city name when zoomed in,
		// and unclustered cities fill remaining clear space without collisions.
		let frame = 0;
		const declutter = () => {
			frame = 0;
			const zoom = map.getZoom();
			const containerEl = map.getContainer();
			const containerRect = containerEl.getBoundingClientRect();
			const width = containerRect.width;
			const height = containerRect.height;
			const placed: Box[] = [];
			const labeledPlaceIds = new Set<string>();
			const labeledNames: Array<{ key: string; x: number; y: number }> = [];
			const showPlaceContext = zoom >= 3.5;
			const compactGlyph = zoom >= 5.5;

			for (const pin of pins) {
				pin.el.classList.toggle('show-place', showPlaceContext);
				pin.el.classList.toggle('compact-glyph', compactGlyph);
				const wantsLabel = pin.item.tier === 1 || zoom >= 4.2;
				if (!wantsLabel || pin.el.style.opacity === '0') {
					pin.el.classList.add('quiet');
					continue;
				}
				pin.el.classList.remove('quiet');
				const raw = pin.el.getBoundingClientRect();
				const rect: Box = {
					left: raw.left - containerRect.left,
					right: raw.right - containerRect.left,
					top: raw.top - containerRect.top,
					bottom: raw.bottom - containerRect.top
				};
				if (clashes(placed, rect, 6, 2)) {
					pin.el.classList.add('quiet');
				} else {
					placed.push(rect);
					if (showPlaceContext) {
						labeledPlaceIds.add(pin.item.placeId);
						const shortKey = shortPlace(pin.item.placeName, 1).toLowerCase();
						if (shortKey) {
							labeledNames.push({
								key: shortKey,
								x: (rect.left + rect.right) / 2,
								y: (rect.top + rect.bottom) / 2
							});
						}
					}
				}
			}

			// Update hovered tooltip position if active during pan/zoom
			if (hoveredPlaceId) {
				const hp = placesById.get(hoveredPlaceId);
				if (hp && typeof hp.lat === 'number' && typeof hp.lng === 'number') {
					const pt = map.project([hp.lng, hp.lat]);
					hoverPos =
						pt.x >= 0 && pt.x <= width && pt.y >= 0 && pt.y <= height
							? { x: pt.x, y: pt.y }
							: null;
				}
			}

			if (!host) return;

			// Reserve floating HUD surfaces so labels and cluster badges never peek
			// out from behind the research panel, detail card, controls, or scrubber.
			const atlasRoot = host.parentElement;
			const hudObstacles: Box[] = [];
			if (atlasRoot) {
				for (const hud of atlasRoot.querySelectorAll('.panel, .detail, .controls, .scrubber')) {
					const r = hud.getBoundingClientRect();
					if (r.width === 0 || r.height === 0) continue;
					hudObstacles.push({
						left: r.left - containerRect.left,
						right: r.right - containerRect.left,
						top: r.top - containerRect.top,
						bottom: r.bottom - containerRect.top
					});
				}
			}

			// Compute selected place screen coordinates so cluster numerals never draw
			// over the unclustered selected place collar.
			const selPlace = archiveStore.selectedPlace;
			const selPt =
				selPlace && typeof selPlace.lat === 'number' && typeof selPlace.lng === 'number'
					? map.project([selPlace.lng, selPlace.lat])
					: null;

			// Render place-count numerals centered inside clustered badges (offline, no PBF glyphs).
			// Use querySourceFeatures so low-zoom Globe clusters (z < 3) are always discovered,
			// and check hemisphere visibility so back-of-globe clusters stay hidden.
			let clustersUsed = 0;
			if (clusterPool.length > 0 && map.getLayer('found-places-cluster') && map.getSource('found-places')) {
				const center = map.getCenter();
				const cLat = (center.lat * Math.PI) / 180;
				const cLng = (center.lng * Math.PI) / 180;
				const isGlobe = archiveStore.mapProjection === 'globe';
				const rawClusters = [
					...map.queryRenderedFeatures({ layers: ['found-places-cluster'] }),
					...map.querySourceFeatures('found-places', { filter: ['has', 'point_count'] })
				];
				const seenClusters = new Set<number>();
				for (const feat of rawClusters) {
					if (clustersUsed >= clusterPool.length) break;
					if (feat.geometry.type !== 'Point') continue;
					const clusterId = feat.properties?.cluster_id;
					const pointCount = feat.properties?.point_count;
					if (typeof clusterId !== 'number' || typeof pointCount !== 'number') continue;
					if (seenClusters.has(clusterId)) continue;
					seenClusters.add(clusterId);
					const [lng, lat] = feat.geometry.coordinates;
					if (typeof lng !== 'number' || typeof lat !== 'number') continue;
					if (isGlobe) {
						const pLat = (lat * Math.PI) / 180;
						const pLng = (lng * Math.PI) / 180;
						const dot =
							Math.sin(cLat) * Math.sin(pLat) +
							Math.cos(cLat) * Math.cos(pLat) * Math.cos(pLng - cLng);
						if (dot < 0.08) continue;
					}
					const pt = map.project([lng, lat]);
					if (pt.x < 12 || pt.x > width - 12 || pt.y < 12 || pt.y > height - 12) continue;
					if (selPt && Math.hypot(pt.x - selPt.x, pt.y - selPt.y) < 18) continue;
					const box: Box = { left: pt.x - 8, right: pt.x + 8, top: pt.y - 8, bottom: pt.y + 8 };
					if (clashes(hudObstacles, box, 2, 2)) continue;
					const el = clusterPool[clustersUsed++]!;
					el.textContent = String(pointCount);
					el.style.display = 'block';
					el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)`;
				}
			}
			for (let i = clustersUsed; i < clusterPool.length; i++) {
				clusterPool[i]!.style.display = 'none';
			}

			if (cityPool.length === 0) return;

			const labelQueryLayers = [
				'found-selected-place-collar',
				'found-places-point',
				'found-places-coarse-ring'
			].filter((id) => Boolean(map.getLayer(id)));

			if (zoom < 3.2 || labelQueryLayers.length === 0) {
				for (const el of cityPool) el.style.display = 'none';
				return;
			}

			const cityObstacles: Box[] = [...placed, ...hudObstacles];

			const rendered = map.queryRenderedFeatures({ layers: labelQueryLayers });
			interface CityCandidate {
				placeId: string;
				label: string;
				precision: string;
				personCount: number;
				pointRadius: number;
				isSelected: boolean;
				lng: number;
				lat: number;
			}
			const seen = new Set<string>();
			const candidates: CityCandidate[] = [];
			for (const feat of rendered) {
				if (feat.geometry.type !== 'Point') continue;
				const props = feat.properties;
				const placeId = typeof props?.placeId === 'string' ? props.placeId : null;
				if (!placeId || seen.has(placeId) || labeledPlaceIds.has(placeId)) continue;
				seen.add(placeId);
				const canonicalName = typeof props?.canonicalName === 'string' ? props.canonicalName : '';
				const label = shortPlace(canonicalName, 1);
				if (!label) continue;
				const coords = feat.geometry.coordinates;
				const lng = typeof coords[0] === 'number' ? coords[0] : NaN;
				const lat = typeof coords[1] === 'number' ? coords[1] : NaN;
				if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
				candidates.push({
					placeId,
					label,
					precision: typeof props?.precision === 'string' ? props.precision : 'city',
					personCount: typeof props?.personCount === 'number' ? props.personCount : 1,
					pointRadius: typeof props?.pointRadius === 'number' ? props.pointRadius : 4.25,
					isSelected: props?.isSelected === true || placeId === archiveStore.selectedPlaceId,
					lng,
					lat
				});
			}

			const preferCities = zoom >= 4.5;
			candidates.sort((a, b) => {
				if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
				if (preferCities) {
					const ra = PRECISION_RANK[a.precision] ?? 1;
					const rb = PRECISION_RANK[b.precision] ?? 1;
					if (ra !== rb) return ra - rb;
				}
				return b.personCount - a.personCount;
			});

			const zoomScale = bubbleZoomScale(zoom);
			let used = 0;
			for (const item of candidates) {
				if (used >= cityPool.length) break;
				const pt = map.project([item.lng, item.lat]);
				if (pt.x < 16 || pt.x > width - 16 || pt.y < 16 || pt.y > height - 16) continue;

				// Avoid repeating an identical short place name nearby (e.g. duplicate
				// archival variants of the same county/state centroid).
				const nameKey = item.label.toLowerCase();
				const duplicateNearby = labeledNames.some(
					(n) => n.key === nameKey && Math.hypot(n.x - pt.x, n.y - pt.y) < 160
				);
				if (duplicateNearby) continue;

				const isCoarse = item.precision === 'county' || item.precision === 'region' || item.precision === 'country';
				const charW = isCoarse ? 6.4 : 6.1;
				const estW = Math.min(180, Math.max(28, item.label.length * charW + 8));
				const estH = isCoarse ? 13 : 15;
				const floorR = isCoarse ? MIN_COARSE_NODE_RADIUS : MIN_PRECISE_NODE_RADIUS;
				const visualR = Math.max(floorR, item.pointRadius * zoomScale) + (item.isSelected ? SELECTION_COLLAR_GAP : 0);
				const offsetY = visualR + 4;
				const top = pt.y + offsetY;
				const rect: Box = {
					left: pt.x - estW / 2,
					right: pt.x + estW / 2,
					top,
					bottom: top + estH
				};

				if (
					rect.left < 10 ||
					rect.right > width - 10 ||
					rect.top < 10 ||
					rect.bottom > height - 10 ||
					clashes(cityObstacles, rect, 6, 3)
				) {
					continue;
				}
				cityObstacles.push(rect);
				labeledNames.push({ key: nameKey, x: pt.x, y: pt.y });

				const el = cityPool[used++]!;
				el.textContent = item.label;
				el.className = isCoarse
					? item.isSelected
						? 'city-label city-label--coarse city-label--selected'
						: 'city-label city-label--coarse'
					: item.isSelected
						? 'city-label city-label--selected'
						: 'city-label';
				el.style.display = 'block';
				el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(top)}px, 0) translateX(-50%)`;
			}
			for (let i = used; i < cityPool.length; i++) {
				cityPool[i]!.style.display = 'none';
			}
		};
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(declutter);
		};
		map.on('move', schedule);
		map.on('load', schedule);
		map.on('idle', schedule);
		map.on('sourcedata', schedule);
		schedule();

		return () => {
			if (frame) cancelAnimationFrame(frame);
			map.off('move', schedule);
			map.off('load', schedule);
			map.off('idle', schedule);
			map.off('sourcedata', schedule);
			for (const pin of pins) pin.marker.remove();
			if (host) host.replaceChildren();
		};
	});

	function handlePlaceHover(placeId: string | null) {
		hoveredPlaceId = placeId;
		if (!placeId || !handle) {
			hoverPos = null;
			return;
		}
		const target = placesById.get(placeId);
		if (!target || typeof target.lat !== 'number' || typeof target.lng !== 'number') {
			hoverPos = null;
			return;
		}
		const pt = handle.map.project([target.lng, target.lat]);
		hoverPos = { x: pt.x, y: pt.y };
	}

	// --- Misc controls ---

	function flyToNotable(item: NotablePlace) {
		selectPlace(item.placeId);
	}

	async function onPmtiles(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file || !handle) return;
		try {
			const result = await handle.loadLocalPmtiles(file);
			pmtilesStatus = result.name;
		} catch (err) {
			pmtilesStatus = err instanceof Error ? err.message : 'Could not read that file';
		}
		input.value = '';
	}

	function setGrade(grade: EpistemicGrade | null) {
		archiveStore.setEpistemicFilter(grade);
	}
</script>

<div class="atlas view-in">
	<div class="canvas">
		<AtlasMapCanvas
			{bundle}
			theme={archiveStore.mapTheme}
			projection={archiveStore.mapProjection}
			focusPlace={archiveStore.selectedPlace}
			filters={{
				yearRange: archiveStore.yearRange,
				branch: archiveStore.branchFilter,
				side: archiveStore.sideFilter,
				lineageSides: archiveStore.lineageSides,
				epistemic: archiveStore.epistemicFilter,
				selectedPersonId: archiveStore.selectedPersonId,
				selectedPlaceId: archiveStore.selectedPlaceId,
				selectedCorridorId: activeCorridorId
			}}
			onPlaceSelect={(id) => selectPlace(id)}
			onPlaceHover={(id) => handlePlaceHover(id)}
			onCorridorSelect={(id) => {
				const corridor = archiveStore.corridors.find((c) => c.id === id);
				if (corridor) void flyCorridor(corridor);
			}}
			onHandleReady={(h) => {
				handle = h;
				archiveStore.registerMapHandle(h);
			}}
		/>
	</div>

	<div class="city-labels" bind:this={cityLabelsHost} aria-hidden="true"></div>

	{#if hoveredPlace && hoverPos}
		<div
			class="map-tooltip"
			role="status"
			aria-live="off"
			style:transform="translate3d({Math.round(hoverPos.x)}px, {Math.round(hoverPos.y - 14)}px, 0) translate(-50%, -100%)"
		>
			<span class="map-tooltip-name">{shortPlace(hoveredPlace.canonicalName, 2)}</span>
			<span class="map-tooltip-meta num">
				{hoveredCount} {hoveredCount === 1 ? 'person' : 'people'} · {precisionLabel(hoveredPlace)}
			</span>
		</div>
	{/if}

	<!-- Research HUD: left panel -->
	{#if panelOpen && !ui.isMobile}
		<aside class="panel float" aria-label="Atlas research panel" in:fadeIn={{ duration: 200 }} out:fadeOut>
			{@render panelBody()}
		</aside>
	{/if}

	<!-- Top-right camera controls -->
	<div class="controls">
		<button
			type="button"
			class={['btn float-btn panel-toggle', panelOpen && 'on']}
			aria-pressed={panelOpen}
			onclick={() => (panelOpen = !panelOpen)}
		>
			<Icon name="layers" size={15} />
			<span>Research</span>
		</button>
		<div class="seg" role="group" aria-label="Map projection">
			<button type="button" aria-pressed={archiveStore.mapProjection === 'globe'} onclick={() => archiveStore.setMapProjection('globe')}>
				<Icon name="globe" size={14} /> Globe
			</button>
			<button type="button" aria-pressed={archiveStore.mapProjection === 'mercator'} onclick={() => archiveStore.setMapProjection('mercator')}>
				<Icon name="flat" size={14} /> Flat
			</button>
		</div>
		<div class="cam float">
			<button type="button" class="icon-btn" aria-label="Zoom in" onclick={() => handle?.map.zoomIn()}><Icon name="plus" size={15} /></button>
			<button type="button" class="icon-btn" aria-label="Zoom out" onclick={() => handle?.map.zoomOut()}><Icon name="minus" size={15} /></button>
			<button type="button" class="icon-btn" title="Fit all migration corridors" aria-label="Fit all migration corridors" onclick={() => handle?.fitToCorridors(ui.isMobile ? 40 : 120)}><Icon name="fit" size={15} /></button>
			<button type="button" class="icon-btn" title="Reset the view" aria-label="Reset the view" onclick={() => { activeCorridorId = null; archiveStore.selectPlace(null); handle?.resetView(); }}><Icon name="compass" size={15} /></button>
		</div>
	</div>

	<!-- Place / corridor detail -->
	{#if place}
		<aside
			class="detail float scroll-y"
			aria-label="Place detail"
			in:popIn={{ y: 8, origin: 'top right' }}
			out:popOut={{ origin: 'top right' }}
		>
			<div class="detail-head">
				<p class="kicker"><Icon name="pin" size={11} /> {place.country}</p>
				<button type="button" class="icon-btn" aria-label="Close place detail" onclick={() => selectPlace(null)}><Icon name="close" size={15} /></button>
			</div>
			<h2 class="detail-title display">{shortPlace(place.canonicalName, 3)}</h2>
			<dl class="detail-facts">
				{#if typeof place.lat === 'number' && typeof place.lng === 'number'}
					<div><dt>Coordinates</dt><dd class="num">{fmtCoord(place.lat, place.lng)}</dd></div>
				{/if}
				<div>
					<dt>Precision</dt>
					<dd class="num">
						<span class="halo-key" data-precision={place.precision}></span>{precisionLabel(place)}
					</dd>
				</div>
				{#if place.historicalNames && place.historicalNames.length > 0}
					<div><dt>Also known as</dt><dd>{place.historicalNames.join(' · ')}</dd></div>
				{/if}
			</dl>

			{#if placePeople.length > 0}
				<p class="kicker detail-sub">People recorded here <span class="num">{placePeople.length}</span></p>
				<div class="detail-list">
					{#each placePeople.slice(0, 40) as row (row.person.id)}
						<PersonLine
							person={row.person}
							note={row.note}
							active={archiveStore.selectedPersonId === row.person.id}
							onpick={(id) => ui.openPerson(id)}
						/>
					{/each}
				</div>
			{/if}

			{#if placeCorridors.length > 0}
				<p class="kicker detail-sub">Corridors through here</p>
				{#each placeCorridors as c (c.id)}
					<button type="button" class="mini-corridor" onclick={() => flyCorridor(c)}>
						<span class="truncate">{shortPlace(c.fromLabel, 1)}</span>
						<Icon name="arrow-right" size={12} />
						<span class="truncate">{shortPlace(c.toLabel, 1)}</span>
						<span class="num">{fmtInt(c.distanceKm)} km</span>
					</button>
				{/each}
			{/if}
		</aside>
	{:else if activeCorridor}
		<aside
			class="detail float scroll-y"
			aria-label="Corridor detail"
			in:popIn={{ y: 8, origin: 'top right' }}
			out:popOut={{ origin: 'top right' }}
		>
			<div class="detail-head">
				<p class="kicker">
					<Icon name="route" size={11} />
					Corridor{#if activeCorridor.isTransatlantic}&ensp;<span class="accent">· Atlantic crossing</span>{/if}
				</p>
				<button type="button" class="icon-btn" aria-label="Close corridor detail" onclick={() => (activeCorridorId = null)}><Icon name="close" size={15} /></button>
			</div>
			<h2 class="detail-title display corridor-title">
				<button type="button" onclick={() => selectPlace(activeCorridor.fromPlaceId)}>{shortPlace(activeCorridor.fromLabel, 2)}</button>
				<span class="to"><Icon name="arrow-down" size={15} /></span>
				<button type="button" onclick={() => selectPlace(activeCorridor.toPlaceId)}>{shortPlace(activeCorridor.toLabel, 2)}</button>
			</h2>
			<dl class="detail-facts">
				<div><dt>Distance</dt><dd class="num">{fmtInt(activeCorridor.distanceKm)} km great-circle</dd></div>
				<div><dt>Years</dt><dd class="num">{activeCorridor.spanLabel}</dd></div>
				<div><dt>Route</dt><dd>{activeCorridor.fromCountry} → {activeCorridor.toCountry}</dd></div>
			</dl>
			<p class="kicker detail-sub">Who made the journey <span class="num">{activeCorridor.people.length}</span></p>
			<div class="detail-list">
				{#each activeCorridor.people as traveller (traveller.id)}
					{const person = $derived(personById(traveller.id))}
					{#if person}
						<PersonLine {person} active={archiveStore.selectedPersonId === person.id} onpick={(id) => ui.openPerson(id)} />
					{/if}
				{/each}
			</div>
		</aside>
	{/if}

	<!-- Year scrubber -->
	{#if extent}
		<div class={['scrubber float', filtered && 'filtered']}>
			<button
				type="button"
				class={['icon-btn icon-btn--line play', playing && 'on']}
				aria-pressed={playing}
				aria-label={playing ? 'Pause the years' : 'Play through the years'}
				title={playing ? 'Pause' : 'Play through the years'}
				disabled={extent[1] - extent[0] < 20}
				onclick={togglePlay}
			>
				<span class={['glyph', !playing && 'show']}><Icon name="play" size={15} /></span>
				<span class={['glyph', playing && 'show']}><Icon name="pause" size={15} /></span>
			</button>
			<div class="scrub-main">
				<div class="scrub-head">
					<span class="kicker">Years</span>
					<span class="num scrub-range">{range[0]}<span class="dash">—</span>{range[1]}</span>
					{#if filtered}
						<span class="scrub-actions">
							{#if hiddenUndatedCount > 0}
								<span
									class="scrub-undated num"
									title="{fmtInt(hiddenUndatedCount)} {hiddenUndatedCount === 1 ? 'person' : 'people'} with no recorded dates hidden while filtering by year"
								>
									{fmtInt(hiddenUndatedCount)} undated hidden
								</span>
							{/if}
							<button type="button" class="btn btn--sm btn--ghost scrub-reset" onclick={resetYears}>
								All years
							</button>
						</span>
					{:else}
						<span class="scrub-note">{fmtInt(bundle.stats.eventCount)} events · drag to filter, or play</span>
					{/if}
				</div>
				<div class="scrub-body">
					<div class="scrub-bars" aria-hidden="true">
						{#each decadeBars as bar (bar.decade)}
							<i
								class={[bar.last >= range[0] && bar.decade <= range[1] && 'in']}
								style:height="{Math.max(4, bar.h * 100)}%"
							></i>
						{/each}
					</div>
					<div class="scrub-track" aria-hidden="true">
						<span style:left="{pct(range[0])}%" style:right="{100 - pct(range[1])}%"></span>
					</div>
					<input
						class="scrub-input"
						type="range"
						aria-label="Earliest year"
						min={extent[0]}
						max={extent[1]}
						step={playing ? 1 : SLIDER_STEP}
						value={range[0]}
						oninput={(e) => onLow(Number(e.currentTarget.value))}
					/>
					<input
						class="scrub-input"
						type="range"
						aria-label="Latest year"
						min={extent[0]}
						max={extent[1]}
						step={playing ? 1 : SLIDER_STEP}
						value={range[1]}
						oninput={(e) => onHigh(Number(e.currentTarget.value))}
					/>
				</div>
				<div class="scrub-axis num" aria-hidden="true">
					<span>{extent[0]}</span>
					{#each [1600, 1700, 1800, 1900, 2000].filter((y) => pct(y) > 12 && pct(y) < 88) as year (year)}
						<span class="scrub-tick" style:left="{pct(year)}%">{year}</span>
					{/each}
					<span>{extent[1]}</span>
				</div>
			</div>
		</div>
	{/if}
</div>

{#snippet panelBody()}
	<div class="panel-head">
		<p class="kicker">Atlas</p>
		<p class="panel-stats num">
			{fmtInt(mappedPlaces)} places · {fmtInt(archiveStore.corridors.length)} corridors
		</p>
	</div>

	<div class="panel-section">
		<p class="panel-label">Evidence grade</p>
		<div class="chips">
			<button type="button" class="chip" aria-pressed={archiveStore.epistemicFilter === null} onclick={() => setGrade(null)}>All</button>
			{#each GRADE_ORDER as grade (grade)}
				<button
					type="button"
					class="chip"
					aria-pressed={archiveStore.epistemicFilter === grade}
					onclick={() => setGrade(archiveStore.epistemicFilter === grade ? null : grade)}
				>
					{GRADE_SHORT[grade]}
				</button>
			{/each}
		</div>
		{#if archiveStore.availableSides.length > 0 || archiveStore.availableBranches.length > 0}
			<label class="field branch-field">
				<span class="panel-label">Lineage</span>
				<LineageSelect allLabel="All branches" ariaLabel="Lineage or branch" />
			</label>
		{/if}
	</div>

	<div class="seg panel-tabs" role="tablist">
		<button type="button" role="tab" aria-selected={panelTab === 'corridors'} onclick={() => (panelTab = 'corridors')}>
			Corridors <span class="num">{journeys.length}</span>
		</button>
		<button type="button" role="tab" aria-selected={panelTab === 'notable'} onclick={() => (panelTab = 'notable')}>
			Notable places <span class="num">{notablePlaces.length}</span>
		</button>
	</div>

	<div class="panel-list scroll-y">
		{#if panelTab === 'corridors'}
			{#each journeyList as c, i (c.id)}
				<button type="button" class={['corridor', activeCorridorId === c.id && 'active']} onclick={() => flyCorridor(c)}>
					<span class="num corridor-n">{String(i + 1).padStart(2, '0')}</span>
					<span class="corridor-body">
						<span class="corridor-route">
							<span class="truncate">{shortPlace(c.fromLabel, 1)}</span>
							<Icon name="arrow-right" size={12} />
							<span class="truncate">{shortPlace(c.toLabel, 1)}</span>
						</span>
						<span class="num corridor-meta">
							{c.count} {c.count === 1 ? 'person' : 'people'} · {c.spanLabel}
						</span>
					</span>
					<span class="corridor-km num">
						{fmtInt(c.distanceKm)} km
						{#if c.isTransatlantic}<span class="atlantic">Atlantic</span>{/if}
					</span>
				</button>
			{:else}
				<p class="panel-empty">No long-range corridors match the current filters.</p>
			{/each}
		{:else}
			{#each notablePlaces.slice(0, 30) as item (item.placeId)}
				<button
					type="button"
					class={['corridor', archiveStore.selectedPlaceId === item.placeId && 'active']}
					onclick={() => flyToNotable(item)}
				>
					<span class="corridor-n"><TierMark tier={item.tier} size={10} /></span>
					<span class="corridor-body">
						<span class={['corridor-route', item.tier === 1 && 'serif notable-name']}>
							<span class="truncate">{item.people.map((p) => cleanName(p.displayName)).join(', ')}</span>
						</span>
						<span class="corridor-meta truncate">{item.placeName}</span>
					</span>
				</button>
			{:else}
				<p class="panel-empty">No tier I or II figures have a mapped birthplace.</p>
			{/each}
		{/if}
	</div>

	<div class="panel-foot">
		<p class="key-row"><span class="key-dot"></span> Pinpointed town or exact spot</p>
		<p class="key-row"><span class="key-ring"></span> Approximate county, region, or country</p>
		<p class="key-row"><span class="key-halo"></span> Selected place’s estimated ±km area</p>
		<p class="key-row"><span class="key-arc"></span> Active routes highlight in blue</p>
		<label class="pmtiles">
			<Icon name="layers" size={13} />
			<span class="truncate">{pmtilesStatus ?? 'Add a local .pmtiles basemap'}</span>
			<input type="file" accept=".pmtiles" class="sr-only" onchange={onPmtiles} />
		</label>
	</div>
{/snippet}

{#if panelOpen && ui.isMobile}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="sheet-scrim" onclick={() => (panelOpen = false)} in:fadeIn out:fadeOut></div>
	<div class="panel-sheet" role="dialog" aria-label="Atlas research panel" in:sheetIn out:sheetOut>
		<div class="sheet-grabber" aria-hidden="true"></div>
		{@render panelBody()}
	</div>
{/if}

<style>
	.atlas {
		position: relative;
		height: 100%;
		overflow: hidden;
		background: var(--paper);
	}
	.canvas {
		position: absolute;
		inset: 0;
	}
	.canvas :global(.atlas-map-canvas) {
		min-height: 0;
	}

	/* --- Left research panel --- */
	.panel {
		position: absolute;
		top: 14px;
		left: 14px;
		bottom: 14px;
		z-index: 6;
		display: flex;
		flex-direction: column;
		width: 324px;
		height: fit-content;
		max-height: calc(100% - 28px);
		padding: 14px 14px 10px;
	}
	.panel-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
		padding-bottom: 10px;
		border-bottom: 1px solid var(--ink);
	}
	.panel-stats {
		font-size: 11px;
		color: var(--ink-2);
	}
	.panel-section {
		padding: 12px 0;
	}
	.panel-label {
		margin-bottom: 7px;
		font-size: 12px;
		font-weight: 500;
		color: var(--ink-3);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}
	.branch-field {
		margin-top: 12px;
	}
	.panel-tabs {
		display: grid;
		grid-template-columns: 1fr 1fr;
		flex: none;
	}
	.panel-tabs .num {
		font-size: 10.5px;
		opacity: 0.65;
	}
	.panel-list {
		flex: 1;
		min-height: 80px;
		margin: 6px -6px 0;
		padding: 0 6px;
	}
	.corridor {
		display: grid;
		grid-template-columns: 20px minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: 46px;
		padding: 7px 6px;
		margin: 0 -6px;
		width: calc(100% + 12px);
		border-bottom: 1px solid var(--line);
		border-radius: 0;
		text-align: left;
		transition: background-color 120ms ease-out;
	}
	.corridor.active {
		background: var(--accent-soft);
	}
	.corridor-n {
		display: grid;
		place-items: center;
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.corridor-body {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.corridor-route {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-size: 13px;
		font-weight: 500;
	}
	.corridor-route :global(svg) {
		color: var(--ink-3);
	}
	.notable-name {
		font-size: 15.5px;
		font-weight: 450;
	}
	.corridor-meta {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.corridor-km {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 2px;
		font-size: 11px;
		white-space: nowrap;
	}
	.atlantic {
		font-size: 9px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.panel-empty {
		padding: 16px 0;
		font-size: 13px;
		color: var(--ink-3);
	}
	.panel-foot {
		flex: none;
		padding-top: 10px;
		border-top: 1px solid var(--line);
	}
	.key-row {
		display: flex;
		align-items: center;
		gap: 9px;
		font-size: 11.5px;
		line-height: 1.7;
		color: var(--ink-3);
	}
	.key-arc {
		flex: none;
		width: 18px;
		height: 2px;
		margin: 0 2px;
		background: linear-gradient(90deg, var(--line-strong), var(--accent));
	}
	.key-dot {
		flex: none;
		width: 8px;
		height: 8px;
		margin: 0 7px;
		border-radius: 50%;
		background: var(--ink);
	}
	.key-ring {
		position: relative;
		flex: none;
		width: 11px;
		height: 11px;
		margin: 0 5.5px;
		border: 1.5px solid var(--ink);
		border-radius: 50%;
		background: var(--paper);
	}
	.key-ring::after {
		content: '';
		position: absolute;
		inset: 2.5px;
		border-radius: 50%;
		background: var(--ink);
	}
	.key-halo {
		flex: none;
		width: 13px;
		height: 13px;
		margin: 0 4.5px;
		border: 1.25px dashed var(--accent);
		border-radius: 50%;
		background: var(--accent-soft);
	}
	.pmtiles {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		margin-top: 4px;
		font-size: 11.5px;
		color: var(--ink-2);
		cursor: pointer;
	}
	.pmtiles:focus-within {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	/* --- Top-right controls --- */
	.controls {
		position: absolute;
		top: 14px;
		right: 14px;
		z-index: 6;
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.controls .seg {
		box-shadow: var(--shadow-float);
		border-color: transparent;
	}
	.float-btn {
		background: var(--surface);
		border-color: transparent;
		box-shadow: var(--shadow-float);
	}
	.float-btn.on {
		background: var(--ink);
		color: var(--paper);
	}
	.cam {
		display: flex;
		padding: 3px;
		border-radius: var(--r-md);
	}
	.cam .icon-btn {
		width: 28px;
		height: 28px;
		border-radius: 3px;
	}

	/* --- Detail card --- */
	.detail {
		position: absolute;
		top: 62px;
		right: 14px;
		z-index: 7;
		width: 348px;
		max-height: calc(100% - 200px);
		padding: 12px 16px 14px;
	}
	.detail-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-right: -8px;
	}
	.detail-head .kicker {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.detail-title {
		margin-top: 2px;
		font-size: 27px;
		line-height: 1.08;
	}
	.corridor-title {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		font-size: 23px;
	}
	.corridor-title button {
		text-align: left;
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-decoration-thickness: 1px;
		text-underline-offset: 4px;
	}
	.corridor-title .to {
		color: var(--accent);
		padding: 2px 0;
	}
	.detail-facts {
		margin-top: 12px;
	}
	.detail-facts > div {
		display: grid;
		grid-template-columns: 96px minmax(0, 1fr);
		gap: 10px;
		padding: 6px 0;
		border-top: 1px solid var(--line);
		font-size: 12.5px;
	}
	.detail-facts dt {
		color: var(--ink-3);
	}
	.detail-facts .num {
		font-size: 11.5px;
		white-space: pre-wrap;
	}
	.halo-key {
		display: inline-block;
		width: 10px;
		height: 10px;
		margin-right: 7px;
		border: 1.25px dashed var(--accent);
		border-radius: 50%;
		background: var(--accent-soft);
		vertical-align: -1px;
	}
	.halo-key[data-precision='exact'],
	.halo-key[data-precision='city'] {
		border-style: solid;
	}
	.detail-sub {
		display: flex;
		gap: 8px;
		margin-top: 16px;
		padding-bottom: 6px;
		border-bottom: 1px solid var(--line);
	}
	.detail-list {
		padding-top: 2px;
	}
	.mini-corridor {
		display: grid;
		grid-template-columns: minmax(0, auto) 12px minmax(0, 1fr) auto;
		align-items: center;
		gap: 7px;
		width: 100%;
		min-height: 40px;
		border-bottom: 1px solid var(--line);
		font-size: 12.5px;
		text-align: left;
	}
	.mini-corridor .num {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.mini-corridor :global(svg) {
		color: var(--ink-3);
	}

	/* --- Year scrubber --- */
	.scrubber {
		position: absolute;
		left: 50%;
		bottom: 14px;
		z-index: 5;
		display: flex;
		align-items: center;
		gap: 12px;
		width: min(700px, calc(100% - 28px));
		padding: 10px 16px 8px 12px;
		translate: -50% 0;
	}
	.scrub-main {
		flex: 1;
		min-width: 0;
	}
	.play {
		display: inline-grid;
		border-radius: 50%;
		background: var(--surface);
		color: var(--ink);
	}
	.play.on {
		border-color: var(--ink);
		background: var(--ink);
		color: var(--paper);
	}
	/* Both glyphs stay mounted and cross-fade in place. */
	.glyph {
		grid-area: 1 / 1;
		display: grid;
		place-items: center;
		opacity: 0;
		scale: 0.25;
		filter: blur(4px);
		transition-property: opacity, scale, filter;
		transition-duration: 300ms;
		transition-timing-function: cubic-bezier(0.2, 0, 0, 1);
	}
	.glyph.show {
		opacity: 1;
		scale: 1;
		filter: blur(0);
	}
	.scrub-head {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 28px;
	}
	.scrub-range {
		font-size: 15px;
		letter-spacing: -0.01em;
	}
	.dash {
		margin: 0 5px;
		color: var(--ink-3);
	}
	.filtered .scrub-range {
		color: var(--accent);
	}
	.scrub-note {
		margin-left: auto;
		font-size: 11.5px;
		color: var(--ink-3);
	}
	.scrub-actions {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		margin-left: auto;
	}
	.scrub-undated {
		font-size: 11px;
		color: var(--ink-3);
		white-space: nowrap;
	}
	.scrub-reset {
		margin-right: -9px;
	}
	.scrub-body {
		position: relative;
		height: 44px;
		margin: 0 8px;
	}
	.scrub-bars {
		position: absolute;
		inset: 0 0 12px;
		display: flex;
		align-items: flex-end;
		gap: 1px;
	}
	.scrub-bars i {
		flex: 1;
		min-width: 0;
		background: var(--line-strong);
		transition: background-color 120ms ease-out;
	}
	.scrub-bars i.in {
		background: var(--ink);
	}
	.scrub-track {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 11px;
		height: 1px;
		background: var(--line-strong);
	}
	.scrub-track span {
		position: absolute;
		top: -0.5px;
		height: 2px;
		background: var(--accent);
	}
	.scrub-input {
		position: absolute;
		left: -8px;
		right: -8px;
		bottom: 0;
		width: calc(100% + 16px);
		height: 24px;
		margin: 0;
		background: transparent;
		appearance: none;
		-webkit-appearance: none;
		pointer-events: none;
	}
	.scrub-input::-webkit-slider-runnable-track {
		height: 24px;
		background: transparent;
	}
	.scrub-input::-moz-range-track {
		height: 24px;
		background: transparent;
	}
	.scrub-input::-webkit-slider-thumb {
		-webkit-appearance: none;
		width: 16px;
		height: 16px;
		margin-top: 4px;
		border: 1.5px solid var(--accent);
		border-radius: 50%;
		background: var(--surface);
		cursor: ew-resize;
		pointer-events: auto;
		transition: scale 150ms ease-out;
	}
	.scrub-input::-moz-range-thumb {
		width: 13px;
		height: 13px;
		border: 1.5px solid var(--accent);
		border-radius: 50%;
		background: var(--surface);
		cursor: ew-resize;
		pointer-events: auto;
	}
	.scrub-input:active::-webkit-slider-thumb {
		scale: 1.15;
	}
	.scrub-input:focus-visible {
		outline: none;
	}
	.scrub-input:focus-visible::-webkit-slider-thumb {
		box-shadow: 0 0 0 3px var(--accent-soft);
	}
	.scrub-axis {
		position: relative;
		display: flex;
		justify-content: space-between;
		margin: 0 8px;
		font-size: 9.5px;
		color: var(--ink-3);
	}
	.scrub-tick {
		position: absolute;
		translate: -50% 0;
	}

	/* --- Notable-place pins (created imperatively, so styled globally) --- */
	.atlas :global(.atlas-pin) {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 24px;
		padding: 0;
		border: 0;
		background: none;
		cursor: pointer;
		color: var(--accent);
		transition: opacity 200ms ease-out;
	}
	.atlas :global(.atlas-pin-glyph) {
		flex: none;
		width: 10px;
		height: 10px;
		margin: 0 2px;
		rotate: 45deg;
		background: var(--accent);
		box-shadow: 0 0 0 2px var(--paper);
		transition: scale 160ms ease-out;
	}
	.atlas :global(.atlas-pin.compact-glyph .atlas-pin-glyph) {
		scale: 0.78;
	}
	.atlas :global(.atlas-pin--2 .atlas-pin-glyph) {
		width: 8px;
		height: 8px;
		margin: 0 3px;
		background: var(--paper);
		box-shadow: inset 0 0 0 1.5px var(--accent-quiet), 0 0 0 1.5px var(--paper);
	}
	.atlas :global(.atlas-pin-label) {
		display: inline-flex;
		align-items: baseline;
		gap: 5px;
		padding: 2px 7px 2px 6px;
		border-radius: var(--r-xs);
		background: color-mix(in oklch, var(--paper) 90%, transparent);
		box-shadow: 0 0 0 1px var(--accent-line);
		font-family: var(--font-serif);
		font-size: 14px;
		font-weight: 500;
		line-height: 1.25;
		letter-spacing: -0.005em;
		white-space: nowrap;
		color: var(--ink);
	}
	.atlas :global(.atlas-pin-place) {
		display: none;
		font-family: var(--font-sans);
		font-size: 10.5px;
		font-weight: 450;
		letter-spacing: 0.01em;
		color: var(--ink-3);
	}
	.atlas :global(.atlas-pin.show-place .atlas-pin-place) {
		display: inline;
	}
	.atlas :global(.atlas-pin--2 .atlas-pin-label) {
		font-family: var(--font-sans);
		font-size: 11.5px;
		box-shadow: 0 0 0 1px var(--line);
	}
	.atlas :global(.atlas-pin.quiet .atlas-pin-label) {
		display: none;
	}

	/* --- De-cluttered cartographic city/place labels (shown when zoomed in) --- */
	.city-labels {
		position: absolute;
		inset: 0;
		z-index: 2;
		overflow: hidden;
		pointer-events: none;
	}
	.city-labels :global(.cluster-count) {
		position: absolute;
		top: 0;
		left: 0;
		font-family: var(--font-mono);
		font-size: 10px;
		font-weight: 600;
		line-height: 1;
		color: var(--paper);
		will-change: transform;
	}
	.city-labels :global(.city-label) {
		position: absolute;
		top: 0;
		left: 0;
		max-width: 180px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-sans);
		font-size: 11px;
		font-weight: 500;
		line-height: 1.2;
		letter-spacing: 0.005em;
		color: var(--ink-2);
		text-shadow:
			0 0 3px var(--paper),
			0 0 6px var(--paper),
			1px 0 0 var(--paper),
			-1px 0 0 var(--paper),
			0 1px 0 var(--paper),
			0 -1px 0 var(--paper);
		will-change: transform;
	}
	.city-labels :global(.city-label--coarse) {
		font-size: 9.5px;
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-3);
	}
	.city-labels :global(.city-label--selected) {
		color: var(--accent);
		font-weight: 600;
	}

	.map-tooltip {
		position: absolute;
		top: 0;
		left: 0;
		z-index: 9;
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 5px 9px;
		border-radius: var(--r-xs);
		background: var(--surface);
		box-shadow: var(--shadow-float), 0 0 0 1px var(--line-strong);
		pointer-events: none;
		white-space: nowrap;
	}
	.map-tooltip-name {
		font-size: 12px;
		font-weight: 550;
		color: var(--ink);
		line-height: 1.25;
	}
	.map-tooltip-meta {
		font-size: 10.5px;
		color: var(--ink-3);
		line-height: 1.25;
	}

	.sheet-scrim {
		position: fixed;
		inset: 0;
		z-index: 50;
		background: var(--scrim);
	}
	.panel-sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 51;
		display: flex;
		flex-direction: column;
		max-height: 78dvh;
		padding: 8px 16px calc(16px + env(safe-area-inset-bottom, 0px));
		border-radius: 14px 14px 0 0;
		background: var(--surface);
		box-shadow: var(--shadow-modal);
		overscroll-behavior: contain;
	}
	.sheet-grabber {
		flex: none;
		width: 36px;
		height: 4px;
		margin: 0 auto 12px;
		border-radius: 2px;
		background: var(--line-strong);
	}

	@media (hover: hover) and (pointer: fine) {
		.corridor:hover,
		.mini-corridor:hover {
			background: var(--hover);
		}
		.corridor.active:hover {
			background: var(--accent-soft);
		}
		.corridor-title button:hover {
			text-decoration-color: var(--ink);
		}
		.float-btn:not(.on):hover {
			background: color-mix(in oklch, var(--surface) 94%, var(--ink));
		}
		.play.on:not(:disabled):hover {
			background: color-mix(in oklch, var(--ink) 86%, var(--paper));
			color: var(--paper);
		}
	}

	@media (min-width: 900px) {
		.panel-toggle span {
			display: inline;
		}
	}

	@media (max-width: 899px) {
		.controls {
			top: 10px;
			left: 10px;
			right: 10px;
			justify-content: space-between;
		}
		.cam {
			display: none;
		}
		.detail {
			top: auto;
			left: 8px;
			right: 8px;
			bottom: 8px;
			width: auto;
			max-height: 52%;
			z-index: 8;
		}
		.detail-title {
			font-size: 23px;
		}
		.scrubber {
			bottom: 8px;
			gap: 8px;
			width: calc(100% - 16px);
			padding: 8px 12px 6px 8px;
		}
		.scrub-head {
			flex-wrap: wrap;
			gap: 4px 10px;
		}
		.scrub-note {
			display: none;
		}
		.scrub-undated {
			font-size: 10px;
		}
		.scrub-input::-webkit-slider-thumb {
			width: 24px;
			height: 24px;
			margin-top: 0;
		}
		.scrub-input,
		.scrub-input::-webkit-slider-runnable-track {
			height: 28px;
		}
		.scrub-body {
			height: 48px;
		}
		.panel-sheet .panel-list {
			min-height: 180px;
		}
	}
</style>
