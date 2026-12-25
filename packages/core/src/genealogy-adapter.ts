import type {
  ConfidenceLevel,
  EpistemicGrade,
  EventKind,
  MediaCategory,
  PlacePrecision,
  PrivateArchive,
  PrivatePerson,
  ResearchStatus,
} from "./schema";
import { parseFuzzyDate } from "./dates";
import { emptyArchive, registerPlaces } from "./import-utils";
import { computeContentHash } from "./privacy";

export interface GenealogySnapshotInput {
  archiveId?: string;
  title?: string;
  subtitle?: string;
  generatedAt?: string;
  tickets: readonly unknown[];
  waveManifests?: readonly unknown[];
  evidence?: readonly unknown[];
  evidenceFiles?: readonly unknown[];
}
type Row = Record<string, unknown>;
function row(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}
const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value == null ? [] : [value];
function str(value: unknown): string {
  if (Array.isArray(value)) return value.map(str).filter(Boolean).join(" ");
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}
function choose<T extends string>(value: unknown, allowed: T[], fallback: T): T {
  const key = str(value).toLowerCase().replace(/[ -]/g, "_") as T;
  return allowed.includes(key) ? key : fallback;
}
function grade(value: unknown, fallback: EpistemicGrade): EpistemicGrade {
  return choose(
    value,
    ["verified", "documented", "strongly_supported", "likely", "candidate", "disputed"],
    fallback,
  );
}
function slot(value: unknown) {
  const n = Number(str(value).replace(/^A-?/i, ""));
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}
/** Every consecutive Ahnentafel prefix, including mixed-case group photos. */
export function evidenceSlots(filename: string): number[] {
  const slots = new Set<number>();
  let rest = filename;
  while (rest) {
    const match = /^A-?(\d+)(?:[._-]|$)/i.exec(rest);
    if (!match) break;
    const n = Number(match[1]);
    if (!Number.isSafeInteger(n) || n <= 0) return [];
    slots.add(n);
    rest = rest.slice(match[0].length);
  }
  return [...slots];
}

function citationText(value: unknown): string {
  const text = str(value);
  return text.replace(/https?:\/\/[^\s<>)"']+/gi, (url) =>
    url.split(/[?#]|%(?:25)*(?:3f|23)/i, 1)[0]!,
  );
}

const relative = /\b(?:child|children|daughter|son|grandchild|granddaughter|grandson|spouse|wife|husband|parent|father|mother|sibling|brother|sister)\b/;
function relativeBirth(value: string): boolean {
  const text = value.toLowerCase().replace(/[_-]+/g, " ");
  return /\bbirth of\b/.test(text) || (/\b(?:birth|born|birt)\b/.test(text) && relative.test(text));
}

function eventKind(value: string): EventKind {
  // A relative’s vital event can place the subject in a town, but it cannot
  // establish the subject’s own birth, burial or death.
  const type = value.toLowerCase().replace(/[_-]+/g, " ").trim();
  if (relative.test(type) || /^(?:birth|death|burial) of\b/.test(type)) return "other";
  for (const [match, kind] of [
    [/^(?:birth|born|birt)\b/, "birth"],
    [/^(?:death|died|deat)\b/, "death"],
    [/^(?:burial|buried|buri)\b/, "burial"],
    [/bapt|christen/, "baptism"],
    [/bann/, "marriage_banns"],
    [/marr|wedding/, "marriage"],
    [/census/, "census"],
    [/migration|arrival|depart/, "migration"],
    [/resid|lived/, "residence"],
    [/occupation|trade/, "occupation"],
    [/military|draft/, "military"],
    [/will|probate/, "will"],
    [/notar|deed/, "notarial_deed"],
  ] as const)
    if (match.test(type)) return kind;
  return "other";
}
const ssn = /\b\d{3}-\d{2}-\d{4}\b/g;
const scrub = (value: string) => value.replace(ssn, "[identifier removed]");
const epistemicTagSuffix =
  /\s*\[(?:verified|documented|strongly[\s_-]+supported|likely|candidate|disputed|unverified|low[\s_-]+confidence)\]\s*$/i;

function cleanDisplayName(raw: string): string {
  return raw
    .trim()
    .replace(epistemicTagSuffix, "")
    .replace(/\s*[—–-]\s*same person as\s+A-?\d+\s*$/i, "")
    .trim()
    .replace(/\s*\([^)]*\d{4}[^)]*\)(?:\s*\[[^\]]*\])?\s*$/, "")
    .trim()
    .replace(epistemicTagSuffix, "")
    .trim();
}

