import type { AtlasDebugApi } from '$lib/engine/debug-hook';

declare global {
	interface Window {
		__ATLAS_DEBUG__?: AtlasDebugApi;
	}

	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
