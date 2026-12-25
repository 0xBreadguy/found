<script lang="ts">
	import AtlasMapCanvas from '$lib/components/AtlasMapCanvas.svelte';
	import {
		archiveStore,
		type ActiveView
	} from '$lib/stores/archive.svelte';
	import type { AtlasMapHandle, TreeDisplayNode, TreePerspective } from '$lib/engine';

	const VIEWS: Array<{ id: ActiveView; label: string }> = [
		{ id: 'overview', label: 'Overview' },
		{ id: 'tree', label: 'Tree' },
		{ id: 'map', label: 'Map' },
		{ id: 'timeline', label: 'Timeline' },
		{ id: 'stories', label: 'Stories' },
		{ id: 'mysteries', label: 'Mysteries' },
		{ id: 'evidence', label: 'Evidence' },
		{ id: 'ledger', label: 'Ledger' }
	];

	const TREE_MODES: Array<{ id: TreePerspective; label: string }> = [
		{ id: 'hourglass', label: 'Hourglass' },
		{ id: 'pedigree', label: 'Pedigree' },
		{ id: 'descendant', label: 'Descendant' },
		{ id: 'fan', label: 'Fan' },
		{ id: 'path', label: 'Relationship Path' }
	];

	let mapHandle: AtlasMapHandle | null = $state(null);
	let pmtilesStatus: string | null = $state(null);

	function handleFileChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		void archiveStore.loadLocalFile(file);
		input.value = '';
	}

	async function handlePmtilesChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file || !mapHandle) return;
		try {
			const res = await mapHandle.loadLocalPmtiles(file);
			pmtilesStatus = `Loaded ${res.name}`;
		} catch (err) {
			pmtilesStatus = err instanceof Error ? err.message : 'Failed to load PMTiles';
		}
		input.value = '';
	}

	function fanSlicePath(node: TreeDisplayNode): string {
		const fan = node.fan;
		if (!fan) return '';
		if (fan.innerRadius <= 0) {
			const r = fan.outerRadius;
			return `M 0 ${-r} A ${r} ${r} 0 1 1 0 ${r} A ${r} ${r} 0 1 1 0 ${-r} Z`;
		}
		const largeArc = fan.endAngle - fan.startAngle > Math.PI ? 1 : 0;
		const x1 = Math.cos(fan.startAngle) * fan.outerRadius;
		const y1 = Math.sin(fan.startAngle) * fan.outerRadius;
		const x2 = Math.cos(fan.endAngle) * fan.outerRadius;
		const y2 = Math.sin(fan.endAngle) * fan.outerRadius;
		const x3 = Math.cos(fan.endAngle) * fan.innerRadius;
		const y3 = Math.sin(fan.endAngle) * fan.innerRadius;
		const x4 = Math.cos(fan.startAngle) * fan.innerRadius;
		const y4 = Math.sin(fan.startAngle) * fan.innerRadius;
		return `M ${x1} ${y1} A ${fan.outerRadius} ${fan.outerRadius} 0 ${largeArc} 1 ${x2} ${y2} L ${x3} ${y3} A ${fan.innerRadius} ${fan.innerRadius} 0 ${largeArc} 0 ${x4} ${y4} Z`;
	}

	const treeViewBox = $derived.by(() => {
		const layout = archiveStore.treeLayout;
		if (!layout || layout.nodes.length === 0) return '0 0 800 500';
		const pad = 48;
		const b = layout.bounds;
		return `${b.minX - pad} ${b.minY - pad} ${Math.max(400, b.width + pad * 2)} ${Math.max(300, b.height + pad * 2)}`;
	});

	const resolvedEdges = $derived.by(() => {
		const layout = archiveStore.treeLayout;
		if (!layout) return [];
		const map = new Map<string, TreeDisplayNode>();
		for (const n of layout.nodes) map.set(n.occurrenceId, n);
		return layout.edges
			.map((edge) => {
				const from = map.get(edge.fromOccurrenceId);
				const to = map.get(edge.toOccurrenceId);
				if (!from || !to) return null;
				return {
					id: edge.id,
					kind: edge.kind,
					x1: from.x + from.width / 2,
					y1: from.y + from.height / 2,
					x2: to.x + to.width / 2,
					y2: to.y + to.height / 2
				};
			})
			.filter((e): e is NonNullable<typeof e> => e !== null);
	});
</script>

