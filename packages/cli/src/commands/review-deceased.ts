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
import { CliError, EXIT_USAGE, parseFlags, parseYear, writeJsonAtomic } from "../lib/cli-kit";
import { readPrivateArchive } from "../lib/archive-file";

export function runReviewDeceased(argv: string[]): number {
  const flags = parseFlags(argv, {
    input: { type: "string", required: true },
    out: { type: "string", required: true },
    reviewer: { type: "string", required: true },
    "reference-year": { type: "string" },
    "consent-living-ids": { type: "string" },
  });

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

  for (const p of archive.people) {
    if (consentIds.has(p.id)) {
      p.consentedForFamilyView = true;
    }
    if (!decisions.get(p.id)?.protected) deceasedIds.add(p.id);
    else if (p.restriction || !p.consentedForFamilyView) hidden.add(p.id);
  }
  const hiddenLivingNames = collectProtectedLivingNames(archive.people, hidden);
  const redact = redactor(hiddenLivingNames);
  const scan = scanner(hiddenLivingNames);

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

  writeJsonAtomic(flags.out, archive);
  console.log(
    `Stamped reviewed deceased records (${reviewer}): summaries=${stampedPeople}, mysteries=${stampedWarm}, events=${stampedEvents}, media=${stampedMedia}, stories=${stampedStories} -> ${flags.out}`,
  );
  return 0;
}
