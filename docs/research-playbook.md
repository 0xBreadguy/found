# Genealogy Research Playbook

A practical, generalized methodology for researching a real family tree from primary archival records, keeping living relatives private, and feeding verified findings into Found.

## Credits & prior art

The structured research workflow behind Found builds directly on two public projects:

- **Steve Ruiz** (`steveruizok`) for his foundational genealogy research workflow gist: [gist.github.com/steveruizok/9741dbc3726334adbc037f7316aa1914](https://gist.github.com/steveruizok/9741dbc3726334adbc037f7316aa1914)
- **`grod220/genealogy-harness`** for turning multi-wave ancestor investigation into a disciplined, ticket-driven research harness: [github.com/grod220/genealogy-harness](https://github.com/grod220/genealogy-harness)

Read both first if you want a structured multi-session workflow for investigating ancestors with or without AI research assistants. The notes below summarize the core archival habits that consistently produce verifiable trees instead of hallucinated lineages.

---

## 1. The 110-year living-person privacy discipline

Treat privacy as a hard boundary from your very first research note, not something you clean up before publishing.

1. **Presume life for 110 years.** Unless you have documented proof of death (a death certificate, burial register, obituary, or gravestone record), treat anyone born within the last 110 years as living. For undated people, bound their birth year conservatively from their youngest biological child's birth year minus 12.
2. **Separate raw research from published bundles.** Keep working notes, raw record downloads, GEDCOM files, and private interviews inside a gitignored workspace (`.local-data/` in Found). Never commit raw family research, local exports, or unstripped scans to a public repository.
3. **Never publish unreviewed notes or raw identifiers.** Historical records sometimes carry Social Security numbers, living witnesses' addresses, or phone numbers in margins. Strip image metadata (EXIF/XMP/IPTC) and review every narrative paragraph before it enters a public archive.

Found enforces all three rules mechanically in `@found/core` and `packages/cli`, so a mistake in a draft note cannot slip into a `public-strict` bundle.

---

## 2. Source-grade hierarchy (from lead to proof)

Not every mention of a name carries the same weight. Grade every person and claim honestly so your tree shows where certainty ends and open questions begin:

| Epistemic grade | What qualifies |
|---|---|
| `verified` | Independently corroborated across multiple primary records (for example, civil birth registration + census household + marriage record agreeing on parents, dates, and place). |
| `documented` | Backed by at least one named primary or contemporary record (vital certificate, parish register, census page, probate file, ship manifest). |
| `strongly_supported` | Supported by converging indirect evidence (for example, neighborhood/FAN-club records, estate transfers, and consistent family naming patterns) without a single direct parent-child certificate yet. |
| `likely` | Plausible linkage from derivative records or secondary indexes that still needs original image verification. |
| `candidate` | Unverified lead from an online user tree, family lore, or index-only match. Useful as a search hypothesis, never treated as fact. |
| `disputed` | Active contradiction between records or plausible alternative candidates. Keep the competing claims visible instead of picking one silently. |

### Rule of thumb on user trees

Public user-submitted trees on genealogy sites are leads, not sources. If an online tree claims an ancestor was born in 1794 in a specific parish, use that claim to locate the actual parish register or civil index, then cite the original record (or keep the link at `candidate` if the record does not back it up).

---

## 3. Multi-record triangulation

Single records routinely mishear names or round ages across census takers. Strong family history triangulates independent record classes:

| Record class | What it proves and what to check |
|---|---|
| Census schedules | Anchors household composition, approximate birth years, occupations, and neighbors every 5 to 10 years. Track the whole household across decades, not just the direct ancestor. |
| Civil vital registrations | Gives exact dates, parents' names (often including the mother's maiden name), informants, and cause/place of death. Always check *who* informed a death certificate; a child who never met their grandparents often guesses parents' names wrong. |
| Church and parish registers | Essential before civil registration began (often pre-1850s to pre-1900). Baptisms, marriage banns, and burials often list godparents and home parishes that link generations across town borders. |
| Immigration & naturalization | Early 20th-century ship manifests frequently name both the nearest relative left behind in the origin town and the person being joined at destination. Naturalization petitions bridge Old World and New World spellings. |
| Newspapers & probate/notarial deeds | Obituaries name surviving siblings and married daughters. Wills, estate distributions, and land deeds prove parent-child links where vital registers burned or never existed. |

### Classic traps to watch for

1. **Name and spelling drift:** Expect phonetic variations, translated given names, diminutives, and patronymics. Search by approximate birth year, spouse's given name, and town rather than exact surname spelling.
2. **Namesake collisions:** Two cousins with the exact same name in the same county happen constantly. Separate them by checking spouse, children's names, occupation, witnesses, and exact street or parish (the "FAN club": Friends, Associates, and Neighbors).
3. **Dual-dated Old Style calendars:** Before the Gregorian calendar adoption (1752 in Britain and its colonies, earlier in much of continental Europe), dates between January 1 and March 24 were often written `1750/51`. Preserve the raw date string alongside conservative earliest/latest year bounds.
4. **Impossible chronology:** A parent under 12, a child born after a mother's death (or more than a year after a father's death), or a birth after death means a conflated person or transcription error. Run `found audit` early and often to catch chronology contradictions automatically.

