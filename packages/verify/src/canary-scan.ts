/**
 * Canary gate: plant private strings everywhere an archive can hold them, then
 * prove none survive projection or reach the built site.
 *
 *   bun run src/canary-scan.ts [--dist=<dir>]
 */
import {
  createReviewedText,
  projectToPublicBundle,
  type PrivateArchive,
  type ProjectionMode,
} from "@found/core";
import { findPrivateStrings, scanDist, SENTINELS } from "./dist-scan.ts";
import { archive, parentLink, person, years } from "./fixtures.ts";

/** Must survive projection. Without it, an empty bundle would pass. */
export const PUBLIC_CONTROL = "CONTROL_PUBLIC_ANCESTOR";

const REVIEWED_AT = "2026-01-01T00:00:00.000Z";
const reviewed = (text: string) => createReviewedText(text, "Verifier", REVIEWED_AT);

/** One line of text holding every sentinel. */
const EVERYTHING = Object.values(SENTINELS).join(" / ");

export function createCanaryArchive(): PrivateArchive {
  const living = person("p_living", {
    displayName: SENTINELS.livingName,
    givenName: SENTINELS.livingName,
    surname: SENTINELS.livingName,
    maidenName: SENTINELS.livingName,
    nameVariants: [SENTINELS.livingName],
    livingStatus: "living",
    birth: { ...years(1980, 1980), raw: `1980 ${SENTINELS.livingName}` },
    birthPlaceId: "pl_home",
    occupation: EVERYTHING,
    branch: EVERYTHING,
    publicSummary: reviewed(EVERYTHING),
    privateSummary: EVERYTHING,
    privateNotes: [SENTINELS.privateNote, EVERYTHING],
    privateIdentifiers: [{ kind: "historical_ssn", value: SENTINELS.ssn, sourceNote: EVERYTHING }],
    warmWith: EVERYTHING,
    reviewedWarmWith: reviewed(EVERYTHING),
    tags: [EVERYTHING],
    notableHighlight: EVERYTHING,
    contradictions: [
      { id: "c_living", title: EVERYTHING, claim: EVERYTHING, resolution: EVERYTHING, status: "open" },
    ],
  });
  // No dates at all, so only the presumption of life protects them. The note
  // looks like ordinary text: no PII pattern catches it, so each field has to be
  // withheld for the right reason.
  const note = SENTINELS.privateNote;
  const presumed = person("p_presumed", {
    displayName: SENTINELS.livingName,
    maidenName: note,
    branch: note,
    occupation: note,
    publicSummary: reviewed(note),
    reviewedWarmWith: reviewed(note),
    privateSummary: note,
    privateNotes: [note],
    tags: [note],
    notableHighlight: note,
  });
  // Published, but holding private fields, unreviewed text and a stale review.
  const ancestor = person("p_ancestor", {
    displayName: PUBLIC_CONTROL,
    livingStatus: "deceased",
    researchStatus: "cold",
    birth: years(1850, 1850),
    death: years(1900, 1900),
    occupation: `Neighbor of ${SENTINELS.livingName}`,
    // Edited after review: only the content hash gives it away.
    publicSummary: { ...reviewed("A reviewed summary."), text: note },
    privateSummary: note,
    privateNotes: [note],
    privateIdentifiers: [{ kind: "historical_ssn", value: SENTINELS.ssn }],
    warmWith: note,
    // Reviewed and current, so only the text scan can stop it.
    reviewedWarmWith: reviewed(
      `Ask ${SENTINELS.livingName}, ${SENTINELS.email}, ${SENTINELS.phone}, ${SENTINELS.address}`
    ),
    tags: [SENTINELS.email],
    notableHighlight: `Lived at ${SENTINELS.address}`,
    contradictions: [
      { id: "c_ancestor", title: "Record", claim: SENTINELS.ssn, resolution: SENTINELS.phone, status: "open" },
    ],
  });

  return archive([living, presumed, ancestor], {
    subtitle: `Kept by ${SENTINELS.livingName}`,
    relationships: [parentLink(ancestor.id, living.id), parentLink(ancestor.id, presumed.id)],
    places: [
      {
        id: "pl_home",
        canonicalName: SENTINELS.address,
        historicalNames: [SENTINELS.address],
        country: "US",
        precision: "exact",
        uncertaintyRadiusKm: 0,
      },
    ],
    events: [
      {
        id: "e_living",
        personIds: [living.id],
        kind: "residence",
        placeId: "pl_home",
        placeLabel: EVERYTHING,
        privateDescription: EVERYTHING,
        reviewedDescription: reviewed(EVERYTHING),
        epistemic: "documented",
      },
      {
        id: "e_presumed",
        personIds: [presumed.id, ancestor.id],
        kind: "residence",
        placeLabel: note,
        reviewedDescription: reviewed(note),
        epistemic: "documented",
      },
      {
        id: "e_ancestor",
        personIds: [ancestor.id],
        kind: "residence",
        date: years(1880, 1880),
        placeId: "pl_home",
        placeLabel: SENTINELS.address,
        privateDescription: note,
        reviewedDescription: reviewed(`Told by ${SENTINELS.livingName}`),
        epistemic: "documented",
      },
    ],
    sources: [
      {
        id: "s_interview",
        title: `Interview with ${SENTINELS.livingName}`,
        tier: "direct",
        citation: EVERYTHING,
        quote: EVERYTHING,
        url: `https://example.invalid/?contact=${SENTINELS.email}`,
        personIds: [living.id],
      },
      {
        id: "s_presumed",
        title: note,
        tier: "direct",
        citation: note,
        personIds: [presumed.id, ancestor.id],
      },
      {
        id: "s_register",
        title: "Parish register",
        tier: "direct",
        citation: "Register, folio 1",
        archive: SENTINELS.address,
        quote: note,
        personIds: [ancestor.id],
      },
    ],
    media: [
      {
        id: "m_family",
        category: "portrait",
        src: "media/family.jpg",
        mimeType: "image/jpeg",
        privateCaption: EVERYTHING,
        reviewedCaption: reviewed(`With ${SENTINELS.livingName}`),
        mentions: [living.id, ancestor.id],
        consentedForFamilyView: false,
        exifStripped: true,
      },
      {
        id: "m_ancestor",
        category: "portrait",
        src: `media/${SENTINELS.livingName}.jpg`,
        mimeType: "image/jpeg",
        privateCaption: note,
        reviewedCaption: reviewed("Portrait"),
        mentions: [ancestor.id],
        exifStripped: true,
      },
      {
        id: "m_unreviewed",
        category: "portrait",
        src: "media/unreviewed.jpg",
        mimeType: "image/jpeg",
        privateCaption: note,
        reviewedCaption: { ...reviewed("Portrait"), text: note },
        mentions: [ancestor.id],
        exifStripped: true,
      },
      {
        id: "m_presumed",
        category: "portrait",
        src: "media/presumed.jpg",
        mimeType: "image/jpeg",
        privateCaption: note,
        reviewedCaption: reviewed(note),
        mentions: [presumed.id, ancestor.id],
        // Consent for the photo is not consent from the person in it.
        consentedForFamilyView: true,
        exifStripped: true,
      },
    ],
    stories: [
      {
        id: "st_living",
        title: SENTINELS.livingName,
        subtitle: EVERYTHING,
        era: "1980s",
        region: "US",
        tag: "discovery",
        personIds: [living.id],
        placeIds: ["pl_home"],
        summary: EVERYTHING,
        body: EVERYTHING,
        reviewedSummary: reviewed(EVERYTHING),
        reviewedBody: reviewed(EVERYTHING),
        citations: [EVERYTHING],
      },
      {
        id: "st_unreviewed",
        title: "A rumor",
        subtitle: "Unreviewed",
        era: "1880s",
        region: "US",
        tag: "mystery",
        personIds: [ancestor.id],
        placeIds: [],
        summary: note,
        body: note,
      },
      {
        id: "st_ancestor",
        title: "The crossing",
        subtitle: "1880",
        era: "1880s",
        region: "US",
        tag: "migration",
        personIds: [ancestor.id],
        placeIds: [],
        summary: "A crossing.",
        body: "A crossing by sea.",
        reviewedSummary: reviewed("A crossing."),
        reviewedBody: reviewed("A crossing by sea."),
        citations: [`Told by ${SENTINELS.livingName}`],
      },
    ],
    mysteries: [
      {
        id: "my_living",
        personId: living.id,
        personName: SENTINELS.livingName,
        prompt: EVERYTHING,
        whatWouldUnlock: EVERYTHING,
        priority: "high",
      },
    ],
  });
}