<div class="baseline-app">
	<header class="topbar">
		<div class="brand">
			<strong>{archiveStore.bundle?.title ?? 'Found'}</strong>
			<span class="badge">{archiveStore.sourceKind}</span>
			{#if archiveStore.sourceLabel}
				<span class="muted small">{archiveStore.sourceLabel}</span>
			{/if}
		</div>

		<div class="controls">
			<input
				type="search"
				placeholder="Search archive..."
				value={archiveStore.searchQuery}
				oninput={(e) => archiveStore.setSearchQuery(e.currentTarget.value)}
			/>
			<label class="file-btn">
				Open .json / .ged / .gdz
				<input type="file" accept=".json,.ged,.gdz,.zip" onchange={handleFileChange} hidden />
			</label>
			<button type="button" onclick={() => archiveStore.toggleTheme()}>
				{archiveStore.theme === 'light' ? 'Dark' : 'Light'}
			</button>
			<span class="badge muted">
				Intake: {archiveStore.intakeStatus.intakeEnabled ? 'Active' : 'Static'}
			</span>
		</div>
	</header>

	<nav class="tabs" aria-label="Archive views">
		{#each VIEWS as tab}
			<button
				type="button"
				class={archiveStore.activeView === tab.id ? 'active' : undefined}
				onclick={() => archiveStore.setView(tab.id)}
			>
				{tab.label}
			</button>
		{/each}
	</nav>

	{#if archiveStore.error}
		<div class="banner error">{archiveStore.error}</div>
	{/if}

	{#if archiveStore.warnings.length > 0}
		<div class="banner warn">{archiveStore.warnings.join(' · ')}</div>
	{/if}

	<div class="workspace">
		<main class="content">
			{#if archiveStore.loading}
				<p class="muted">Loading archive…</p>
			{:else if !archiveStore.bundle}
				<p class="muted">No archive loaded.</p>
			{:else if archiveStore.activeView === 'overview' && archiveStore.overview}
				<section class="panel">
					<h1>{archiveStore.overview.title}</h1>
					{#if archiveStore.overview.subtitle}
						<p class="muted">{archiveStore.overview.subtitle}</p>
					{/if}
					<div class="stat-grid">
						<div class="stat"><span>People</span><strong>{archiveStore.overview.totalPeople}</strong></div>
						<div class="stat"><span>Generations</span><strong>{archiveStore.overview.maxGeneration}</strong></div>
						<div class="stat"><span>Time Span</span><strong>{archiveStore.overview.centurySpanLabel}</strong></div>
						<div class="stat"><span>Countries</span><strong>{archiveStore.overview.countryCount}</strong></div>
						<div class="stat">
							<span>Verified / Documented</span>
							<strong>{Math.round(archiveStore.overview.verifiedRatio * 100)}%</strong>
						</div>
						<div class="stat"><span>Sources</span><strong>{archiveStore.overview.sourceCount}</strong></div>
						<div class="stat"><span>Open Mysteries</span><strong>{archiveStore.overview.mysteryCount}</strong></div>
						<div class="stat"><span>Corridors</span><strong>{archiveStore.overview.corridorCount}</strong></div>
					</div>
				</section>
			{:else if archiveStore.activeView === 'tree' && archiveStore.treeLayout}
				<section class="panel">
					<div class="subbar">
						<div class="btn-group">
							{#each TREE_MODES as m}
								<button
									type="button"
									class={archiveStore.treeMode === m.id ? 'active' : undefined}
									onclick={() => archiveStore.setTreeMode(m.id)}
								>
									{m.label}
								</button>
							{/each}
						</div>
						<label class="small">
							Root:
							<select
								value={archiveStore.perspectiveRootId}
								onchange={(e) => archiveStore.setPerspectiveRoot(e.currentTarget.value)}
							>
								{#each archiveStore.bundle.people as p}
									<option value={p.id}>{p.displayName}</option>
								{/each}
							</select>
						</label>
						{#if archiveStore.treeLayout.relationshipPath}
							<span class="badge">{archiveStore.treeLayout.relationshipPath.label}</span>
						{/if}
						<span class="muted small">
							{archiveStore.treeLayout.nodes.length} nodes · {archiveStore.treeLayout.repeatOccurrenceCount} repeat
						</span>
					</div>

					<div class="tree-stage">
						<svg viewBox={treeViewBox} class="tree-svg">
							{#if archiveStore.treeLayout.perspective === 'fan'}
								{#each archiveStore.treeLayout.nodes as node}
									<!-- svelte-ignore a11y_click_events_have_key_events -->
									<!-- svelte-ignore a11y_no_static_element_interactions -->
									<g class="tree-node" onclick={() => archiveStore.selectPerson(node.personId)}>
										<path
											d={fanSlicePath(node)}
											class={archiveStore.selectedPersonId === node.personId ? 'fan-slice selected' : 'fan-slice'}
										/>
										<text x={node.x} y={node.y} text-anchor="middle" dominant-baseline="middle" class="svg-label">
											{node.person.displayName.slice(0, 18)}
										</text>
									</g>
								{/each}
							{:else}
								{#each resolvedEdges as edge}
									<line
										x1={edge.x1}
										y1={edge.y1}
										x2={edge.x2}
										y2={edge.y2}
										class="tree-edge"
										stroke-dasharray={edge.kind === 'spouse' ? '4 4' : undefined}
									/>
								{/each}
								{#each archiveStore.treeLayout.nodes as node}
									<!-- svelte-ignore a11y_click_events_have_key_events -->
									<!-- svelte-ignore a11y_no_static_element_interactions -->
									<g class="tree-node" onclick={() => archiveStore.selectPerson(node.personId)}>
										<rect
											x={node.x}
											y={node.y}
											width={node.width}
											height={node.height}
											rx="6"
											class={archiveStore.selectedPersonId === node.personId ? 'node-box selected' : 'node-box'}
										/>
										<text x={node.x + 10} y={node.y + 28} class="svg-label">
											{node.person.displayName}
										</text>
										<text x={node.x + 10} y={node.y + 48} class="svg-sub">
											{node.person.birth?.raw ?? '?'} – {node.person.isLiving ? 'Living' : (node.person.death?.raw ?? '?')}
										</text>
									</g>
								{/each}
							{/if}
						</svg>
					</div>
				</section>
			{:else if archiveStore.activeView === 'map'}
				<section class="panel map-panel">
					<div class="subbar">
						<div class="btn-group">
							<button
								type="button"
								class={archiveStore.mapProjection === 'globe' ? 'active' : undefined}
								onclick={() => archiveStore.setMapProjection('globe')}
							>
								Globe
							</button>
							<button
								type="button"
								class={archiveStore.mapProjection === 'mercator' ? 'active' : undefined}
								onclick={() => archiveStore.setMapProjection('mercator')}
							>
								Mercator
							</button>
						</div>
						<button type="button" onclick={() => mapHandle?.fitToCorridors()}>Fit Corridors</button>
						<button type="button" onclick={() => mapHandle?.resetView()}>Reset Camera</button>
						<label class="file-btn">
							Load .pmtiles
							<input type="file" accept=".pmtiles" onchange={handlePmtilesChange} hidden />
						</label>
						{#if pmtilesStatus}<span class="muted small">{pmtilesStatus}</span>{/if}
					</div>
					<div class="map-frame">
						<AtlasMapCanvas
							bundle={archiveStore.bundle}
							theme={archiveStore.mapTheme}
							projection={archiveStore.mapProjection}
							focusPlace={archiveStore.selectedPlace}
							filters={{
								yearRange: archiveStore.yearRange,
								branch: archiveStore.branchFilter,
								epistemic: archiveStore.epistemicFilter,
								selectedPersonId: archiveStore.selectedPersonId,
								selectedPlaceId: archiveStore.selectedPlaceId
							}}
							onPlaceSelect={(id) => archiveStore.selectPlace(id)}
							onHandleReady={(h) => {
								mapHandle = h;
								archiveStore.registerMapHandle(h);
							}}
						/>
					</div>
					{#if archiveStore.corridors.length > 0}
						<div class="list-stack">
							{#each archiveStore.corridors.slice(0, 6) as c}
								<div class="row-card">
									<strong>{c.fromLabel} → {c.toLabel}</strong>
									<span class="muted small">{c.count} ancestors · {c.spanLabel} · {c.distanceKm} km</span>
								</div>
							{/each}
						</div>
					{/if}
				</section>
			{:else if archiveStore.activeView === 'timeline'}
				<section class="panel">
					<h2>Timeline ({archiveStore.timeline.totalCount} events)</h2>
					{#each archiveStore.timeline.centuries as century}
						<h3>{century.label} ({century.count})</h3>
						{#each century.decades as decade}
							<div class="decade">
								<strong>{decade.label}</strong>
								{#each decade.items as item}
									<div class="row-card">
										<span>{item.dateRaw} · <em>{item.kind}</em></span>
										<span>{item.description ?? item.people.map((p) => p.displayName).join(', ')}</span>
										{#if item.placeLabel}<span class="muted small">{item.placeLabel}</span>{/if}
									</div>
								{/each}
							</div>
						{/each}
					{/each}
				</section>
			{:else if archiveStore.activeView === 'stories' && archiveStore.storiesView}
				<section class="panel">
					<h2>Stories & Notable Figures</h2>
					<div class="list-stack">
						{#each archiveStore.storiesView.allStories as story}
							<article class="row-card col">
								<div class="row-head">
									<strong>{story.title}</strong>
									<span class="badge">{story.tag}</span>
								</div>
								<p class="muted small">{story.era} · {story.region}</p>
								<p>{story.summary}</p>
							</article>
						{/each}
					</div>
				</section>
			{:else if archiveStore.activeView === 'mysteries' && archiveStore.mysteriesView}
				<section class="panel">
					<h2>Open Mysteries ({archiveStore.mysteriesView.all.length})</h2>
					<div class="list-stack">
						{#each archiveStore.mysteriesView.all as m}
							<article class="row-card col">
								<div class="row-head">
									<button type="button" class="link-btn" onclick={() => archiveStore.selectPerson(m.personId)}>
										{m.personName}
									</button>
									<span class="badge">{m.priority}</span>
								</div>
								<p>{m.prompt}</p>
								<p class="muted small">What would unlock this: {m.whatWouldUnlock}</p>
							</article>
						{/each}
					</div>
				</section>
			{:else if archiveStore.activeView === 'evidence' && archiveStore.evidenceView}
				<section class="panel">
					<h2>Evidence & Sources ({archiveStore.evidenceView.sources.length} sources · {archiveStore.evidenceView.media.length} media)</h2>
					<div class="list-stack">
						{#each archiveStore.evidenceView.sources as s}
							<div class="row-card col">
								<div class="row-head">
									<strong>{s.title}</strong>
									<span class="badge">{s.tier}</span>
								</div>
								<span class="muted small">{s.citation}</span>
							</div>
						{/each}
					</div>
				</section>
			{:else if archiveStore.activeView === 'ledger'}
				<section class="panel">
					<h2>Research Ledger ({archiveStore.ledgerRows.length})</h2>
					<div class="table-wrap">
						<table>
							<thead>
								<tr>
									<th><button type="button" onclick={() => archiveStore.setLedgerSort('displayName')}>Name</button></th>
									<th><button type="button" onclick={() => archiveStore.setLedgerSort('generation')}>Gen</button></th>
									<th><button type="button" onclick={() => archiveStore.setLedgerSort('birthYear')}>Birth</button></th>
									<th><button type="button" onclick={() => archiveStore.setLedgerSort('deathYear')}>Death</button></th>
									<th><button type="button" onclick={() => archiveStore.setLedgerSort('epistemic')}>Grade</button></th>
									<th><button type="button" onclick={() => archiveStore.setLedgerSort('sourceCount')}>Sources</button></th>
								</tr>
							</thead>
							<tbody>
								{#each archiveStore.ledgerRows as row}
									<tr
										class={archiveStore.selectedPersonId === row.id ? 'selected' : undefined}
										onclick={() => archiveStore.selectPerson(row.id)}
									>
										<td>{row.displayName}</td>
										<td>{row.generation ?? '—'}</td>
										<td>{row.birthRaw}</td>
										<td>{row.deathRaw}</td>
										<td>{row.epistemic}</td>
										<td>{row.sourceCount}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				</section>
			{/if}
		</main>

		{#if archiveStore.selectedPersonProfile}
			<aside class="inspector">
				<div class="row-head">
					<h3>{archiveStore.selectedPersonProfile.person.displayName}</h3>
					<button type="button" onclick={() => archiveStore.selectPerson(null)}>Close</button>
				</div>
				{#if archiveStore.relationshipPath?.found}
					<p class="badge">{archiveStore.relationshipPath.label}</p>
				{/if}
				<p class="muted small">
					Gen {archiveStore.selectedPersonProfile.person.generation ?? '?'} · {archiveStore.selectedPersonProfile.person.epistemic} · {archiveStore.selectedPersonProfile.person.researchStatus}
				</p>
				{#if archiveStore.selectedPersonProfile.person.summary}
					<p>{archiveStore.selectedPersonProfile.person.summary}</p>
				{/if}
				<div class="btn-group">
					<button type="button" onclick={() => archiveStore.setPerspectiveRoot(archiveStore.selectedPersonProfile!.person.id)}>
						Set as Tree Root
					</button>
					<button type="button" onclick={() => archiveStore.setPathTarget(archiveStore.selectedPersonProfile!.person.id)}>
						Show Path from Root
					</button>
				</div>
				<p class="muted small">
					Birth: {archiveStore.selectedPersonProfile.person.birth?.raw ?? '—'} {archiveStore.selectedPersonProfile.birthPlace ? `(${archiveStore.selectedPersonProfile.birthPlace.canonicalName})` : ''}
				</p>
				<p class="muted small">
					Death: {archiveStore.selectedPersonProfile.person.isLiving ? 'Living' : (archiveStore.selectedPersonProfile.person.death?.raw ?? '—')} {archiveStore.selectedPersonProfile.deathPlace ? `(${archiveStore.selectedPersonProfile.deathPlace.canonicalName})` : ''}
				</p>
				<p class="muted small">Sources: {archiveStore.selectedPersonProfile.sources.length} · Events: {archiveStore.selectedPersonProfile.events.length}</p>
			</aside>
		{/if}
	</div>
</div>

<style>
	.baseline-app {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
	}
	.topbar, .tabs, .subbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		padding: 0.75rem 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
	}
	.topbar { justify-content: space-between; }
	.brand, .controls, .btn-group { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
	.workspace {
		display: grid;
		grid-template-columns: 1fr auto;
		flex: 1;
	}
	.content { padding: 1rem; min-width: 0; }
	.inspector {
		width: 320px;
		padding: 1rem;
		border-left: 1px solid var(--border);
		background: var(--surface);
	}
	.panel {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 1rem;
	}
	.stat-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
		gap: 0.75rem;
		margin-top: 1rem;
	}
	.stat {
		padding: 0.75rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}
	.stat span { font-size: 0.75rem; color: var(--muted); }
	.stat strong { font-size: 1.15rem; }
	.tree-stage {
		width: 100%;
		height: 520px;
		overflow: auto;
		border: 1px solid var(--border);
		border-radius: 6px;
		margin-top: 0.75rem;
	}
	.tree-svg { width: 100%; height: 100%; display: block; }
	.tree-edge { stroke: var(--muted); stroke-width: 1.5; opacity: 0.6; }
	.node-box, .fan-slice { fill: var(--bg); stroke: var(--border); stroke-width: 1.5; cursor: pointer; }
	.node-box.selected, .fan-slice.selected { stroke: var(--accent); stroke-width: 2.5; }
	.svg-label { fill: var(--fg); font-size: 12px; font-weight: 600; pointer-events: none; }
	.svg-sub { fill: var(--muted); font-size: 10px; pointer-events: none; }
	.map-frame { height: 500px; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; margin: 0.75rem 0; }
	.list-stack { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.75rem; }
	.row-card {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: 6px;
	}
	.row-card.col { flex-direction: column; }
	.row-head { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
	.table-wrap { overflow-x: auto; }
	table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
	th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid var(--border); }
	tbody tr { cursor: pointer; }
	tbody tr.selected { background: rgba(180, 83, 9, 0.1); }
	button, .file-btn, select, input[type='search'] {
		font: inherit;
		font-size: 0.85rem;
		padding: 0.35rem 0.65rem;
		border: 1px solid var(--border);
		border-radius: 5px;
		background: var(--bg);
		color: var(--fg);
		cursor: pointer;
	}
	button.active { background: var(--fg); color: var(--bg); border-color: var(--fg); }
	.link-btn { border: none; background: transparent; padding: 0; font-weight: 600; text-decoration: underline; }
	.badge { font-size: 0.75rem; padding: 0.15rem 0.45rem; border: 1px solid var(--border); border-radius: 999px; }
	.muted { color: var(--muted); }
	.small { font-size: 0.8rem; }
	.banner { padding: 0.5rem 1rem; font-size: 0.85rem; }
	.banner.error { background: #7f1d1d; color: #fff; }
	.banner.warn { background: rgba(180, 83, 9, 0.14); }
</style>
