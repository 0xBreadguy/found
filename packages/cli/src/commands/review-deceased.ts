/**
 * found review-deceased --input=<private.json> --out=<reviewed.json> --reviewer=<name> [--reference-year=YYYY] [--consent-living-ids=id1,id2]
 *
 * Owner-authorized review stamping for provably deceased ancestors and their
 * non-living evidence/events/stories. Automatically scrubs any living-person
 * mentions, SSNs, emails, phone numbers, or private street addresses before
 * stamping ReviewedText hashes so that projectToPublicBundle can emit clean
 * biographies, mysteries, media captions, and stories without bypassing any
 * privacy invariant.
 */

import {
  collectProtectedLivingNames,
  createReviewedText,
  explainLivingStatuses,
  redactor,
  scanner,
  verifyReviewedText,
} from "@found/core";
import { CliError, EXIT_USAGE, canonicalPath, canonicalWritePath, parseFlags, parseYear, writeJsonAtomic } from "../lib/cli-kit";
import { readPrivateArchive, readPrivateContentOverlay } from "../lib/archive-file";

export function runReviewDeceased(argv: string[]): number {
  const flags = parseFlags(argv, {
    input: { type: "string", required: true },
    out: { type: "string", required: true },
    reviewer: { type: "string", required: true },
    "reference-year": { type: "string" },
    "consent-living-ids": { type: "string" },
    "overlay-in": { type: "string" },
    "overlay-out": { type: "string" },
  });

  if (Boolean(flags["overlay-in"]) !== Boolean(flags["overlay-out"])) {
    throw new CliError("--overlay-in and --overlay-out must be provided together.", EXIT_USAGE);
  }
  if (flags["overlay-out"] && flags["overlay-in"]) {
    const resolvedOut = canonicalWritePath(flags.out);
    const resolvedOverlayOut = canonicalWritePath(flags["overlay-out"]);
    if (resolvedOverlayOut === resolvedOut) {
      throw new CliError("--overlay-out must not collide with --out.", EXIT_USAGE);
    }
    if (resolvedOverlayOut === canonicalPath(flags.input)) {
      throw new CliError("--overlay-out must not overwrite --input.", EXIT_USAGE);
    }
    if (resolvedOut === canonicalPath(flags["overlay-in"])) {
      throw new CliError("--out must not overwrite --overlay-in.", EXIT_USAGE);
    }
  }

  const reviewer = flags.reviewer.trim();
  if (!reviewer) throw new CliError("--reviewer must be non-empty.");
  const referenceYear = parseYear(flags["reference-year"], "reference-year");
  const consentIds = new Set(
    (flags["consent-living-ids"] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

  const archive = readPrivateArchive(flags.input);
  const overlay = flags["overlay-in"] ? readPrivateContentOverlay(flags["overlay-in"]) : undefined;
  if (overlay && overlay.archiveId !== archive.archiveId) {
    throw new CliError(
      `Overlay archiveId "${overlay.archiveId}" does not match archive "${archive.archiveId}". Nothing was written.`,
      EXIT_USAGE,
    );
  }

  // Validate the full consent list before mutating anything or writing output.
  if (consentIds.size > 0) {
    const peopleById = new Map(archive.people.map((p) => [p.id, p]));
    const unknownIds = [...consentIds].filter((id) => !peopleById.has(id));
    if (unknownIds.length > 0) {
      throw new CliError(
        `Unknown person ID(s) in --consent-living-ids: ${unknownIds.join(", ")}. Nothing was written to ${flags.out}.`,
        EXIT_USAGE,
      );
    }
    const restrictedIds = [...consentIds].filter((id) => Boolean(peopleById.get(id)?.restriction));
    if (restrictedIds.length > 0) {
      throw new CliError(
        `Cannot consent privacy-restricted person ID(s) in --consent-living-ids: ${restrictedIds.join(", ")}. Nothing was written to ${flags.out}.`,
        EXIT_USAGE,
      );
    }
  }

  const reviewedAt = new Date().toISOString();
  const deceasedIds = new Set<string>();
  const hidden = new Set<string>();
  const decisions = explainLivingStatuses(archive, referenceYear);

  const privateIdentifiers: string[] = [];
  for (const p of archive.people) {
    for (const id of p.privateIdentifiers ?? []) {
      const value = id.value.trim();
      if (value) privateIdentifiers.push(value);
    }
    if (consentIds.has(p.id)) {
      p.consentedForFamilyView = true;
    }
    if (!decisions.get(p.id)?.protected) deceasedIds.add(p.id);
    else if (p.restriction || !p.consentedForFamilyView) hidden.add(p.id);
  }
  const hiddenLivingNames = collectProtectedLivingNames(archive.people, hidden);
  // Redact living names only; privateIdentifiers must fail closed in scan() rather than
  // being rewritten into false "[living relative]" prose.
  const redact = redactor(hiddenLivingNames);
  const scan = scanner(privateIdentifiers.concat(hiddenLivingNames));

  const cleanStamp = (raw?: string) => {
    if (!raw?.trim()) return undefined;
    const scrubbed = redact(raw).replace(/[ \t]{2,}/g, " ").trim();
    if (!scrubbed) return undefined;
    if (!scan(scrubbed).clean) return undefined;
    return createReviewedText(scrubbed, reviewer, reviewedAt);
  };

  let stampedPeople = 0;
  let stampedWarm = 0;
  let stampedEvents = 0;
  let stampedMedia = 0;
  let stampedStories = 0;

  for (const p of archive.people) {
    if (!deceasedIds.has(p.id)) continue;
    const rawSummary = p.privateSummary || p.publicSummary?.text;
    if ((!p.publicSummary || !verifyReviewedText(p.publicSummary)) && rawSummary) {
      const rt = cleanStamp(rawSummary);
      if (rt) {
        p.publicSummary = rt;
        stampedPeople++;
      }
    }
    const rawWarm = p.warmWith || p.reviewedWarmWith?.text;
    if ((!p.reviewedWarmWith || !verifyReviewedText(p.reviewedWarmWith)) && rawWarm) {
      const rt = cleanStamp(rawWarm);
      if (rt) {
        p.reviewedWarmWith = rt;
        stampedWarm++;
      }
    }
    const rawHighlight = p.notableHighlight || p.reviewedHighlight?.text;
    if ((!p.reviewedHighlight || !verifyReviewedText(p.reviewedHighlight)) && rawHighlight) {
      const rt = cleanStamp(rawHighlight);
      if (rt) p.reviewedHighlight = rt;
    }
    for (const c of p.contradictions ?? []) {
      if (!c.reviewedClaim && c.claim) {
        const rt = cleanStamp(c.claim);
        if (rt) {
          c.claim = rt.text;
          c.reviewedClaim = rt;
        }
      }
      if (!c.reviewedResolution && c.resolution) {
        const rt = cleanStamp(c.resolution);
        if (rt) {
          c.resolution = rt.text;
          c.reviewedResolution = rt;
        }
      }
    }
  }

  for (const ev of archive.events) {
    if (ev.privateOnly || !ev.personIds.every((id) => deceasedIds.has(id))) continue;
    if (!ev.reviewedDescription && ev.privateDescription) {
      const rt = cleanStamp(ev.privateDescription);
      if (rt) {
        ev.reviewedDescription = rt;
        stampedEvents++;
      }
    }
  }

  for (const m of archive.media) {
    if (m.exifStripped !== true) continue;
    if (!m.mentions.length || !m.mentions.every((id) => deceasedIds.has(id))) continue;
    if (!m.reviewedCaption && m.privateCaption) {
      const rt = cleanStamp(m.privateCaption);
      if (rt) {
        m.reviewedCaption = rt;
        stampedMedia++;
      }
    }
  }

  for (const s of archive.stories) {
    if (!s.personIds.every((id) => deceasedIds.has(id))) continue;
    const sumRt = cleanStamp(s.summary);
    const bodyRt = cleanStamp(s.body);
    if (sumRt && bodyRt) {
      s.summary = sumRt.text;
      s.reviewedSummary = sumRt;
      s.body = bodyRt.text;
      s.reviewedBody = bodyRt;
      stampedStories++;
    }
  }

  let stampedOverlayFields = 0;
  if (overlay && flags["overlay-out"]) {
    const deceasedStories = new Set(
      archive.stories
        .filter((s) => s.personIds.every((id) => deceasedIds.has(id)))
        .map((s) => s.id),
    );
    const deceasedEvents = new Set(
      archive.events
        .filter((e) => !e.privateOnly && e.personIds.length > 0 && e.personIds.every((id) => deceasedIds.has(id)))
        .map((e) => e.id),
    );
    const deceasedMedia = new Set(
      archive.media
        .filter((m) => m.exifStripped === true && m.mentions.length > 0 && m.mentions.every((id) => deceasedIds.has(id)))
        .map((m) => m.id),
    );
    const deceasedMysteryIds = new Set(
      [...deceasedIds].map((id) => `m_${id}`),
    );

    for (const [personId, entry] of Object.entries(overlay.people ?? {})) {
      if (!deceasedIds.has(personId) || !entry) continue;
      const rawSummary = entry.privateSummary || entry.summary?.text;
      if ((!entry.summary || !verifyReviewedText(entry.summary)) && rawSummary) {
        const rt = cleanStamp(rawSummary);
        if (rt) {
          entry.summary = rt;
          stampedOverlayFields++;
        }
      }
      const rawHighlight = entry.privateHighlight || entry.notableHighlight?.text;
      if ((!entry.notableHighlight || !verifyReviewedText(entry.notableHighlight)) && rawHighlight) {
        const rt = cleanStamp(rawHighlight);
        if (rt) {
          entry.notableHighlight = rt;
          stampedOverlayFields++;
        }
      }
      const rawWarm = entry.privateWarmWith || entry.warmWith?.text;
      if ((!entry.warmWith || !verifyReviewedText(entry.warmWith)) && rawWarm) {
        const rt = cleanStamp(rawWarm);
        if (rt) {
          entry.warmWith = rt;
          stampedOverlayFields++;
        }
      }
      for (const c of Object.values(entry.contradictions ?? {})) {
        const rawClaim = c.privateClaim || c.claim?.text;
        if ((!c.claim || !verifyReviewedText(c.claim)) && rawClaim) {
          const rt = cleanStamp(rawClaim);
          if (rt) {
            c.claim = rt;
            stampedOverlayFields++;
          }
        }
        const rawResolution = c.privateResolution || c.resolution?.text;
        if ((!c.resolution || !verifyReviewedText(c.resolution)) && rawResolution) {
          const rt = cleanStamp(rawResolution);
          if (rt) {
            c.resolution = rt;
            stampedOverlayFields++;
          }
        }
      }
    }

    for (const [storyId, entry] of Object.entries(overlay.stories ?? {})) {
      if (!deceasedStories.has(storyId) || !entry) continue;
      const rawSummary = entry.privateSummary || entry.summary?.text;
      if ((!entry.summary || !verifyReviewedText(entry.summary)) && rawSummary) {
        const rt = cleanStamp(rawSummary);
        if (rt) {
          entry.summary = rt;
          stampedOverlayFields++;
        }
      }
      const rawBody = entry.privateBody || entry.body?.text;
      if ((!entry.body || !verifyReviewedText(entry.body)) && rawBody) {
        const rt = cleanStamp(rawBody);
        if (rt) {
          entry.body = rt;
          stampedOverlayFields++;
        }
      }
    }

    for (const [mysteryId, entry] of Object.entries(overlay.mysteries ?? {})) {
      if (!deceasedMysteryIds.has(mysteryId) || !entry) continue;
      const rawPrompt = entry.privatePrompt || entry.prompt?.text;
      if ((!entry.prompt || !verifyReviewedText(entry.prompt)) && rawPrompt) {
        const rt = cleanStamp(rawPrompt);
        if (rt) {
          entry.prompt = rt;
          stampedOverlayFields++;
        }
      }
      const rawUnlock = entry.privateWhatWouldUnlock || entry.whatWouldUnlock?.text;
      if ((!entry.whatWouldUnlock || !verifyReviewedText(entry.whatWouldUnlock)) && rawUnlock) {
        const rt = cleanStamp(rawUnlock);
        if (rt) {
          entry.whatWouldUnlock = rt;
          stampedOverlayFields++;
        }
      }
    }

    for (const [eventId, entry] of Object.entries(overlay.events ?? {})) {
      if (!deceasedEvents.has(eventId) || !entry) continue;
      const rawDesc = entry.privateDescription || entry.description?.text;
      if ((!entry.description || !verifyReviewedText(entry.description)) && rawDesc) {
        const rt = cleanStamp(rawDesc);
        if (rt) {
          entry.description = rt;
          stampedOverlayFields++;
        }
      }
    }

    for (const [mediaId, entry] of Object.entries(overlay.media ?? {})) {
      if (!deceasedMedia.has(mediaId) || !entry) continue;
      const rawCaption = entry.privateCaption || entry.caption?.text;
      if ((!entry.caption || !verifyReviewedText(entry.caption)) && rawCaption) {
        const rt = cleanStamp(rawCaption);
        if (rt) {
          entry.caption = rt;
          stampedOverlayFields++;
        }
      }
    }

    writeJsonAtomic(flags["overlay-out"], overlay);
  }

  writeJsonAtomic(flags.out, archive);
  console.log(
    `Stamped reviewed deceased records (${reviewer}): summaries=${stampedPeople}, mysteries=${stampedWarm}, events=${stampedEvents}, media=${stampedMedia}, stories=${stampedStories}` +
      (flags["overlay-out"] ? `, overlayFields=${stampedOverlayFields} -> ${flags["overlay-out"]}` : "") +
      ` -> ${flags.out}`,
  );
  return 0;
}