export interface CanaryResult {
  ok: boolean;
  bytes: number;
  problems: string[];
}

/** Project the canary archive and look for any planted string in the output. */
export function checkCanaryBundle(mode: ProjectionMode = "public-strict"): CanaryResult {
  const source = createCanaryArchive();
  const planted = JSON.stringify(source);
  const problems = Object.entries(SENTINELS)
    .filter(([, value]) => !planted.includes(value))
    .map(([name]) => `sentinel ${name} was never planted`);

  const output = JSON.stringify(projectToPublicBundle(source, { mode, referenceYear: 2026 }));
  problems.push(...findPrivateStrings(output).map((what) => `${mode} bundle: ${what}`));
  if (!output.includes(PUBLIC_CONTROL)) {
    problems.push(`${mode} bundle: public control is missing, so the scan proves nothing`);
  }
  return { ok: problems.length === 0, bytes: Buffer.byteLength(output), problems };
}

/** The `--dist=<dir>` argument, or undefined. An empty value is an error. */
export function distArgument(args: string[]): string | undefined {
  const values = args.filter((arg) => arg.startsWith("--dist"));
  if (values.length === 0) return undefined;
  const dir = values[0]!.slice("--dist=".length);
  if (values.length > 1 || !values[0]!.startsWith("--dist=") || !dir) {
    throw new Error("usage: --dist=<dir>");
  }
  return dir;
}

/** Print every canary result. Returns false when any check failed. */
export function runCanaryGate(args: string[]): boolean {
  const dist = distArgument(args);
  let ok = true;
  for (const mode of ["public-strict", "family-passcode"] as const) {
    const result = checkCanaryBundle(mode);
    console.log(`canary ${mode}: ${result.ok ? "ok" : "FAILED"}, ${result.bytes} bytes scanned`);
    for (const problem of result.problems) console.error(`  ${problem}`);
    ok &&= result.ok;
  }
  if (dist === undefined) {
    console.log("canary dist: not scanned (pass --dist=<dir>)");
  } else {
    const result = scanDist(dist);
    console.log(`canary dist: ${result.ok ? "ok" : "FAILED"}, ${result.files} files scanned`);
    for (const problem of result.problems) console.error(`  ${problem}`);
    ok &&= result.ok;
  }
  return ok;
}

if (import.meta.main) process.exitCode = runCanaryGate(process.argv.slice(2)) ? 0 : 1;
