# AGENTS.md

Instructions for coding agents and contributors working in the Found repository.

## Architecture & package boundaries

Found is a Bun workspace monorepo with strict isolation between private research data and published output:

| Package | Role & boundary |
|---|---|
| `packages/core` (`@found/core`) | Zero runtime dependencies and zero Node/DOM I/O globals (`lib: ["ES2023"]`, `types: []`). Owns versioned schemas (`SCHEMA_VERSION` with `SchemaDowngradeError` downgrade refusal), `PrivateArchive` to `PublishedBundle` whitelist projection (`privacy.ts`), PII detection (`pii.ts`), GEDCOM 5.5.1/7.0 parser (`gedcom.ts`), genealogy snapshot adapter (`genealogy-adapter.ts`), fuzzy date parsing (`dates.ts`), chronology/cycle auditing (`audit.ts`), place resolution (`places.ts`), and the fictional demo generator (`demo-dataset.ts`). |
| `packages/cli` (`@found/cli`) | Zero npm dependencies (`node:*` built-ins + `@found/core`). Entry point `packages/cli/src/cli.ts` implements `import-genealogy`, `import-gedcom`, `audit`, `review-deceased`, `export`, `intake pull`, `demo`, and `seal-csp`, plus JPEG/PNG metadata stripping (`src/lib/evidence.ts`). Its `typecheck` script also typechecks `apps/web/functions/tsconfig.json`. |
| `packages/oracle-moonbit` (`found/oracle`) | Clean-room MoonBit implementation of the living-status (`src/living.mbt`) and chronology (`src/chronology.mbt`) kernels. Shares zero code with `@found/core`. If differential verification finds a disagreement, resolve it from `packages/oracle-moonbit/README.md`; never copy `@found/core` behavior into the oracle just to make tests pass. |
| `packages/verify` (`@found/verify`) | Runs three gates via `src/run-all.ts`: the Spock publish-lifecycle verifier (`src/spock-verifier.ts`, mirroring `specs/publish-lifecycle.spk`; update both together), the N-version MoonBit differential check (`src/n-version-oracle.ts`), and the canary + built-site scanner (`src/canary-scan.ts`, `src/dist-scan.ts`). |
| `apps/web` (`@found/web`) | Svelte 5 static SPA (`adapter-static`, `fallback: 'index.html'`) with headless engines in `src/lib/engine/`, reactive store in `src/lib/stores/archive.svelte.ts`, self-hosted SIL OFL fonts, offline MapLibre v5 atlas, Web Worker file loader (`parse.worker.ts`), and Cloudflare Pages Functions (`functions/`). See `apps/web/DESIGN_CONTRACT.md` for visual tokens and store/engine contracts. |

## Non-negotiable invariants

- Keep all local family research inputs, exports, intake pulls, and family previews under `.local-data/` (gitignored), or gitignored `apps/web/static/family/` during gated deploys. Never commit real family names, personal scans, secrets, or Cloudflare account/KV/R2 IDs, and never bake private data into `apps/web/static/` or `apps/web/build/` on public branches.
- Construct public output strictly through `projectToPublicBundle()`. Never weaken the 110-year living-person presumption, biological child-year inference, `RESN` GEDCOM privacy handling, `ReviewedText` content-hash verification, or PII fail-closed checks.
- Preserve the strict CSP in `apps/web/static/_headers` (`default-src 'self'`; `connect-src 'self'`). Do not add third-party font links, external map tile URLs, analytics, or `'unsafe-inline'` scripts. Every web build runs `seal-csp` to pin exact inline SvelteKit bootstrap script hashes.
- Keep `data/demo/published-bundle.json` and `apps/web/static/demo/published-bundle.json` byte-identical and strictly fictional (regenerate via `bun run packages/cli/src/cli.ts demo`).
- Keep TypeScript strict with zero `@ts-ignore`, `@ts-expect-error`, or `any` suppressions, and preserve SPA deep-link routing for `/p/<id>`, `#/p/<id>`, and `?person=<id>`.

## Verification commands

Run these before committing any change; all must exit `0`:

```bash
bun install --frozen-lockfile
bun run verify:all                                            # typecheck, unit tests, moon test, Spock lifecycle, MoonBit oracle, canary bundles
bun run build                                                 # @found/core build + @found/web build + seal-csp
bun run packages/verify/src/canary-scan.ts --dist=apps/web/build  # built site leak, source map, family-bundle & CSP gate
```

## Runtime inspection (web UI)

When verifying `apps/web` in a browser or headless runner, `archiveStore.initialize()` registers `window.__ATLAS_DEBUG__.getSnapshot()`, returning active view, data source, bundle stats, visible tree node counts, filters, and live MapLibre camera/feature state. Local dev (`bun run dev`) automatically serves `.local-data/local-preview/published-bundle.json` at `/local-preview/published-bundle.json` when present.
