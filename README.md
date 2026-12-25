<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/hero-light.svg">
  <img alt="Found: privacy-by-construction family archive engine" src="assets/hero-light.svg" width="100%">
</picture>

<!-- Launch demo video or still frames can be embedded directly below this hero. -->

# Found

![License: MIT](https://img.shields.io/badge/license-MIT-1D549F?style=flat-square)
![Runtime: Bun + Svelte 5](https://img.shields.io/badge/stack-Bun%20%2B%20Svelte%205-262B35?style=flat-square)
![Verification: MoonBit + Spock](https://img.shields.io/badge/verified-MoonBit%20%2B%20Spock-262B35?style=flat-square)
![Deploy: Cloudflare Pages](https://img.shields.io/badge/deploy-Cloudflare%20Pages-262B35?style=flat-square)

**A portable, privacy-by-construction family archive engine and research viewer.**

Drop a GEDCOM file in your browser with zero uploads, or self-host a passcode-gated family archive on Cloudflare Pages where living relatives stay protected by construction. Every privacy and chronology rule is cross-checked against an independent MoonBit oracle, a Spock lifecycle model checker, and a post-build canary scanner.

[How it works](#how-it-works) · [Try in your browser](#1-zero-install-browser-mode) · [Self-host on Cloudflare Pages](#2-self-host-on-cloudflare-pages) · [CLI workflow](#3-cli-workflow) · [Research playbook](docs/research-playbook.md)

---

## Why Found exists

Genealogy tools tend to split into two bad choices: proprietary cloud trees that lock up your family's data, or raw GEDCOM dumps that nobody in your family can read. Worse, publishing family history carries real risk. One unredacted living relative, one unstripped photo with GPS EXIF metadata, or one careless edit to a reviewed note can leak private information onto the public web.

Found separates **private research** from **published output** at the schema level, then makes the published archive a calm, fast reading instrument your family can actually use.

### Eight connected research views

Every archive opens into an editorial monograph built on two visual channels: **archival ink density** shows how well-proven a claim is, and **cyanotype blue** marks historical significance and active selection.

- **Index (Lifespan Horizon):** Every dated ancestor drawn as a horizontal hairline on a shared chronological axis, paired with evidence strength, significance tiers, top migration corridors, and urgent open mysteries.
- **Tree:** Pedigree, hourglass, descendant, fan chart, and kinship path views with automatic pedigree-collapse handling (shared ancestors appear cleanly without infinite loops) and English relationship labels.
- **Atlas:** A 100% offline MapLibre v5 globe and Mercator map rendered from bundled land geometry and procedural graticules. Plots calibrated uncertainty halos and directional great-circle migration arcs with zero third-party tile requests (plus optional local `.pmtiles` overlay).
- **Timeline, Stories, Mysteries, Evidence & Ledger:** Century-grouped life events, curated narratives, brick-wall research tickets, a metadata-stripped document lightbox, and a filterable, sortable research ledger.

---

## How it works

### Privacy by construction

1. **Strict two-schema boundary:** Local work lives in a `PrivateArchive`. Publishing passes through `projectToPublicBundle()` using an approved-fields-only whitelist to produce a branded `PublishedBundle`. Private notes, SSNs, raw research dumps, and unreviewed text never have a path into the output type.
2. **110-year living-person presumption:** Anyone marked `living`, anyone without documented death proof born within the last 110 years (including conservative bounds inferred from biological children's birth years), and any GEDCOM record marked `RESN privacy` or `RESN confidential` is redacted by default.
3. **Content-hashed review gates:** Deceased narratives and captions must carry a `ReviewedText` hash (`found review-deceased`). Editing a single character invalidates the hash and fails closed on export.
4. **Metadata stripping & strict CSP:** `found import-genealogy --copy-evidence` strips EXIF, XMP, IPTC, and trailing bytes from JPEGs and PNGs (preserving only orientation when needed) and copies media for provably deceased people only. Production builds run `found seal-csp`, sealing exact SHA-256 inline script hashes into `_headers` under `default-src 'self'` and `connect-src 'self'`.

### Independent formal verification

Found does not rely on unit tests alone for privacy and chronology:

- **MoonBit N-version oracle (`packages/oracle-moonbit`):** A clean-room second implementation of the living-status and chronology rules that shares zero code with TypeScript. `bun run verify:oracle` runs thousands of differential cases through both implementations and fails on any single disagreement.
- **Spock lifecycle model checker (`packages/verify/specs/publish-lifecycle.spk`):** Exhaustively explores every reachable state of the `proposed -> cited -> reviewed -> publishable -> published` state machine (including edits and newly discovered living mentions after publication) and runs five negative mutation tests to prove every invariant holds for real reasons.
- **Canary & dist scanner (`packages/verify/src/canary-scan.ts`):** Plants private sentinels (names, notes, SSNs, emails, phones, street addresses) in every field of an archive, verifies none survive projection, and scans the entire built `apps/web/build/` directory for leaks, source maps, missing CSP, or accidental `family-passcode` bundles.

---

## Quickstart

### 1. Zero-install browser mode

Run the viewer locally (or open any deployed static Found site) and drag a `.ged`, `.gdz` (GEDZIP with photos), or `.json` file directly onto the page:

```bash
git clone https://github.com/0xBreadguy/found.git
cd found
bun install --frozen-lockfile
bun run dev
```

Your file is parsed inside a client-side Web Worker with zero network uploads. Living people are redacted before anything renders on screen, and you can optionally keep a copy in your browser's Origin Private File System (OPFS) so it stays on your device across reloads.

### 2. Self-host on Cloudflare Pages

Found ships with Cloudflare Pages Functions under `apps/web/functions/` supporting two deployment modes:

#### Public static mode (default)

Deploy `apps/web/build` with no secrets configured. Visitors see your public `public-strict` bundle (or the bundled fictional Harrow-Lindholm demo archive) with no passcode gate and offline JSON receipt exports for suggestions.

```bash
bun run build
bun run packages/verify/src/canary-scan.ts --dist=apps/web/build
cd apps/web && wrangler pages deploy
```

#### Passcode-gated family mode with quarantined intake

When sharing a family archive that includes consenting living relatives or accepting photo uploads, disputes, and ancestor suggestions from relatives:

1. Export a `family-passcode` bundle to `apps/web/static/family/published-bundle.json` (gitignored so real family data never enters git).
2. Set `ARCHIVE_MODE = "family-passcode"` in `apps/web/wrangler.toml` (or Cloudflare Pages environment variables). The middleware fails closed with HTTP `503` if `ARCHIVE_MODE` is non-public and `FAMILY_PASSCODE` is unset.
3. Configure secrets in Cloudflare Pages (see [`.env.example`](.env.example)):

```bash
wrangler pages secret put FAMILY_PASSCODE      # Shared family passcode
wrangler pages secret put FAMILY_INVITE_TOKEN  # Rotatable ?invite= link token
wrangler pages secret put SESSION_SECRET       # openssl rand -base64 32
wrangler pages secret put OWNER_PULL_TOKEN     # openssl rand -base64 32
```

4. Bind either an R2 bucket (`INTAKE_BUCKET`, recommended) or a KV namespace (`INTAKE_KV`, automatic fallback when R2 is not enabled) in `apps/web/wrangler.toml`. Nothing in intake storage is ever served back to visitors.
5. Build, verify with `--allow-family-bundle`, and deploy:

```bash
bun run build
bun run packages/verify/src/canary-scan.ts --dist=apps/web/build --allow-family-bundle
cd apps/web && wrangler pages deploy
```

6. Pull relatives' quarantined submissions down to your local machine for offline review:

```bash
FOUND_OWNER_TOKEN="<your-owner-pull-token>" \
  bun run packages/cli/src/cli.ts intake pull \
  --endpoint=https://your-archive.pages.dev \
  --out=.local-data/intake \
  --ack
```

### 3. CLI workflow

Run the zero-dependency CLI via `bun run packages/cli/src/cli.ts <command>` (all private inputs and exports belong under `.local-data/`, which is gitignored):

```bash
# 1. Import from GEDCOM 5.5.1 / 7.0 or a structured research snapshot
bun run packages/cli/src/cli.ts import-gedcom \
  --input=.local-data/tree.ged \
  --out=.local-data/private-archive.json \
  --title="My Family Archive"

bun run packages/cli/src/cli.ts import-genealogy \
  --source=.local-data/research \
  --out=.local-data/private-archive.json \
  --copy-evidence=.local-data/local-preview/evidence

# 2. Audit for cycles, dangling references, and impossible chronology
bun run packages/cli/src/cli.ts audit --input=.local-data/private-archive.json

# 3. Scrub PII and stamp ReviewedText hashes on provably deceased records
bun run packages/cli/src/cli.ts review-deceased \
  --input=.local-data/private-archive.json \
  --out=.local-data/reviewed-archive.json \
  --reviewer="Your Name"

# 4. Project and export a privacy-verified PublishedBundle
bun run packages/cli/src/cli.ts export \
  --input=.local-data/reviewed-archive.json \
  --out=.local-data/local-preview/published-bundle.json \
  --mode=public-strict

# 5. Generate the fictional demo bundle or seal CSP hashes on a build
bun run packages/cli/src/cli.ts demo --out=data/demo/published-bundle.json
bun run packages/cli/src/cli.ts seal-csp --build=apps/web/build
```

Putting your exported bundle at `.local-data/local-preview/published-bundle.json` lets `bun run dev` preview your private family archive locally without ever writing real family data into `apps/web/static/` or `apps/web/build/`.

<details>
<summary>Let your coding agent set Found up for you</summary>

Paste this into Claude Code, Codex, or Antigravity inside a cloned repo:

```text
Read AGENTS.md, then install dependencies with `bun install --frozen-lockfile`, run `bun run verify:all` and `bun run build`, and confirm `bun run packages/verify/src/canary-scan.ts --dist=apps/web/build` passes. If I have a GEDCOM file in `.local-data/`, import it, run `audit` and `review-deceased`, export a `public-strict` preview to `.local-data/local-preview/published-bundle.json`, and start `bun run dev`. Never commit anything under `.local-data/`.
```

</details>

---

## Genealogy research playbook

Building a well-sourced family archive takes more than a viewer. If you are researching a real family tree across census schedules, parish registers, vital records, and brick-wall mysteries, read the [Genealogy Research Playbook](docs/research-playbook.md) for the archival methodology, 110-year privacy discipline, source-grade hierarchy, and structured ticket workflow that pair with Found.

---

## Repository layout & verification

```text
packages/core            Zero-dependency schema, privacy projection, PII scanner, GEDCOM & audit kernels
packages/cli             Zero-dependency CLI (import, audit, review-deceased, export, intake pull, seal-csp)
packages/oracle-moonbit  Independent MoonBit N-version oracle for living-status & chronology rules
packages/verify          Differential oracle runner, Spock lifecycle model checker, and canary/dist scanner
apps/web                 Svelte 5 viewer, offline MapLibre v5 atlas, Web Worker parser, and Cloudflare Functions
docs/                    Genealogy research playbook and design contract (apps/web/DESIGN_CONTRACT.md)
```

Requirements: [Bun](https://bun.sh) 1.3+ and [MoonBit](https://www.moonbitlang.com) (for `verify:moon` and `verify:oracle`).

```bash
bun install --frozen-lockfile
bun run verify:all                                            # typecheck, unit tests, MoonBit oracle, differential & Spock checks
bun run build                                                 # production build + CSP hash sealing
bun run packages/verify/src/canary-scan.ts --dist=apps/web/build  # post-build leak & CSP gate
```

Contributors and coding agents should read [AGENTS.md](AGENTS.md) and [apps/web/DESIGN_CONTRACT.md](apps/web/DESIGN_CONTRACT.md) before modifying core schemas, privacy rules, or viewer components.

## License

MIT. See [LICENSE](LICENSE). Bundled fonts (`Newsreader`, `Geist`, `Geist Mono`) are licensed under the SIL Open Font License 1.1 (see `apps/web/src/lib/assets/fonts/OFL.txt`).
