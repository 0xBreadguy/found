<script lang="ts" module>
	let worldGeoPromise: Promise<GeoJSON.FeatureCollection | null> | null = null;

	function loadWorldGeoJson(): Promise<GeoJSON.FeatureCollection | null> {
		if (!worldGeoPromise) {
			worldGeoPromise = fetch('/maps/world-land.geojson', {
				headers: { Accept: 'application/json' },
				credentials: 'same-origin'
			})
				.then((res) => (res.ok ? (res.json() as Promise<GeoJSON.FeatureCollection>) : null))
				.catch(() => null);
		}
		return worldGeoPromise;
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import {
		interpolateGreatCircle,
		isCoarsePrecision,
		type StraightLinePlace
	} from '$lib/engine';
	import { shortPlace } from '$lib/ui/format';
	import { t } from '$lib/i18n/i18n.svelte';
	import Icon from '../Icon.svelte';

	interface Props {
		places: StraightLinePlace[];
		onSelectPlace?: (placeId: string) => void;
	}

	let { places, onSelectPlace }: Props = $props();

	// Bind actual card width so labels (11px) and hit targets stay in real screen pixels
	// across narrow docked panes, desktop splits, and mobile viewports.
	let cardWidth = $state(640);
	const W = $derived(Math.max(260, Math.round(cardWidth || 640)));
	const H = $derived(Math.max(188, Math.min(268, Math.round(W * 0.42))));
	const MAX_LAT = 82;

	let worldGeo = $state.raw<GeoJSON.FeatureCollection | null>(null);

	onMount(() => {
		let cancelled = false;
		void loadWorldGeoJson().then((geo) => {
			if (!cancelled) worldGeo = geo;
		});
		return () => {
			cancelled = true;
		};
	});

	function mercatorY(lat: number): number {
		const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
		const rad = (clamped * Math.PI) / 180;
		return Math.log(Math.tan(Math.PI / 4 + rad / 2));
	}

	// Determine whether a Pacific-centered frame ([0..360]) is tighter than standard [-180..180]
	const frame = $derived.by(() => {
		if (places.length === 0) return null;

		const rawLngs = places.map((p) => p.place.lng!);
		const stdSpan = Math.max(...rawLngs) - Math.min(...rawLngs);
		const pacLngs = rawLngs.map((l) => (l < 0 ? l + 360 : l));
		const pacSpan = Math.max(...pacLngs) - Math.min(...pacLngs);
		const pacificMode = pacSpan + 1e-6 < stdSpan;

		const normLng = (lng: number) => (pacificMode && lng < 0 ? lng + 360 : lng);

		let minLng = Infinity;
		let maxLng = -Infinity;
		let minMy = Infinity;
		let maxMy = -Infinity;

		for (const item of places) {
			const lx = normLng(item.place.lng!);
			const ly = mercatorY(item.place.lat!);
			if (lx < minLng) minLng = lx;
			if (lx > maxLng) maxLng = lx;
			if (ly < minMy) minMy = ly;
			if (ly > maxMy) maxMy = ly;
		}

		// Ensure generous regional context even for a single town or tight cluster
		const spanX = Math.max(maxLng - minLng, 14);
		const spanY = Math.max(maxMy - minMy, 0.24);
		const padX = Math.max(spanX * 0.28, 4);
		const padY = Math.max(spanY * 0.34, 0.08);

		const cx = (minLng + maxLng) / 2;
		const cy = (minMy + maxMy) / 2;

		// Fit Web Mercator aspect (1 rad lat ≈ 180/π deg lng) into W × H
		const radPerDeg = Math.PI / 180;
		const worldW = (spanX + padX * 2) * radPerDeg;
		const worldH = spanY + padY * 2;
		const padPx = Math.min(36, Math.round(W * 0.06));
		const scale = Math.min(
			(W - padPx * 2) / Math.max(1e-6, worldW),
			(H - padPx * 2) / Math.max(1e-6, worldH)
		);

		const project = (lng: number, lat: number): [number, number] => {
			const lx = normLng(lng);
			const x = W / 2 + (lx - cx) * radPerDeg * scale;
			const y = H / 2 - (mercatorY(lat) - cy) * scale;
			return [x, y];
		};

		const projectRaw = (lng: number, lat: number): [number, number] => {
			const x = W / 2 + (lng - cx) * radPerDeg * scale;
			const y = H / 2 - (mercatorY(lat) - cy) * scale;
			return [x, y];
		};

		const halfLng = W / (2 * radPerDeg * scale);
		return {
			pacificMode,
			minVisibleLng: cx - halfLng - 4,
			maxVisibleLng: cx + halfLng + 4,
			project,
			projectRaw
		};
	});

	const landPaths = $derived.by<string[]>(() => {
		if (!worldGeo || !frame) return [];
		const shifts = [-360, 0, 360];
		const out: string[] = [];

		const appendRing = (ring: GeoJSON.Position[], shift: number): string => {
			let d = '';
			for (let i = 0; i < ring.length; i++) {
				const pt = ring[i]!;
				const [x, y] = frame.projectRaw(pt[0]! + shift, pt[1]!);
				d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
			}
			return d ? `${d}Z` : '';
		};

		for (const feat of worldGeo.features) {
			const geom = feat.geometry;
			if (!geom) continue;
			const polys =
				geom.type === 'Polygon'
					? [geom.coordinates]
					: geom.type === 'MultiPolygon'
						? geom.coordinates
						: [];
			for (const poly of polys) {
				const outer = poly[0];
				if (!outer || outer.length < 4) continue;
				for (const shift of shifts) {
					let minX = Infinity;
					let maxX = -Infinity;
					for (const pt of outer) {
						const lng = pt[0]! + shift;
						if (lng < minX) minX = lng;
						if (lng > maxX) maxX = lng;
					}
					if (maxX < frame.minVisibleLng || minX > frame.maxVisibleLng) continue;
					const path = poly.map((ring) => appendRing(ring, shift)).join('');
					if (path) out.push(path);
				}
			}
		}
		return out;
	});

	const routePaths = $derived.by<string[]>(() => {
		if (!frame || places.length < 2) return [];
		const seamLo = frame.pacificMode ? 0 : -180;
		const seamHi = frame.pacificMode ? 360 : 180;
		const normLng = (lng: number) => (frame.pacificMode && lng < 0 ? lng + 360 : lng);
		const shifts = [-360, 0, 360];

		const out: string[] = [];
		for (let i = 0; i < places.length - 1; i++) {
			const a = places[i]!.place;
			const b = places[i + 1]!.place;
			const segments = interpolateGreatCircle([a.lng!, a.lat!], [b.lng!, b.lat!], 28);
			for (const seg of segments) {
				if (seg.length < 2) continue;
				// Split segment into continuous subpaths in the active frame's longitude domain
				const subpaths: Array<Array<[number, number]>> = [];
				let currPath: Array<[number, number]> = [[normLng(seg[0]![0]), seg[0]![1]]];
				for (let j = 1; j < seg.length; j++) {
					const prev = currPath[currPath.length - 1]!;
					const lx = normLng(seg[j]![0]);
					const lat = seg[j]![1];
					const dx = lx - prev[0];
					if (Math.abs(dx) > 180) {
						const crossingEast = dx < -180;
						const exitX = crossingEast ? seamHi : seamLo;
						const enterX = crossingEast ? seamLo : seamHi;
						const unwrapped = crossingEast ? lx + 360 : lx - 360;
						const denom = unwrapped - prev[0];
						const frac = Math.abs(denom) < 1e-9 ? 0.5 : (exitX - prev[0]) / denom;
						const crossLat = prev[1] + frac * (lat - prev[1]);
						currPath.push([exitX, crossLat]);
						if (currPath.length >= 2) subpaths.push(currPath);
						currPath = [
							[enterX, crossLat],
							[lx, lat]
						];
					} else {
						currPath.push([lx, lat]);
					}
				}
				if (currPath.length >= 2) subpaths.push(currPath);

				for (const sub of subpaths) {
					let minX = Infinity;
					let maxX = -Infinity;
					for (const [lx] of sub) {
						if (lx < minX) minX = lx;
						if (lx > maxX) maxX = lx;
					}
					for (const shift of shifts) {
						if (maxX + shift < frame.minVisibleLng || minX + shift > frame.maxVisibleLng) continue;
						let d = '';
						for (let k = 0; k < sub.length; k++) {
							const [px, py] = frame.projectRaw(sub[k]![0] + shift, sub[k]![1]);
							d += `${k === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`;
						}
						if (d) out.push(d);
					}
				}
			}
		}
		return out;
	});

	interface ProjectedStop {
		item: StraightLinePlace;
		index: number;
		x: number;
		y: number;
		coarse: boolean;
		label: string;
		showLabel: boolean;
		labelAnchor: 'start' | 'end';
		labelDx: number;
	}

	const stops = $derived.by<ProjectedStop[]>(() => {
		if (!frame) return [];
		const projected = places.map((item, index) => {
			const [x, y] = frame.project(item.place.lng!, item.place.lat!);
			const label = shortPlace(item.place.canonicalName, 2) || item.place.canonicalName;
			const estW = Math.min(148, label.length * 6.2 + 8);
			return {
				item,
				index,
				x,
				y,
				coarse: isCoarsePrecision(item.place.precision),
				label,
				estW,
				showLabel: false,
				labelAnchor: 'start' as 'start' | 'end',
				labelDx: 10
			};
		});

		const placedLabels: Array<{ left: number; right: number; top: number; bottom: number }> = [];
		const overlaps = (box: { left: number; right: number; top: number; bottom: number }) =>
			placedLabels.some(
				(b) =>
					box.left < b.right + 4 &&
					box.right > b.left - 4 &&
					box.top < b.bottom + 2 &&
					box.bottom > b.top - 2
			);

		const makeBox = (x: number, y: number, estW: number, side: 'start' | 'end') =>
			side === 'end'
				? { left: x - estW - 10, right: x - 8, top: y - 9, bottom: y + 9 }
				: { left: x + 8, right: x + estW + 10, top: y - 9, bottom: y + 9 };

		// Prioritize start and end stops first so key endpoints never collide with intermediate stops
		const order: number[] = [];
		if (projected.length > 0) order.push(0);
		if (projected.length > 1) order.push(projected.length - 1);
		for (let i = 1; i < projected.length - 1; i++) order.push(i);

		for (const idx of order) {
			const s = projected[idx]!;
			const preferLeft = s.x + s.estW + 14 > W || (idx === projected.length - 1 && projected.length > 1 && s.x < projected[0]!.x);
			const primary: 'start' | 'end' = preferLeft ? 'end' : 'start';
			const fallback: 'start' | 'end' = preferLeft ? 'start' : 'end';

			const fitsInBounds = (box: { left: number; right: number }) =>
				box.left >= 6 && box.right <= W - 6;

			const primaryBox = makeBox(s.x, s.y, s.estW, primary);
			const fallbackBox = makeBox(s.x, s.y, s.estW, fallback);

			if (fitsInBounds(primaryBox) && !overlaps(primaryBox)) {
				s.showLabel = true;
				s.labelAnchor = primary;
				s.labelDx = primary === 'end' ? -10 : 10;
				placedLabels.push(primaryBox);
			} else if (fitsInBounds(fallbackBox) && !overlaps(fallbackBox)) {
				s.showLabel = true;
				s.labelAnchor = fallback;
				s.labelDx = fallback === 'end' ? -10 : 10;
				placedLabels.push(fallbackBox);
			}
		}

		return projected;
	});
</script>

<section class="line-map-card" bind:clientWidth={cardWidth} aria-label={t('tree.lines.mapHeading')}>
	<header class="line-map-head">
		<span class="kicker truncate">{t('tree.lines.mapHeading')}</span>
		{#if places.length > 0 && onSelectPlace}
			<button
				type="button"
				class="link line-map-atlas"
				onclick={() => onSelectPlace(places[0]!.place.id)}
			>
				{t('tree.lines.openInAtlas')}
				<Icon name="arrow-up-right" size={12} />
			</button>
		{/if}
	</header>

	{#if places.length === 0}
		<p class="line-map-empty">{t('tree.lines.noMappedPlaces')}</p>
	{:else}
		<svg
			class="line-map-svg"
			viewBox="0 0 {W} {H}"
			width={W}
			height={H}
			role="group"
			aria-label={t('tree.lines.mapHeading')}
		>
			<rect class="map-ocean" x="0" y="0" width={W} height={H} />
			{#each landPaths as d, i (i)}
				<path class="map-land" {d} />
			{/each}
			{#each routePaths as d, i (i)}
				<path class="map-route-casing" {d} />
				<path class="map-route" {d} />
			{/each}
			{#each stops as stop (stop.item.place.id)}
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<g
					class="map-stop"
					role="button"
					tabindex="0"
					aria-label="{stop.index + 1}. {stop.item.place.canonicalName}"
					onclick={() => onSelectPlace?.(stop.item.place.id)}
					onkeydown={(e) => {
						if (e.key === 'Enter' || e.key === ' ') {
							e.preventDefault();
							onSelectPlace?.(stop.item.place.id);
						}
					}}
				>
					<title>{stop.index + 1}. {stop.item.place.canonicalName}</title>
					<circle class="stop-hit" cx={stop.x} cy={stop.y} r="14" />
					<circle class="stop-focus" cx={stop.x} cy={stop.y} r="10" />
					{#if stop.coarse}
						<circle class="stop-ring" cx={stop.x} cy={stop.y} r="6.2" />
						<circle class="stop-core" cx={stop.x} cy={stop.y} r="2.2" />
					{:else}
						<circle
							class={['stop-dot', (stop.index === 0 || stop.index === stops.length - 1) && 'end']}
							cx={stop.x}
							cy={stop.y}
							r={stop.index === 0 || stop.index === stops.length - 1 ? 5.2 : 4}
						/>
					{/if}
					{#if stop.showLabel}
						<text
							class="stop-label"
							x={stop.x + stop.labelDx}
							y={stop.y}
							text-anchor={stop.labelAnchor}
							dominant-baseline="central"
						>{stop.label}</text>
					{/if}
				</g>
			{/each}
		</svg>
		<ol class="place-pills">
			{#each places as item, i (item.place.id)}
				<li>
					<button
						type="button"
						class="place-pill"
						onclick={() => onSelectPlace?.(item.place.id)}
					>
						<span class="pill-idx num">{i + 1}</span>
						<span class="truncate">{shortPlace(item.place.canonicalName, 2) || item.place.canonicalName}</span>
						{#if item.earliestYear !== undefined}
							<span class="pill-yr num">
								{item.earliestYear}{item.latestYear && item.latestYear !== item.earliestYear ? `–${item.latestYear}` : ''}
							</span>
						{/if}
					</button>
				</li>
			{/each}
		</ol>
	{/if}
</section>

<style>
	.line-map-card {
		flex: none;
		border: 1px solid var(--line);
		border-radius: var(--r-md);
		background: var(--surface);
		overflow: hidden;
	}
	.line-map-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 10px 14px;
		border-bottom: 1px solid var(--line);
	}
	.line-map-atlas {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 12px;
		white-space: nowrap;
	}
	.line-map-empty {
		padding: 20px 14px;
		font-size: 13px;
		color: var(--ink-3);
	}
	.line-map-svg {
		display: block;
		width: 100%;
		height: auto;
		background: var(--sunken);
	}
	.map-ocean {
		fill: var(--sunken);
	}
	.map-land {
		fill: color-mix(in oklch, var(--ink) 7%, var(--paper));
		stroke: var(--line-strong);
		stroke-width: 0.75;
		vector-effect: non-scaling-stroke;
	}
	.map-route-casing {
		fill: none;
		stroke: var(--paper);
		stroke-width: 4;
		stroke-linecap: round;
		stroke-linejoin: round;
		opacity: 0.75;
	}
	.map-route {
		fill: none;
		stroke: var(--accent);
		stroke-width: 1.75;
		stroke-linecap: round;
		stroke-linejoin: round;
		stroke-dasharray: 5 3;
	}
	.map-stop {
		cursor: pointer;
		outline: none;
	}
	.stop-hit {
		fill: transparent;
	}
	@media (pointer: coarse) {
		.stop-hit {
			r: 22;
		}
	}
	.stop-focus {
		fill: none;
		stroke: var(--accent);
		stroke-width: 2;
		opacity: 0;
		pointer-events: none;
	}
	.map-stop:focus-visible .stop-focus {
		opacity: 1;
	}
	.stop-dot {
		fill: var(--ink);
		stroke: var(--paper);
		stroke-width: 1.5;
	}
	.stop-dot.end {
		fill: var(--accent);
	}
	.stop-ring {
		fill: var(--paper);
		stroke: var(--accent);
		stroke-width: 1.6;
	}
	.stop-core {
		fill: var(--accent);
	}
	.stop-label {
		font-family: var(--font-sans);
		font-size: 11px;
		font-weight: 500;
		fill: var(--ink);
		paint-order: stroke;
		stroke: var(--paper);
		stroke-width: 3.2px;
		stroke-linejoin: round;
		pointer-events: none;
	}
	.place-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		padding: 10px 12px;
		border-top: 1px solid var(--line);
		background: var(--paper);
	}
	.place-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 240px;
		height: 26px;
		padding: 0 9px 0 5px;
		border: 1px solid var(--line);
		border-radius: 13px;
		background: var(--surface);
		font-size: 11.5px;
		color: var(--ink-2);
		transition-property: scale, border-color, color, background-color;
		transition-duration: 150ms;
		transition-timing-function: ease-out;
	}
	.place-pill:not(:disabled):active {
		scale: 0.96;
	}
	@media (hover: hover) and (pointer: fine) {
		.place-pill:hover {
			border-color: var(--accent);
			color: var(--ink);
		}
	}
	@media (pointer: coarse) {
		.place-pill {
			min-height: 44px;
			padding: 0 12px 0 9px;
			border-radius: 22px;
			font-size: 13px;
		}
	}
	.pill-idx {
		display: grid;
		place-items: center;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--sunken);
		font-size: 10px;
		color: var(--ink-2);
		flex: none;
	}
	.pill-yr {
		font-size: 10.5px;
		color: var(--ink-3);
		flex: none;
		white-space: nowrap;
	}
</style>