function isPlaceholderName(name: string): boolean {
  return (
    !name ||
    /^(?:\[?\s*(?:unknown|unnamed)\s*\]?|living relative|unnamed relative|unknown ancestor)(?:\s*(?:\([^)]*\)|[-–—].*))?$/i.test(
      name,
    )
  );
}

function entryDisplayName(entry: Row): string {
  let fallback = "";
  for (const raw of [str(entry.name), str(entry.displayName), str(entry.title)]) {
    const cleaned = cleanDisplayName(raw);
    if (!cleaned) continue;
    if (!isPlaceholderName(cleaned)) return cleaned;
    if (!fallback) fallback = cleaned;
  }
  return fallback;
}

export function adaptGenealogySnapshot(input: GenealogySnapshotInput): PrivateArchive {
  const archive = emptyArchive(
    input.archiveId ?? "genealogy",
    input.title ?? "Genealogy research archive",
  );
  archive.subtitle = input.subtitle;
  archive.generatedAt = input.generatedAt ?? archive.generatedAt;
  archive.mysteries = [];
  const place = registerPlaces(archive);
  const batches = new Map<number, { source: "ticket" | "wave"; entry: Row }[]>();
  function collect(source: "ticket" | "wave", value: unknown) {
    const node = row(value);
    const n = slot(node.ahnentafel) ?? slot(node.id);
    if (!n) return;
    if (!batches.has(n)) batches.set(n, []);
    batches.get(n)!.push({ source, entry: node });
  }
  input.tickets.forEach((value) => collect("ticket", value));
  for (const wave of input.waveManifests ?? []) {
    const nodes = Array.isArray(wave) ? wave : list(row(wave).nodes);
    nodes.forEach((value) => collect("wave", value));
  }
  const people = new Map<number, PrivatePerson>();
  for (const [n, batch] of [...batches].sort(([a], [b]) => a - b)) {
    // Accumulate independent events and evidence. Empty wave fields never
    // erase a populated ticket, and later populated fields take precedence,
    // except displayName where canonical tickets take precedence over wave
    // manifests and placeholder labels never beat a resolved name.
    const node: Row = Object.create(null);
    const isLivingValue = (value: unknown) => str(value).toLowerCase() === "living";
    const markedLiving = batch.some(
      ({ entry }) =>
        isLivingValue(entry.status) ||
        isLivingValue(entry.livingStatus) ||
        isLivingValue(entry.statusRecommendation),
    );
    const eventRows: Row[] = [],
      claims = new Set<string>(),
      identifiers = new Set<string>();
    const sourceRows: unknown[] = [];
    let resolvedTicketName = "",
      fallbackTicketName = "",
      resolvedWaveName = "",
      fallbackWaveName = "";
    for (const { source, entry } of batch) {
      for (const match of JSON.stringify(entry).matchAll(ssn)) identifiers.add(match[0]);
      const cleaned = JSON.parse(scrub(JSON.stringify(entry))) as Row;
      const candidate = entryDisplayName(cleaned);
      if (candidate) {
        if (source === "ticket") {
          if (!isPlaceholderName(candidate)) resolvedTicketName = candidate;
          else fallbackTicketName = candidate;
        } else {
          if (!isPlaceholderName(candidate)) resolvedWaveName = candidate;
          else fallbackWaveName = candidate;
        }
      }
      for (const [k, v] of Object.entries(cleaned))
        if (v != null && v !== "" && (!Array.isArray(v) || v.length)) node[k] = v;
      if (cleaned.statusRecommendation) node.status = cleaned.statusRecommendation;
      for (const key of ["rejectedClaims", "discrepancies", "refuted", "contradictions"])
        for (const value of list(cleaned[key])) {
          const claim = str(value) || str(row(value).claim);
          if (claim) claims.add(claim);
        }
      sourceRows.push(...list(cleaned.sources));
      for (const kind of ["birth", "death", "burial"]) {
        const details = row(cleaned[kind]);
        const date = details.date ?? (str(cleaned[kind]) || cleaned[kind + "Date"]);
        const label = details.place ?? cleaned[kind + "Place"];
        if (date || label) eventRows.push({ ...details, type: kind, date, place: label });
      }
      for (const item of [...list(cleaned.events), ...list(cleaned.places)])
        eventRows.push(typeof item === "string" ? { place: item } : row(item));
      const proposed = row(cleaned.proposedUpdates ?? cleaned.proposedUpdate);
      if (proposed.birthDateCandidate || proposed.birthStateCandidate)
        eventRows.push({
          type: "birth",
          date: proposed.birthDateCandidate,
          place: proposed.birthStateCandidate,
          grade: "candidate",
        });
    }
    const displayName =
      resolvedTicketName ||
      resolvedWaveName ||
      fallbackTicketName ||
      fallbackWaveName ||
      "Unknown ancestor";
    const years = /\((?:c\.\s*)?(\d{4}|\?)?\s*[-–—]\s*(\d{4}|\?)?\)/.exec(str(node.title));
    const status = choose<ResearchStatus>(
      node.status,
      ["complete", "partial", "cold", "open", "low_confidence", "living"],
      "open",
    );
    const summary = str(node.summary);
    const p: PrivatePerson = {
      id: "p_a" + n,
      ahnentafel: n,
      generation: Number(node.generation) || Math.floor(Math.log2(n)) + 1,
      displayName,
      branch: str(node.branch) || undefined,
      nameVariants: list(node.nameVariants).map(str).filter(Boolean),
      sex: choose(node.sex, ["m", "f", "u"], n === 1 ? "u" : n % 2 ? "f" : "m").toUpperCase() as
        | "M"
        | "F"
        | "U",
      livingStatus:
        markedLiving || status === "living"
          ? "living"
          : node.livingStatus === "deceased"
            ? "deceased"
            : "unknown",
      occupation: str(node.occupation) || undefined,
      researchStatus: status,
      confidence: choose<ConfidenceLevel>(
        node.confidence,
        ["high", "medium", "low", "unverified"],
        "unverified",
      ),
      epistemic: grade(node.epistemic, status === "complete" ? "documented" : "candidate"),
      privateSummary: summary || undefined,
      warmWith: str(node.warmWith) || str(node.nextRecord) || undefined,
      sourceIds: [],
    };
    if (years?.[1] && years[1] !== "?") p.birth = parseFuzzyDate(years[1]);
    if (years?.[2] && years[2] !== "?") p.death = parseFuzzyDate(years[2]);
    const citations = new Map<string, string>();
    function cite(item: unknown) {
      const s = row(item);
      const url = citationText(s.url) || (/^https?:/i.test(str(item)) ? citationText(item) : "");
      const label = citationText(s.label ?? s.title ?? s.citation) || citationText(item) || url;
      if (!label) return;
      const key = url || label;
      if (!citations.has(key)) {
        const id = "src_" + (archive.sources.length + 1);
        archive.sources.push({
          id,
          title: label,
          citation: citationText(s.citation) || label,
          url: url || undefined,
          tier: choose(s.tier, ["direct", "secondary", "interpretation", "inference"], "secondary"),
          personIds: [p.id],
        });
        citations.set(key, id);
        p.sourceIds!.push(id);
      }
      return citations.get(key);
    }
    sourceRows.forEach(cite);
    const seen = new Set<string>();
    for (const e of eventRows) {
      const type = str(e.type ?? e.event ?? e.kind);
      const own = eventKind(type);
      const notes = [e.description, e.note, e.dateNote].map(str).join(" ");
      const privateOnly = relativeBirth(type) || (own === "other" && relativeBirth(notes));
      const kind = privateOnly ? "other" : own;
      const date = str(e.date) ? parseFuzzyDate(str(e.date)) : undefined;
      const canonical = str(e.canonicalPlace ?? e.label);
      const label =
        str(e.rawPlace) ||
        canonical ||
        [e.place ?? e.locality, e.county, e.province ?? e.colony, e.country]
          .map(str)
          .filter(Boolean)
          .join(", ");
      const key = JSON.stringify([kind, date?.raw, label, privateOnly]);
      if (seen.has(key) || (!label && !date && kind === "other")) continue;
      seen.add(key);
      const precision = choose<PlacePrecision | "">(
        e.precision,
        ["exact", "city", "county", "region", "country"],
        "",
      );
      const lng = e.lng ?? e.lon;
      const placeId = label
        ? place(canonical || label, {
            canonicalName: canonical || undefined,
            lat: typeof e.lat === "number" ? e.lat : undefined,
            lng: typeof lng === "number" ? lng : undefined,
            country: str(e.country) || undefined,
            precision: precision || undefined,
          })
        : undefined;
      const epistemic = grade(e.grade ?? e.epistemic, "documented");
      const source = privateOnly ? undefined : cite(e.sourceUrl ?? e.source);
      archive.events.push({
        id: "ev_" + (archive.events.length + 1),
        personIds: [p.id],
        kind,
        date,
        placeId,
        placeLabel: label || undefined,
        epistemic,
        sourceIds: source ? [source] : p.sourceIds,
        privateOnly: privateOnly || undefined,
        privateDescription: str(e.dateNote ?? e.note ?? e.description) || undefined,
      });
      if (kind === "birth" || kind === "death") {
        const previous = p[kind];
        if (
          previous?.latestYear &&
          previous.earliestYear &&
          date?.earliestYear &&
          date.latestYear &&
          (previous.latestYear < date.earliestYear || date.latestYear < previous.earliestYear)
        )
          claims.add("Conflicting " + kind + " dates: " + previous.raw + " and " + date.raw);
        if (epistemic === "candidate" || epistemic === "disputed") continue;
        if (date && date.qualifier !== "unknown" && (!previous?.day || date.day)) p[kind] = date;
        if (placeId) p[kind === "birth" ? "birthPlaceId" : "deathPlaceId"] = placeId;
      } else if (kind === "burial" && placeId) p.burialPlaceId = placeId;
    }
    if (p.birth?.earliestYear && p.death?.latestYear && p.birth.earliestYear > p.death.latestYear)
      claims.add("Birth follows the recorded death");
    if (
      p.death?.latestYear &&
      p.death.latestYear <= new Date(archive.generatedAt).getUTCFullYear() &&
      p.livingStatus !== "living"
    )
      p.livingStatus = "deceased";
    if (p.livingStatus === "deceased" && identifiers.size)
      p.privateIdentifiers = [...identifiers].map((value) => ({ kind: "historical_ssn", value }));
    if (summary)
      p.publicSummary = {
        text: summary,
        contentHash: computeContentHash(summary),
        reviewedAt: "",
        reviewedBy: "",
        state: "proposed",
      };
    if (claims.size)
      p.contradictions = [...claims].map((claim, i) => ({
        id: "conflict_" + n + "_" + i,
        title: "Conflicting evidence",
        claim,
        status: "open",
        resolution: "Compare the original records before accepting this claim.",
        sourceIds: p.sourceIds,
      }));
    if (p.warmWith && (status === "cold" || status === "partial" || status === "open"))
      archive.mysteries.push({
        id: "m_" + p.id,
        personId: p.id,
        personName: p.displayName,
        generation: p.generation,
        branch: p.branch,
        prompt: "Which record would confirm the identity of " + p.displayName + "?",
        whatWouldUnlock: p.warmWith,
        priority: status === "cold" ? "high" : "medium",
        eraHint: p.birth?.raw,
      });
    people.set(n, p);
    archive.people.push(p);
  }
  archive.probandId = people.get(1)?.id ?? archive.people[0]?.id ?? "";
  for (const [n, p] of people) {
    const child = people.get(Math.floor(n / 2));
    if (child)
      archive.relationships.push({
        id: "parent_" + n,
        fromId: p.id,
        toId: child.id,
        kind: "biological_parent",
        epistemic: p.epistemic,
        sourceIds: p.sourceIds,
      });
  }
  for (const value of [...(input.evidence ?? []), ...(input.evidenceFiles ?? [])]) {
    const e = row(value);
    const src = str(e.src ?? e.path ?? e.relativePath ?? e.filename ?? e.fileName ?? value);
    const base = (str(e.filename ?? e.fileName) || src).split(/[\\/]/).at(-1)!;
    const slots = evidenceSlots(base);
    const owner = people.get(slots[0] ?? 0);
    if (
      !owner ||
      e.verified !== true ||
      e.status === "unverified" ||
      !/\.(?:png|jpe?g|webp|pdf|gif|tiff?)$/i.test(base)
    )
      continue;
    const category = choose<MediaCategory>(
      e.category,
      ["portrait", "census", "vital-record", "headstone", "obituary", "military", "document"],
      "document",
    );
    const ext = base.split(".").at(-1)!.toLowerCase();
    const mentions = new Set(slots.map((n) => "p_a" + n));
    for (const v of list(e.mentions)) mentions.add(people.get(slot(v) ?? 0)?.id ?? str(v));
    archive.media.push({
      id: "media_" + (archive.media.length + 1),
      category,
      src,
      privateCaption: scrub(str(e.caption) || base),
      mimeType:
        str(e.mimeType) ||
        (ext === "pdf" ? "application/pdf" : "image/" + (ext === "jpg" ? "jpeg" : ext)),
      mentions: [...mentions],
      exifStripped: e.exifStripped === true,
      sourceId: owner.sourceIds?.[0],
    });
  }
  return archive;
}