---

## 4. Tracking open mysteries and brick walls as structured tickets

Long family trees sprawl quickly if notes live in one giant document. Borrowing the ticket discipline from `steveruizok` and `grod220/genealogy-harness` keeps multi-session research reproducible:

1. **Assign stable ancestor slots.** Ahnentafel numbers (`A-1` proband, `A-2` father, `A-3` mother, `2n` father, `2n+1` mother) make it obvious where every person sits in the pedigree, while permanent IDs handle pedigree collapse when the same ancestor occupies two slots.
2. **Give every brick wall a concrete unlock condition.** Instead of writing "stuck on 1840s ancestor," write what specific record would resolve it (for example: *"Locate the 1846 marriage banns in the county parish register to confirm the bride's father and origin village"*).
3. **Log negative searches.** Record which archives, microfilm rolls, and date ranges you already checked and found empty. Negative evidence prevents repeating dead-end searches months later and narrows where the family actually lived.
4. **Record contradictions openly.** When a 1900 census says born 1862 and a death certificate says born 1859, log both claims and explain which record sits closer to the event. Found renders contradictions directly inside each person's dossier and in the Stories audit tab.

---

## 5. Feeding findings into Found

Once your research is in GEDCOM (`.ged` for the CLI; `.ged` / `.gdz` for the zero-install browser drop-in) or a structured snapshot directory (`tickets/A-*.json`, `notes/*-nodes.json`, `evidence/**`), turn it into a verified Found archive inside `.local-data/`:

```bash
# Option A: From a structured research snapshot
bun run packages/cli/src/cli.ts import-genealogy \
  --source=.local-data/research \
  --out=.local-data/private-archive.json \
  --copy-evidence=.local-data/local-preview/evidence

# Option B: From GEDCOM exported by any genealogy tool
bun run packages/cli/src/cli.ts import-gedcom \
  --input=.local-data/family.ged \
  --out=.local-data/private-archive.json

# Check graph integrity and impossible chronology
bun run packages/cli/src/cli.ts audit --input=.local-data/private-archive.json

# Scrub PII and stamp ReviewedText hashes on deceased records
bun run packages/cli/src/cli.ts review-deceased \
  --input=.local-data/private-archive.json \
  --out=.local-data/reviewed-archive.json \
  --reviewer="Your Name"

# Export a privacy-verified bundle for local preview or deployment
bun run packages/cli/src/cli.ts export \
  --input=.local-data/reviewed-archive.json \
  --out=.local-data/local-preview/published-bundle.json \
  --mode=public-strict
```

Start `bun run dev` to inspect the archive locally (it picks up `.local-data/local-preview/published-bundle.json` automatically without touching git-tracked files). When relatives send back photos, corrections, or newly found relatives through a hosted family deployment, pull them down with `found intake pull`, verify them against primary records, and fold confirmed findings into your next export.
