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
  createReviewedText,
  resolveLivingStatus,
  scanTextForPii,
  verifyReviewedText,
  type PrivateArchive,
} from "@found/core";
import { CliError, parseFlags, parseYear, readJsonFile, writeJsonAtomic } from "../lib/cli-kit";

function scrubForPublicReview(text: string, livingNames: string[]): string {
  let out = text;
  // Redact SSNs (hyphenated, space-separated, or labeled)
  out = out.replace(/\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g, "[redacted-id]");
  out = out.replace(/\b(?:ssn|social\s+security(?:\s*(?:no\.?|number|#))?)\s*[:#-]?\s*\d{9}\b/gi, "[redacted-id]");
  // Redact emails & phone numbers
  out = out.replace(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/gi, "[redacted-contact]");
  out = out.replace(
    /(?<!\d)(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}(?!\d)|\+\d{1,3}(?:[ .()-]*\d){7,14}\b/g,
    "[redacted-phone]",
  );
  // Redact specific street addresses
  out = out.replace(
    /\b\d{1,6}[a-z]?\s+(?:[\p{L}\d.'’\-]+\s+){1,6}(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|way|circle|cir|terrace|ter|place|pl|parkway|pkwy|highway|hwy|trail|trl)\b\.?/giu,
    "[street address omitted]",
  );
  // Redact living names (all separator & reversed forms)
  for (const name of livingNames) {
    const parts = name.trim().split(/\s+/).filter(Boolean).map((p) => p.replace(/[.*+?^$()|[\]\\]/g, "\\$&"));
    if (!parts.length) continue;
    const patterns = [parts.join("[\\s._-]+")];
    if (parts.length >= 2) {
      const last = parts[parts.length - 1]!;
      const first = parts.slice(0, -1).join("[\\s._-]+");
      patterns.push(`${last},\\s*${first}`);
    }
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${patterns.join("|")})(?![\\p{L}\\p{N}])`, "giu");
    out = out.replace(re, "[living relative]");
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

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

  const archive = readJsonFile(flags.input) as PrivateArchive;
  if (archive.kind !== "private-archive") {
    throw new CliError(`Expected kind "private-archive" in ${flags.input}`);
  }

  const reviewedAt = new Date().toISOString();
  const deceasedIds = new Set<string>();
  const hiddenLivingNames: string[] = [];

  for (const p of archive.people) {
    if (consentIds.has(p.id)) {
      p.consentedForFamilyView = true;
    }
    const status = resolveLivingStatus(p, archive, referenceYear);
    if (status === "deceased") {
      deceasedIds.add(p.id);
    } else if (!p.consentedForFamilyView) {
      hiddenLivingNames.push(p.displayName, ...(p.nameVariants ?? []));
      if (p.givenName && p.surname) hiddenLivingNames.push(`${p.givenName} ${p.surname}`);
      if (p.givenName && p.maidenName) hiddenLivingNames.push(`${p.givenName} ${p.maidenName}`);
    }
  }

  const cleanStamp = (raw?: string) => {
    if (!raw?.trim()) return undefined;
    const scrubbed = scrubForPublicReview(raw, hiddenLivingNames);
    if (!scrubbed) return undefined;
    if (!scanTextForPii(scrubbed, hiddenLivingNames).clean) return undefined;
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
    if (!ev.personIds.every((id) => deceasedIds.has(id))) continue;
    if (!ev.reviewedDescription && ev.privateDescription) {
      const rt = cleanStamp(ev.privateDescription);
      if (rt) {
        ev.reviewedDescription = rt;
        stampedEvents++;
      }
    }
  }

  for (const m of archive.media) {
    if (m.exifStripped === false) continue;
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
