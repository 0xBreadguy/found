<script lang="ts">
	import type { NodeConfidenceStrength } from '$lib/engine';
	import { tGrade } from '$lib/i18n/i18n.svelte';

	interface Props {
		conf: NodeConfidenceStrength;
		/** bars: meter only · label: + grade · score: + score & grade · full: + source counts */
		variant?: 'bars' | 'label' | 'score' | 'full';
		size?: 'sm' | 'md' | 'lg';
		class?: string;
	}

	let { conf, variant = 'label', size = 'md', class: className = '' }: Props = $props();

	const gradeLabel = $derived(tGrade(conf.epistemic));
	const summary = $derived(
		`${gradeLabel} — strength ${conf.bars} of 5, score ${conf.score}. ${conf.sourceCount} source${conf.sourceCount === 1 ? '' : 's'}, ${conf.mediaCount} evidence item${conf.mediaCount === 1 ? '' : 's'}${conf.hasContradictions ? ', has open contradictions' : ''}.`
	);
</script>

<span
	class="meter meter--{size} {className}"
	data-grade={conf.epistemic}
	data-bars={conf.bars}
	title={summary}
>
	<span class="bars" role="img" aria-label={summary}>
		{#each [1, 2, 3, 4, 5] as n (n)}
			<i class={[n <= conf.bars && 'on']}></i>
		{/each}
	</span>
	{#if variant === 'full' || variant === 'score'}
		<span class="score num">{conf.score}</span>
	{/if}
	{#if variant !== 'bars'}
		<span class="grade">{gradeLabel}</span>
	{/if}
	{#if variant === 'full'}
		<span class="counts num">
			{conf.sourceCount} src{#if conf.mediaCount > 0}&nbsp;· {conf.mediaCount} img{/if}
		</span>
	{/if}
	{#if (variant === 'full' || variant === 'score') && conf.hasContradictions}
		<span class="flag" title="Has recorded contradictions">≠</span>
	{/if}
</span>

<style>
	.meter {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
		vertical-align: middle;
		white-space: nowrap;
	}
	.bars {
		display: inline-flex;
		align-items: flex-end;
		gap: 2px;
		flex: none;
	}
	.bars i {
		display: block;
		width: 3px;
		height: 11px;
		border-radius: 0.5px;
		background: var(--line-strong);
	}
	.bars i.on {
		background: var(--ink);
	}
	/* Candidate and disputed never read as solid ink, whatever the bar count. */
	.meter[data-grade='candidate'] .bars i.on {
		background: transparent;
		box-shadow: inset 0 0 0 1px var(--ink);
	}
	.meter[data-grade='disputed'] .bars i.on {
		background: repeating-linear-gradient(
			-45deg,
			var(--ink) 0 1px,
			transparent 1px 2.5px
		);
		box-shadow: inset 0 0 0 0.5px var(--ink);
	}

	.meter--sm .bars i {
		width: 2.5px;
		height: 9px;
	}
	.meter--sm {
		gap: 6px;
	}
	.meter--lg .bars {
		gap: 3px;
	}
	.meter--lg .bars i {
		width: 5px;
		height: 20px;
		border-radius: 1px;
	}

	.score {
		font-size: 11.5px;
		font-weight: 500;
		color: var(--ink);
	}
	.grade {
		font-size: 12px;
		color: var(--ink-2);
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.meter--sm .grade {
		font-size: 11px;
	}
	.meter[data-grade='disputed'] .grade {
		text-decoration: line-through;
		text-decoration-color: var(--ink-3);
	}
	.counts {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.flag {
		font-family: var(--font-mono);
		font-size: 12px;
		line-height: 1;
		color: var(--accent);
	}
</style>
