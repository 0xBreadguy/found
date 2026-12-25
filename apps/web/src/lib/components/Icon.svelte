<script lang="ts" module>
	/**
	 * One icon set, one stroke. Every glyph is drawn on a 24-unit grid and
	 * rendered with a non-scaling 1.5px `currentColor` stroke, so state changes
	 * are pure CSS colour and the weight never drifts with size.
	 */
	const PATHS = {
		search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.2 15.2 20 20',
		close: 'M6 6l12 12M18 6 6 18',
		check: 'M5 12.5l4.5 4.5L19 7.5',
		plus: 'M12 5v14M5 12h14',
		minus: 'M5 12h14',
		'chevron-right': 'M9.5 5.5 16 12l-6.5 6.5',
		'chevron-left': 'M14.5 5.5 8 12l6.5 6.5',
		'chevron-down': 'M5.5 9.5 12 16l6.5-6.5',
		'chevron-up': 'M5.5 14.5 12 8l6.5 6.5',
		'arrow-right': 'M4.5 12h15M13.5 6l6 6-6 6',
		'arrow-up-right': 'M7 17 17 7M8.5 7H17v8.5',
		'arrow-up': 'M12 19.5v-15M6 10.5l6-6 6 6',
		'arrow-down': 'M12 4.5v15M6 13.5l6 6 6-6',
		sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M5.3 18.7l1.5-1.5M17.2 6.8l1.5-1.5',
		moon: 'M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2Z',
		index: 'M4.5 5.5h15M4.5 10h9M4.5 14.5h15M4.5 19h6',
		tree: 'M4 5.5h5v4H4zM4 14.5h5v4H4zM15 10h5v4h-5zM9 7.5h3v9H9M12 12h3',
		globe: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM3.5 12h17M12 3.5c2.6 2.4 3.9 5.2 3.9 8.5s-1.3 6.1-3.9 8.5c-2.6-2.4-3.9-5.2-3.9-8.5S9.4 5.9 12 3.5Z',
		flat: 'M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2ZM9 4.5v13M15 6.5v13',
		clock: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM12 7.5V12l3 2',
		book: 'M4.5 5.2c2.6-.7 5-.4 7.5 1.1 2.5-1.5 4.9-1.8 7.5-1.1v13.3c-2.6-.7-5-.4-7.5 1.1-2.5-1.5-4.9-1.8-7.5-1.1ZM12 6.3v13.3',
		help: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM9.6 9.6a2.5 2.5 0 1 1 3.6 2.2c-.8.5-1.2 1-1.2 2M12 16.6v.2',
		image: 'M4.5 5.5h15v13h-15zM4.5 15.5l4-4 3.5 3.5 2.5-2.5 5 5M15 9.2v.1',
		table: 'M4.5 5.5h15v13h-15zM4.5 10h15M4.5 14.3h15M9.5 10v8.5',
		upload: 'M12 15.5v-11M7.5 8.5 12 4l4.5 4.5M5 15.5v3.5h14v-3.5',
		download: 'M12 4.5v11M7.5 11 12 15.5 16.5 11M5 15.5v3.5h14v-3.5',
		folder: 'M4 7.5V18.5h16V8.5h-7.5l-2-2.5H4Z',
		file: 'M7 3.5h7l4 4v13H7ZM14 3.5v4h4M9.8 12.5h4.4M9.8 16h4.4',
		flag: 'M6 20.5v-16M6 5.5c4-1.8 6 1.8 11 0v8c-5 1.8-7-1.8-11 0',
		'user-plus': 'M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3.5 19.5c.5-3.2 3-5 6.5-5 1.7 0 3.2.4 4.3 1.2M18 13.5v6M15 16.5h6',
		target: 'M12 19.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15ZM12 14.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4ZM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3',
		route: 'M6 8.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM18 19.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM6 8.5v4.5a3 3 0 0 0 3 3h3.5a3 3 0 0 1 3 3M8 6.5h5.5a3 3 0 0 1 3 3v6',
		fit: 'M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15',
		filter: 'M4 6h16M7 12h10M10 18h4',
		lock: 'M6.5 10.5h11v9h-11ZM8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5',
		shield: 'M12 3.5 19 6v5.5c0 4.3-2.8 7.2-7 9-4.2-1.8-7-4.7-7-9V6ZM9 12l2.2 2.2L15 10.3',
		external: 'M13.5 5H19v5.5M19 5l-8 8M10 6.5H5V19h12.5v-5',
		more: 'M5.5 12v.1M12 12v.1M18.5 12v.1',
		swap: 'M5 8.5h14M15.5 5 19 8.5 15.5 12M19 15.5H5M8.5 12 5 15.5 8.5 19',
		rotate: 'M19.5 12a7.5 7.5 0 1 1-2.4-5.5M19.5 4.5v4.2h-4.2',
		pin: 'M12 21c4-4.6 6-7.9 6-10.5a6 6 0 1 0-12 0C6 13.1 8 16.4 12 21ZM12 12.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
		layers: 'M12 4 20 8.5 12 13 4 8.5ZM4 12.5 12 17l8-4.5M4 16.5 12 21l8-4.5',
		zoom: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.2 15.2 20 20M10.5 8v5M8 10.5h5',
		star: 'M12 4 14.3 9.3 20 9.9l-4.3 3.8 1.3 5.6L12 16.3 7 19.3l1.3-5.6L4 9.9l5.7-.6Z',
		repeat: 'M17 4.5 20 7.5 17 10.5M20 7.5H8a4 4 0 0 0-4 4M7 19.5 4 16.5 7 13.5M4 16.5h12a4 4 0 0 0 4-4',
		home: 'M4.5 11 12 4.5 19.5 11v8.5h-5v-5.5h-5v5.5h-5Z',
		hourglass: 'M7 4h10M7 20h10M8 4c0 4 4 5 4 8s-4 4-4 8M16 4c0 4-4 5-4 8s4 4 4 8',
		fan: 'M3.5 17a8.5 8.5 0 0 1 17 0ZM8 17a4 4 0 0 1 8 0M12 8.5V13M6 11l3.2 3.2M18 11l-3.2 3.2',
		users: 'M9 11.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM3.5 19c.4-2.8 2.5-4.5 5.5-4.5s5.1 1.7 5.5 4.5M15.5 5.3a3.2 3.2 0 0 1 0 6M17 14.8c2 .500 3.2 2 3.5 4.2',
		quote: 'M5 17.5c2.5-1 3.8-3 3.8-6V7H5v4.5h3.8M13.5 17.5c2.5-1 3.8-3 3.8-6V7h-3.8v4.5h3.8',
		info: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM12 11v5.5M12 7.7v.2',
		list: 'M8.5 6.5h11M8.5 12h11M8.5 17.5h11M4.5 6.5v.1M4.5 12v.1M4.5 17.5v.1',
		grid: 'M4.5 4.5h6.5v6.5H4.5zM13 4.5h6.5v6.5H13zM4.5 13h6.5v6.5H4.5zM13 13h6.5v6.5H13z',
		compass: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM15.5 8.5l-2 5-5 2 2-5Z',
		play: 'M8.5 5.5v13L19 12Z',
		pause: 'M8.75 5.5v13M15.25 5.5v13',
		spinner: 'M12 3.5a8.5 8.5 0 1 1-8.5 8.5'
	} as const;

	export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
	interface Props {
		name: IconName;
		size?: number;
		class?: string;
		spin?: boolean;
	}

	let { name, size = 16, class: className = '', spin = false }: Props = $props();
</script>

<svg
	class={['icon', className, spin && 'spin']}
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="1.5"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	focusable="false"
>
	<path d={PATHS[name]} vector-effect="non-scaling-stroke" />
</svg>

<style>
	.icon {
		flex: none;
		display: block;
	}
	.spin {
		animation: spin 0.9s linear infinite;
	}
</style>
