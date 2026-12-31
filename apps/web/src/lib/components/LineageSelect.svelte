<script lang="ts">
	import type { LineageSide } from '$lib/engine';
	import { t } from '$lib/i18n/i18n.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';

	interface Props {
		allLabel?: string;
		ariaLabel?: string;
		class?: string;
		hideSides?: boolean;
	}

	let {
		allLabel,
		ariaLabel,
		class: className = '',
		hideSides = false
	}: Props = $props();

	const SIDE_PREFIX = '__found_side__:';
	const BRANCH_PREFIX = '__found_branch__:';

	function sideLabel(side: LineageSide): string {
		return side === 'paternal' ? t('lineage.paternal') : t('lineage.maternal');
	}

	const resolvedAllLabel = $derived(allLabel ?? t('lineage.allBranches'));
	const resolvedAriaLabel = $derived(ariaLabel ?? t('lineage.ariaLabel'));

	const sides = $derived(hideSides ? [] : archiveStore.availableSides);
	const branches = $derived(archiveStore.availableBranches);
	const hasAny = $derived(sides.length > 0 || branches.length > 0);
	const hasBothGroups = $derived(sides.length > 0 && branches.length > 0);

	const selectedValue = $derived(
		!hideSides && archiveStore.sideFilter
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
		aria-label={resolvedAriaLabel}
		value={selectedValue}
		onchange={(e) => onChange(e.currentTarget.value)}
	>
		<option value="">{resolvedAllLabel}</option>
		{#if hasBothGroups}
			<optgroup label={t('lineage.familySide')}>
				{#each sides as side (side)}
					<option value="{SIDE_PREFIX}{side}">{sideLabel(side)}</option>
				{/each}
			</optgroup>
			<optgroup label={t('lineage.branches')}>
				{#each branches as branch (branch)}
					<option value="{BRANCH_PREFIX}{branch}">{branch}</option>
				{/each}
			</optgroup>
		{:else if sides.length > 0}
			{#each sides as side (side)}
				<option value="{SIDE_PREFIX}{side}">{sideLabel(side)}</option>
			{/each}
		{:else}
			{#each branches as branch (branch)}
				<option value="{BRANCH_PREFIX}{branch}">{branch}</option>
			{/each}
		{/if}
	</select>
{/if}
