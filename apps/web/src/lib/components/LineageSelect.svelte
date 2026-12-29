<script lang="ts">
	import type { LineageSide } from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';

	interface Props {
		allLabel?: string;
		ariaLabel?: string;
		class?: string;
	}

	let { allLabel = 'All branches', ariaLabel = 'Lineage or branch', class: className = '' }: Props =
		$props();

	const SIDE_PREFIX = '__found_side__:';
	const BRANCH_PREFIX = '__found_branch__:';

	const SIDE_LABEL: Record<LineageSide, string> = {
		paternal: 'Father’s side (Paternal)',
		maternal: 'Mother’s side (Maternal)'
	};

	const sides = $derived(archiveStore.availableSides);
	const branches = $derived(archiveStore.availableBranches);
	const hasAny = $derived(sides.length > 0 || branches.length > 0);
	const hasBothGroups = $derived(sides.length > 0 && branches.length > 0);

	const selectedValue = $derived(
		archiveStore.sideFilter
			? `${SIDE_PREFIX}${archiveStore.sideFilter}`
			: archiveStore.branchFilter
				? `${BRANCH_PREFIX}${archiveStore.branchFilter}`
				: ''
	);

	function onChange(value: string) {
		if (!value) {
			archiveStore.setSideFilter(null);
			archiveStore.setBranchFilter(null);
			return;
		}
		if (value.startsWith(SIDE_PREFIX)) {
			const side = value.slice(SIDE_PREFIX.length);
			if (side === 'paternal' || side === 'maternal') {
				archiveStore.setSideFilter(side);
			}
			return;
		}
		if (value.startsWith(BRANCH_PREFIX)) {
			archiveStore.setBranchFilter(value.slice(BRANCH_PREFIX.length) || null);
		}
	}
</script>

{#if hasAny}
	<select
		class={['select', className]}
		aria-label={ariaLabel}
		value={selectedValue}
		onchange={(e) => onChange(e.currentTarget.value)}
	>
		<option value="">{allLabel}</option>
		{#if hasBothGroups}
			<optgroup label="Family side">
				{#each sides as side (side)}
					<option value="{SIDE_PREFIX}{side}">{SIDE_LABEL[side]}</option>
				{/each}
			</optgroup>
			<optgroup label="Branches">
				{#each branches as branch (branch)}
					<option value="{BRANCH_PREFIX}{branch}">{branch}</option>
				{/each}
			</optgroup>
		{:else if sides.length > 0}
			{#each sides as side (side)}
				<option value="{SIDE_PREFIX}{side}">{SIDE_LABEL[side]}</option>
			{/each}
		{:else}
			{#each branches as branch (branch)}
				<option value="{BRANCH_PREFIX}{branch}">{branch}</option>
			{/each}
		{/if}
	</select>
{/if}
