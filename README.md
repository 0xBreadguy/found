<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/hero-light.webp">
  <img alt="Found. Every ancestor gets a line; the stronger the line, the better the proof. Dozens of lifelines climb from 1568 at lower left toward the present, with three ancestors marked in cyanotype blue." src="assets/hero-light.webp" width="100%">
</picture>
</p>

# Found

![License: MIT](https://img.shields.io/badge/license-MIT-1D549F?style=flat-square)
![Built with Bun and Svelte 5](https://img.shields.io/badge/built_with-Bun_%2B_Svelte_5-262B35?style=flat-square)
![Privacy rules checked by MoonBit and Spock](https://img.shields.io/badge/privacy_checked_by-MoonBit_%2B_Spock-262B35?style=flat-square)
![Runs on Cloudflare Pages](https://img.shields.io/badge/runs_on-Cloudflare_Pages-262B35?style=flat-square)

**Publish your family's history without publishing your family.**

Found opens the GEDCOM file your genealogy app exports and turns it into a calm, searchable archive: a timeline of every life, a tree, a globe, the stories and the open questions. It runs in your browser with no upload, or on your own Cloudflare Pages site behind a family passcode.

[The problem](#the-same-file-twice) · [What you get](#read-the-whole-family-at-once) · [How privacy works](#what-gets-out-and-what-doesnt) · [Quickstart](#quickstart) · [Research playbook](docs/research-playbook.md)

## The same file, twice

We built Found while tracing a real family tree across centuries and oceans. The research was the good part. Sharing it was the problem: hand everything to a company's cloud tree, or send relatives a GEDCOM file, the plain-text format genealogy apps trade in, which nobody at the dinner table can read.

Both choices also carry a risk that's easy to miss. A family file is full of living people. It has their birthdays, their phone numbers, the note you left yourself about a cousin, and photos that still remember the GPS coordinates of someone's house.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gedcom-to-found-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/gedcom-to-found-light.webp">
  <img alt="Left: a raw GEDCOM file containing a living person's name, birthday, email, phone, address and a private note. Right: the same file opened in Found, where that person appears only as Living Relative with details withheld, beside named ancestors who have died." src="assets/gedcom-to-found-light.webp" width="100%">
</picture>
</p>

That's a real import of a small made-up file. Every person, story and record pictured on this page is fictional, mostly from the Harrow–Lindholm demo archive that ships with Found.

## Read the whole family at once

The front page of an archive is the **Lifespan Horizon**: one line per ancestor, birth to death, on a shared axis with the oldest at the foot. You can see where the record thins out and which generations lived through the same decade before you click anything.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/lifespan-horizon-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/lifespan-horizon-light.webp">
  <img alt="The Lifespan Horizon index for the fictional Harrow–Lindholm archive: 69 people across 16 generations drawn as horizontal lifelines from 1568 to the present." src="assets/lifespan-horizon-light.webp" width="100%">
</picture>
</p>

Two signals carry through every view, and they never swap jobs:

- **Ink is evidence.** A strong line rests on named records. A faint one is still a lead.
- **Cyanotype blue is significance.** It marks the people and moments that changed the family's direction, plus whatever you've selected.

So a famous ancestor with thin proof looks exactly like that: blue, with one bar out of five.

## Follow the line back

The tree puts a confidence meter on every card and counts how complete each generation is along the top. Living relatives keep their place in the structure, so the branches still make sense, but their details are gone.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/tree-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/tree-light.webp">
  <img alt="Pedigree view of the fictional archive. Each card shows a name, dates, place and a five-bar confidence meter. Living relatives appear as grey placeholders with details withheld." src="assets/tree-light.webp" width="100%">
</picture>
</p>

There are five ways to look at it: pedigree, hourglass, descendants, fan chart and relationship path. When cousins married and the same ancestor fills two slots (genealogists call it pedigree collapse), Found draws both and marks the repeat.

The path view answers the question relatives ask first: how am I related to this person? Then it points to the **weakest link**, the single step your whole claim depends on.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/tree-path-and-fan-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/tree-path-and-fan-light.webp">
  <img alt="Left: a relationship path naming Rowland Harrow as a 12th great-grandfather, with a panel showing the weakest link in the chain. Right: a fan chart of eight generations shaded by confidence." src="assets/tree-path-and-fan-light.webp" width="100%">
</picture>
</p>

## See where they came from

The atlas is a 3D globe with an arc for every migration, faint at the origin and blue where the family landed. Drag the years to watch the crossings happen. When a record only says "Ulster", the place gets a dashed halo sized to that uncertainty instead of a pin that pretends to know the village.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/atlas-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/atlas-light.webp">
  <img alt="The atlas globe with migration arcs crossing the Atlantic from Britain, Ireland, Germany, the Netherlands and Italy to the American Midwest and East Coast, above a scrubber covering 1568 to 2023." src="assets/atlas-light.webp" width="100%">
</picture>
</p>

It works offline. Coastlines and borders ship with the app, so no map company sees which towns you're looking at. If you want street-level detail, load your own `.pmtiles` file.

## Keep the stories and the doubts

Dates don't get read aloud at a reunion. Stories do, so they get a proper reading page. Brick walls get one too: each open question names the specific record that would settle it, next to a button for the cousin who has that record in a drawer.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/stories-and-mysteries-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/stories-and-mysteries-light.webp">
  <img alt="Left: a story page titled A voice for the weavers. Right: open research questions, each with a note on what would unlock it and a button reading I have a record." src="assets/stories-and-mysteries-light.webp" width="100%">
</picture>
</p>

A century-by-century timeline, a source list with a document viewer and a sortable research ledger cover the rest.

## What gets out, and what doesn't

Found keeps two kinds of file. Your **private archive** holds everything. A **published bundle** is the only thing the viewer ever draws, and every one comes from a single function that copies approved fields and leaves the rest behind.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/privacy-pipeline-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/privacy-pipeline-light.svg">
  <img alt="Diagram of nine items leaving a private archive. A private note, a restricted event, an edited biography, a caption with a phone number and a photo with GPS data each stop at one of four checks. A living daughter continues only as Living Relative. A grandfather, a reviewed biography and a stripped photo reach the published bundle." src="assets/privacy-pipeline-light.svg" width="100%">
</picture>
</p>

1. **Field list.** Private notes and raw identifiers have no matching field in the published format, so there's nowhere for them to go.
2. **Living people.** Unless a death is on record, anyone who could have been born in the last 110 years is treated as living. If a birth date is missing, Found works out a cautious one from their children. Records marked `RESN` (GEDCOM's own privacy flag) stay private.
3. **Review hash.** Biographies and captions need a review stamp tied to their exact text. Change one character and the stamp no longer matches, so the text stays out until you review it again.
4. **Leak scan.** Text with contact details or a living relative's name is dropped. The CLI strips EXIF, XMP and IPTC data from the JPEGs and PNGs it copies, and a photo that isn't marked as stripped can't be published.

Privacy rules are easy to get subtly wrong, so three separate checks run against them. A clean-room [MoonBit](https://www.moonbitlang.com) version answers thousands of generated cases, and one disagreement fails the run. A model checker (Spock) walks every state a record can reach on its way to being published, then runs again with each guard rule removed to prove it would notice. A canary scan plants fake secrets in an archive, confirms none survive, and searches the finished site for leaks.

The site itself ships with a strict content security policy (`connect-src 'self'`), which tells the browser to block requests to any other origin.

## Open it alone, or open it to the family

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/local-and-intake-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/local-and-intake-light.webp">
  <img alt="Left: the Open a local tree sheet, stating that nothing is uploaded. Right: the Contribute a document sheet on a family site, stating that submissions go to a quarantined review queue." src="assets/local-and-intake-light.webp" width="100%">
</picture>
</p>

**On your own device:** drop in a `.ged`, a `.gdz` (a GEDCOM file zipped with its photos) or a Found `.json`. It's parsed inside your browser tab, and living people are removed before anything is drawn. You can save a copy in that browser's private storage and restore it later from **Open local tree** (photos inside a `.gdz` stay with the current tab only).

**With your family:** put the archive behind a shared passcode and let relatives send in scans, corrections and missing people. Submissions land in a quarantined store that's never served back to visitors. You pull them down with `found intake pull`, check them against the record and decide what goes in.

## Quickstart

### 1. Open a tree in your browser

Any deployed Found site has an **Open local tree** button, so there's nothing to install. To run your own copy, you'll need [Bun](https://bun.sh) 1.3+:

```bash
git clone https://github.com/0xBreadguy/found.git
cd found
bun install --frozen-lockfile
bun run dev
```

It starts on the fictional demo archive. Drag your file onto the page to open it.

### 2. Put it on Cloudflare Pages

**Public site.** No secrets needed. This publishes the demo archive until you export your own `public-strict` bundle to `apps/web/static/family/published-bundle.json` (plus any stripped `evidence/` beside it — that folder is gitignored). Set your own project name in `apps/web/wrangler.toml`, create it once, then deploy:

```bash
(cd apps/web && wrangler pages project create <your-project-name>)
bun run pages:deploy
```

<details>
<summary><b>Family site</b>, with a passcode and document intake</summary>

<br>

1. Pick an available project name in `apps/web/wrangler.toml`, create the Cloudflare Pages project once, and add the secrets **from `apps/web/`** (for local `bun run pages:dev`, copy the Pages variables from [`.env.example`](.env.example) to `apps/web/.dev.vars`, which is gitignored):

   ```bash
   (cd apps/web && wrangler pages project create <your-project-name>)
   (cd apps/web && wrangler pages secret put FAMILY_PASSCODE)      # shared family passcode
   (cd apps/web && wrangler pages secret put FAMILY_INVITE_TOKEN)  # rotatable ?invite= link token
   (cd apps/web && wrangler pages secret put SESSION_SECRET)       # openssl rand -base64 32
   (cd apps/web && wrangler pages secret put OWNER_PULL_TOKEN)     # openssl rand -base64 32
   ```

2. Uncomment `ARCHIVE_MODE = "family-passcode"` in `apps/web/wrangler.toml` (once `wrangler.toml` exists, Cloudflare treats it as the source of truth over Dashboard variables). Every `family-passcode` build also compiles `apps/web/build/_worker.js` with the gate forced on, so a missing passcode returns `503` instead of opening up.
   - **Cloudflare Pages Free plan:** under **Settings → Runtime** in the Cloudflare dashboard, set the Functions invocation limit to **Fail closed** so static family assets are never served ungated if the daily free quota runs out. If you ever deployed an earlier ungated URL, delete that deployment in the dashboard.
3. For intake, bind an R2 bucket (`INTAKE_BUCKET`, recommended) or a KV namespace (`INTAKE_KV`) in `apps/web/wrangler.toml`.
4. Export your `family-passcode` bundle to `apps/web/static/family/published-bundle.json` and copy any metadata-stripped `evidence/` directory beside it (`apps/web/static/family/evidence/`). Living relatives are named only if you've marked them as consenting.
5. Build, scan (verifies the compiled gated `_worker.js`, 25 MiB per-file limit, CSP and orphan evidence) and deploy from `apps/web/`:

   ```bash
   bun run pages:deploy:family
   ```

6. From the repo root, collect what relatives send in:

   ```bash
   FOUND_OWNER_TOKEN="<your-owner-pull-token>" \
     bun run packages/cli/src/cli.ts intake pull \
     --endpoint=https://your-archive.pages.dev \
     --out=.local-data/intake \
     --ack
   ```

</details>

### 3. Prepare an archive with the CLI

Four steps take a GEDCOM export to a bundle you can publish. Keep everything under `.local-data/`, which is gitignored.

```bash
# Import GEDCOM 5.5.1 or 7.0
bun run packages/cli/src/cli.ts import-gedcom \
  --input=.local-data/tree.ged \
  --out=.local-data/private-archive.json \
  --title="My Family Archive"

# Catch cycles, dangling links and impossible dates
bun run packages/cli/src/cli.ts audit --input=.local-data/private-archive.json

# Scrub personal data and stamp reviews on people known to have died
bun run packages/cli/src/cli.ts review-deceased \
  --input=.local-data/private-archive.json \
  --out=.local-data/reviewed-archive.json \
  --reviewer="Your Name"

# Export the published bundle
bun run packages/cli/src/cli.ts export \
  --input=.local-data/reviewed-archive.json \
  --out=.local-data/local-preview/published-bundle.json \
  --mode=public-strict
```

`bun run dev` picks up a bundle at that last path, so you can preview your own family without it touching a tracked file. If your research lives in structured notes and scans instead of GEDCOM, `import-genealogy` takes a folder; the [playbook](docs/research-playbook.md#5-feeding-findings-into-found) shows how.

<details>
<summary><b>Let your coding agent set Found up for you</b></summary>

<br>

Paste this into Claude Code, Codex or Antigravity inside a cloned repo:

```text
Read AGENTS.md, then install dependencies with `bun install --frozen-lockfile`, run `bun run verify:all` (or `bun run verify:ts` if MoonBit is not installed), run `bun run build`, and confirm `bun run packages/verify/src/canary-scan.ts --dist=apps/web/build` passes. If I have a `.ged` GEDCOM file in `.local-data/`, import it and run `audit`. If `audit` exits 1, stop and report the errors instead of editing facts. Before running `review-deceased`, ask me for the `--reviewer` name (never invent one), then export a `public-strict` preview to `.local-data/local-preview/published-bundle.json` and start `bun run dev`. Never commit anything under `.local-data/`.
```

</details>

## Doing the research

A viewer can't fix a guess. The [Genealogy Research Playbook](docs/research-playbook.md) covers the part before Found: grading sources, comparing records that disagree, tracking brick walls as tickets and keeping living people private from the first note.

## Working on Found

| Path | What's there |
|---|---|
| `packages/core` | Schemas, privacy projection, GEDCOM parser and date audit, with no runtime dependencies |
| `packages/cli` | Import, audit, review, export and intake commands |
| `packages/oracle-moonbit` | The independent MoonBit version of the living-person and date rules |
| `packages/verify` | The oracle comparison, Spock lifecycle model and canary scanner |
| `apps/web` | The Svelte 5 viewer, offline atlas and Cloudflare Functions |

You'll need [Bun](https://bun.sh) 1.3+ (enough for `dev`, `build`, `test` and `verify:ts`) and [MoonBit](https://www.moonbitlang.com) (for `verify:moon`, `verify:oracle` and full `verify:all`). Run these before you commit:

```bash
bun run verify:all
bun run build
bun run packages/verify/src/canary-scan.ts --dist=apps/web/build
```

[AGENTS.md](AGENTS.md) has the rules for people and coding agents alike, and [DESIGN_CONTRACT.md](apps/web/DESIGN_CONTRACT.md) covers the visual system.

## License

[MIT](LICENSE). The bundled Newsreader, Geist and Geist Mono fonts are under the [SIL Open Font License 1.1](apps/web/src/lib/assets/fonts/OFL.txt).
