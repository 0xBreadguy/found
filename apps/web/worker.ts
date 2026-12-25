/**
 * Cloudflare Pages Advanced Mode entrypoint (`apps/web/build/_worker.js`).
 *
 * Exports ONLY `default` (required by Cloudflare `workerd` — non-handler named
 * exports throw at worker boot). Compiled by `apps/web/scripts/build-worker.ts`
 * with `--define:__FOUND_REQUIRES_GATE__=true|false`.
 */

import { createWorkerHandler } from "./functions/lib/worker-core";

declare const __FOUND_REQUIRES_GATE__: boolean;

// Keep the active gate marker embedded in the compiled worker ONLY when the
// build contains a `family-passcode` bundle, so `dist-scan.ts` can verify it.
const GATE_TOKEN = __FOUND_REQUIRES_GATE__ ? "__FOUND_REQUIRES_GATE_ACTIVE__" : "";
const REQUIRES_GATE = GATE_TOKEN.length > 0;

export default createWorkerHandler(REQUIRES_GATE);
