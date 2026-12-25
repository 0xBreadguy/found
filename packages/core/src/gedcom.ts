import {
  assertSupportedSchemaVersion,
  type EventKind,
  type PrivateArchive,
  type PrivatePerson,
  type PrivateMediaItem,
  type RelationshipKind,
  type PublishedBundle,
  type PrivateEvent,
  type PublicEvent,
} from "./schema";
import { parseFuzzyDate } from "./dates";
import { emptyArchive, registerPlaces } from "./import-utils";

interface Line {
  tag: string;
  value: string;
  xref?: string;
  children: Line[];
}
const tags: Record<string, EventKind> = {
  BIRT: "birth",
  DEAT: "death",
  BURI: "burial",
  CREM: "burial",
  MARR: "marriage",
  RESI: "residence",
  OCCU: "occupation",
  BAPM: "baptism",
  CHR: "baptism",
  CENS: "census",
  WILL: "will",
  MARB: "marriage_banns",
  EMIG: "migration",
  IMMI: "migration",
  EVEN: "other",
};
const mediaTypes = new Map([
  ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["png", "image/png"],
  ["webp", "image/webp"], ["gif", "image/gif"], ["tif", "image/tiff"],
  ["tiff", "image/tiff"], ["pdf", "application/pdf"],
]);
const children = (line: Line, tag: string) => line.children.filter((c) => c.tag === tag);
const field = (line: Line, tag: string) => children(line, tag)[0]?.value;
function restriction(line: Line) {
  for (const node of children(line, "RESN")) {
    for (const part of node.value.split(",")) {
      const value = part.trim().toUpperCase();
      if (value === "CONFIDENTIAL" || value === "PRIVACY") return value;
    }
  }
  return undefined;
}
function parseLines(text: string, warnings: string[]) {
  const roots: Line[] = [],
    stack: Line[] = [];
  for (const [i, raw] of text
    .replace(/^\uFEFF/, "")
    .split(/\r\n?|\n/)
    .entries()) {
    if (!raw.trim()) continue;
    const parts = /^(\d+)\s+(?:(@[^@\s]+@)\s+)?([\w]+)(?:[ \t](.*))?$/.exec(raw.trimStart());
    if (!parts || Number(parts[1]) > stack.length) {
      warnings.push("Malformed GEDCOM line " + (i + 1));
      continue;
    }
    const level = Number(parts[1]);
    const node: Line = {
      tag: parts[3]!.toUpperCase(),
      value: (parts[4] ?? "").replaceAll("@@", "@"),
      xref: parts[2],
      children: [],
    };
    stack.length = level;
    const parent = stack.at(-1);
    if (parent && (node.tag === "CONT" || node.tag === "CONC"))
      parent.value += (node.tag === "CONT" ? "\n" : "") + node.value;
    else (parent?.children ?? roots).push(node);
    stack.push(node);
  }
  return roots;
}

export type GedcomEncoding = "utf-16le" | "utf-16be" | "windows-1252" | "utf-8";

/**
 * Sniff GEDCOM byte encoding without relying on DOM/Node globals so `@found/core`
 * stays dependency-free while both the CLI and Web Worker share one rule.
 */
export function detectGedcomEncoding(bytes: Uint8Array): {
  encoding: GedcomEncoding;
  warning?: string;
} {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: "utf-16le" };
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: "utf-16be" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: "utf-8" };
  }
  const probeLen = Math.min(bytes.length, 4096);
  let head = "";
  for (let i = 0; i < probeLen; i++) head += String.fromCharCode(bytes[i] ?? 0);
  const charMatch = /(?:^|[\r\n])1[ \t]+CHAR[ \t]+([^\r\n]+)/i.exec(head);
  const declared = charMatch?.[1]?.trim().toUpperCase();
  if (declared === "ANSI" || declared === "WINDOWS-1252" || declared === "CP1252" || declared === "IBMPC") {
    return { encoding: "windows-1252" };
  }
  if (declared === "ANSEL") {
    return {
      encoding: "utf-8",
      warning: "GEDCOM declares CHAR ANSEL, which is not natively decoded; convert to UTF-8 if accents look garbled.",
    };
  }
  return { encoding: "utf-8" };
}

export function parseGedcomToArchive(
  text: string,
  opts: { archiveId?: string; title?: string; probandId?: string } = {},
) {
  const archive = emptyArchive(opts.archiveId ?? "gedcom", opts.title ?? "GEDCOM import");
  const warnings: string[] = [];
  const roots = parseLines(text, warnings);
  const place = registerPlaces(archive);
  const records = new Map<string, Line>();
  for (const line of roots)
    if (line.xref) {
      if (records.has(line.xref)) warnings.push("Duplicate GEDCOM pointer " + line.xref);
      records.set(line.xref, line);
    }
  const people = new Map<string, PrivatePerson>();
  const families = new Map<
    string,
    { record?: Line; parents: Set<string>; children: Map<string, RelationshipKind> }
  >();
  function family(ref: string) {
    if (!families.has(ref)) families.set(ref, { parents: new Set(), children: new Map() });
    return families.get(ref)!;
  }
  function notes(line: Line) {
    return [...children(line, "NOTE"), ...children(line, "SNOTE")].flatMap((n) => {
      const note = records.get(n.value) ?? n;
      return restriction(n) || restriction(note) ? [] : [note.value];
    });
  }
  const media = new Map<string, PrivateMediaItem>();
  const restrictedMediaPaths = new Set<string>();
  const normalizeMediaPath = (src: string) =>
    src.replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "").toLowerCase();
  function linkMedia(node: Line, personId: string, enclosingRestricted = false) {
    const object = records.get(node.value.trim()) ?? node;
    const nodeRestricted = enclosingRestricted || Boolean(restriction(node) || restriction(object));
    for (const file of children(object, "FILE")) {
      const src = file.value.trim();
      if (!src) continue;
      const isRestricted = nodeRestricted || Boolean(restriction(file));
      const norm = normalizeMediaPath(src);
      if (isRestricted) {
        restrictedMediaPaths.add(norm);
        continue;
      }
      let item = media.get(src);
      if (!item) {
        const ext = src.split(".").at(-1)!.toLowerCase();
        const mimeType = mediaTypes.get(ext) ?? "application/octet-stream";
        item = {
          id: "media_" + (media.size + 1),
          src,
          category: mimeType.startsWith("image/") ? "portrait" : "document",
          mimeType,
          privateCaption: field(file, "TITL") || field(object, "TITL") || src.split(/[\\/]/).at(-1)!,
          mentions: [],
          exifStripped: false,
        };
        media.set(src, item);
        archive.media.push(item);
      }
      if (!item.mentions.includes(personId)) item.mentions.push(personId);
    }
  }
  const sources = new Map<string, string>();
  function cite(node: Line, ids: string[]) {
    const refs = children(node, "SOUR").flatMap((s) => {
      const record = records.get(s.value);
      if (restriction(s) || (record && restriction(record))) return [];
      const title = (record && field(record, "TITL")) || s.value;
      const citation = [(record && field(record, "TEXT")) || title, field(s, "PAGE")]
        .filter(Boolean)
        .join(", ");
      let id = sources.get(citation);
      if (!id) {
        id = "src_" + (sources.size + 1);
        sources.set(citation, id);
        archive.sources.push({ id, title, tier: "secondary", citation, personIds: [] });
      }
      const source = archive.sources.find((src) => src.id === id)!;
      source.personIds = [...new Set([...source.personIds!, ...ids])];
      return id;
    });
    return refs.length ? refs : undefined;
  }
  function event(line: Line, ids: string[]) {
    const kind = tags[line.tag]!;
    const dateNode = children(line, "DATE")[0];
    const placeNode = children(line, "PLAC")[0];
    const raw = dateNode && !restriction(dateNode) ? dateNode.value.trim() : undefined;
    const label = placeNode && !restriction(placeNode) ? placeNode.value.trim() : undefined;
    const date = raw ? parseFuzzyDate(raw) : undefined;
    const placeId = label ? place(label) : undefined;
    const privateOnly = Boolean(restriction(line));
    const e: PrivateEvent = {
      id: "ev_" + (archive.events.length + 1),
      personIds: ids,
      kind,
      date,
      placeId,
      placeLabel: label,
      privateOnly: privateOnly || undefined,
      privateDescription:
        [line.value.trim().toUpperCase() === "Y" ? "" : line.value, ...notes(line)].filter(Boolean).join("\n") ||
        undefined,
      epistemic: "documented",
      sourceIds: privateOnly ? undefined : cite(line, ids),
    };
    for (const obje of children(line, "OBJE")) {
      for (const id of ids) linkMedia(obje, id, privateOnly);
    }
    archive.events.push(e);
    return e;
  }
  for (const line of roots.filter((r) => r.tag === "INDI")) {
    const ref = line.xref ?? "@missing_" + people.size + "@";
    const dup = people.get(ref);
    if (dup) {
      // Fail closed if a duplicate INDI record carries a privacy restriction or media reference.
      const dupResn = restriction(line) ?? children(line, "NAME").map(restriction).find(Boolean);
      if (dupResn) dup.restriction = dup.restriction ?? dupResn;
      for (const node of line.children) {
        if (node.tag === "OBJE") linkMedia(node, dup.id, Boolean(dup.restriction));
        else if (Object.hasOwn(tags, node.tag)) {
          const evResn = Boolean(dup.restriction || restriction(node));
          for (const obje of children(node, "OBJE")) linkMedia(obje, dup.id, evResn);
        }
      }
      continue;
    }
    const name = field(line, "NAME") ?? "";
    const [given, surname] = name.split("/");
    const sex = field(line, "SEX");
    const p: PrivatePerson = {
      id: "p_" + ref.slice(1, -1),
      displayName: name.replaceAll("/", "").trim() || "Unknown",
      givenName: given?.trim() || undefined,
      surname: surname?.trim() || undefined,
      nameVariants: children(line, "NAME")
        .slice(1)
        .map((n) => n.value.replaceAll("/", "").trim()),
      livingStatus: "unknown",
      restriction: restriction(line) ?? children(line, "NAME").map(restriction).find(Boolean),
      sex: sex === "F" || sex === "M" ? sex : "U",
      epistemic: "documented",
      confidence: "medium",
      researchStatus: "partial",
      privateNotes: notes(line),
    };
    people.set(ref, p);
    archive.people.push(p);
    archive.probandId ||= p.id;
    p.sourceIds = cite(line, [p.id]);
    for (const node of line.children) {
      if (node.tag === "OBJE") linkMedia(node, p.id, Boolean(p.restriction));
      if (node.tag === "SOUR") {
        const sourResn = Boolean(p.restriction || restriction(node));
        for (const obje of children(node, "OBJE")) linkMedia(obje, p.id, sourResn);
      }
      if (node.tag === "FAMS") family(node.value.trim()).parents.add(p.id);
      if (node.tag === "FAMC") {
        const links = family(node.value.trim()).children;
        const pedigree = field(node, "PEDI")?.trim().toUpperCase();
        if (pedigree === "ADOPTED") links.set(p.id, "adoptive_parent");
        else if (pedigree === "STEP" || pedigree === "FOSTER") links.set(p.id, "step_parent");
        else if (!links.has(p.id)) links.set(p.id, "biological_parent");
      }
      const value = node.value.trim().toUpperCase();
      if (!Object.hasOwn(tags, node.tag) || value === "N") continue;
      // An empty death/burial/cremation event (or one whose only date/place is restricted)
      // must not become proof of death to the living solver.
      const isDeathLike = node.tag === "DEAT" || node.tag === "BURI" || node.tag === "CREM";
      const hasPublicDate = children(node, "DATE").some((d) => !restriction(d) && d.value.trim());
      const hasPublicPlace = children(node, "PLAC").some((pl) => !restriction(pl) && pl.value.trim());
      if (isDeathLike && value !== "Y" && !hasPublicDate && !hasPublicPlace) continue;
      const e = event(node, [p.id]);
      if (e.privateOnly) continue;
      if (e.kind === "birth") {
        p.birth = e.date;
        p.birthPlaceId = e.placeId;
      }
      if (e.kind === "death") {
        p.death = e.date;
        p.deathPlaceId = e.placeId;
      }
      if (node.tag === "BURI") p.burialPlaceId = e.placeId;
      // Dated evidence stays relative to the projection's reference year, but an
      // affirmative Y or place with no parseable years still proves death.
      const hasBoundedOrDatedYear = e.date?.earliestYear != null || e.date?.latestYear != null;
      if (
        (e.kind === "death" || e.kind === "burial") &&
        !hasBoundedOrDatedYear &&
        (value === "Y" || Boolean(e.placeId))
      )
        p.livingStatus = "deceased";
      if (e.kind === "occupation") p.occupation = node.value;
    }
  }
  for (const line of roots.filter((r) => r.tag === "FAM")) {
    const f = family(line.xref ?? "@missing_family_" + families.size + "@");
    f.record = line;
    for (const child of line.children) {
      if (!["HUSB", "WIFE", "CHIL"].includes(child.tag)) continue;
      const person = people.get(child.value.trim());
      if (!person) warnings.push("Missing individual " + child.value);
      else if (child.tag !== "CHIL") f.parents.add(person.id);
      else if (!f.children.has(person.id)) f.children.set(person.id, "biological_parent");
    }
  }
  for (const [ref, f] of families) {
    if (!f.record) warnings.push("Missing family record " + ref);
    const famRestricted = Boolean(f.record && restriction(f.record));
    const pair = [...f.parents];
    if (f.record) {
      const famPeople = [...pair, ...f.children.keys()];
      for (const obje of children(f.record, "OBJE")) {
        for (const pid of famPeople) linkMedia(obje, pid, famRestricted);
      }
    }
    if (famRestricted) continue;
    const marr = f.record && children(f.record, "MARR").find((n) => !restriction(n) && n.value.trim().toUpperCase() !== "N");
    const marriage = marr && pair.length ? event(marr, pair) : undefined;
    if (pair.length >= 2)
      archive.relationships.push({
        id: "r_" + archive.relationships.length,
        kind: "spouse",
        fromId: pair[0]!,
        toId: pair[1]!,
        startDate: marriage?.date,
        placeId: marriage?.placeId,
        epistemic: "documented",
        sourceIds: marriage?.sourceIds,
      });
    for (const fromId of pair)
      for (const [toId, kind] of f.children)
        archive.relationships.push({
          id: "r_" + archive.relationships.length,
          kind,
          fromId,
          toId,
          epistemic: "documented",
        });
  }
  const restrictedPeople = new Set(archive.people.filter((p) => p.restriction).map((p) => p.id));
  if (restrictedMediaPaths.size > 0 || restrictedPeople.size > 0) {
    archive.media = archive.media.filter(
      (m) =>
        !restrictedMediaPaths.has(normalizeMediaPath(m.src)) &&
        !m.mentions.some((id) => restrictedPeople.has(id)),
    );
  }
  if (archive.people.length > 0) {
    const parentsOf = new Map<string, string[]>();
    const bioParentsOf = new Map<string, string[]>();
    for (const r of archive.relationships) {
      if (!r.kind.endsWith("_parent")) continue;
      const list = parentsOf.get(r.toId);
      if (list) list.push(r.fromId);
      else parentsOf.set(r.toId, [r.fromId]);
      if (r.kind === "biological_parent") {
        const bio = bioParentsOf.get(r.toId);
        if (bio) bio.push(r.fromId);
        else bioParentsOf.set(r.toId, [r.fromId]);
      }
    }
    const byId = new Map(archive.people.map((p) => [p.id, p]));
    if (opts.probandId && byId.has(opts.probandId)) {
      archive.probandId = opts.probandId;
    } else if (archive.probandId && (parentsOf.get(archive.probandId)?.length ?? 0) === 0 && parentsOf.size > 0) {
      // Ancestor-first export: pick the person with the deepest recorded pedigree
      // (cycle-safe BFS), breaking ties by latest birth year then file order.
      const pedigreeDepth = (startId: string): number => {
        const visited = new Set<string>([startId]);
        let frontier = [startId];
        let depth = 0;
        while (frontier.length > 0) {
          const next: string[] = [];
          for (const id of frontier) {
            for (const pid of parentsOf.get(id) ?? []) {
              if (!visited.has(pid)) {
                visited.add(pid);
                next.push(pid);
              }
            }
          }
          if (next.length > 0) depth++;
          frontier = next;
        }
        return depth;
      };
      let bestId = archive.probandId;
      let bestDepth = 0;
      let bestYear = -Infinity;
      for (const p of archive.people) {
        if (!parentsOf.has(p.id)) continue;
        const depth = pedigreeDepth(p.id);
        const year = p.birth?.sortYear ?? p.birth?.latestYear ?? p.birth?.earliestYear ?? -Infinity;
        if (depth > bestDepth || (depth === bestDepth && year > bestYear)) {
          bestDepth = depth;
          bestYear = year;
          bestId = p.id;
        }
      }
      archive.probandId = bestId;
    }
    // Assign cycle-safe minimum ancestor generation (1 = proband) via BFS over biological parents.
    if (archive.probandId) {
      const queue: Array<{ id: string; gen: number }> = [{ id: archive.probandId, gen: 1 }];
      const seen = new Set<string>([archive.probandId]);
      for (let i = 0; i < queue.length; i++) {
        const { id, gen } = queue[i]!;
        const person = byId.get(id);
        if (person) person.generation = gen;
        for (const pid of bioParentsOf.get(id) ?? []) {
          if (!seen.has(pid)) {
            seen.add(pid);
            queue.push({ id: pid, gen: gen + 1 });
          }
        }
      }
    }
  }
  if (!archive.people.length) warnings.push("No individuals found");
  return { archive, warnings };
}

export function exportArchiveToGedcom(data: PrivateArchive | PublishedBundle): string {
  assertSupportedSchemaVersion(data.schemaVersion);
  const lines = ["0 HEAD", "1 SOUR Found", "1 GEDC", "2 VERS 7.0"];
  const refs = new Map(data.people.map((p, i) => [p.id, "@I" + (i + 1) + "@"]));
  const places = new Map(data.places.map((p) => [p.id, p.canonicalName]));
  const sources = new Map(data.sources.map((s, i) => [s.id, "@S" + (i + 1) + "@"]));
  function write(level: number, tag: string, value?: string) {
    const [first, ...rest] = (value ?? "").replaceAll("@", "@@").split(/\r\n?|\n/);
    lines.push(level + " " + tag + (first ? " " + first : ""));
    for (const part of rest) lines.push(level + 1 + " CONT" + (part ? " " + part : ""));
  }
  function cite(level: number, ids?: string[]) {
    for (const id of ids ?? []) if (sources.has(id)) lines.push(level + " SOUR " + sources.get(id));
  }
  function writeEvent(e: PrivateEvent | PublicEvent) {
    const tag = Object.keys(tags).find((k) => tags[k] === e.kind) ?? "EVEN";
    const description =
      "privateDescription" in e
        ? e.privateDescription
        : "description" in e
          ? e.description
          : undefined;
    const writeYes =
      tag !== "OCCU" &&
      ((!e.date && !e.placeId) ||
        (e.kind === "death" &&
          e.date?.earliestYear == null &&
          e.date?.latestYear == null &&
          e.personIds.some((id) => {
            const owner = data.people.find((p) => p.id === id);
            return owner && "livingStatus" in owner && owner.livingStatus === "deceased";
          })));
    write(1, tag, tag === "OCCU" ? description : writeYes ? "Y" : "");
    if ("privateOnly" in e && e.privateOnly) write(2, "RESN", "PRIVACY");
    if (e.date) write(2, "DATE", e.date.raw);
    const label = e.placeLabel ?? places.get(e.placeId ?? "");
    if (label) write(2, "PLAC", label);
    if (description && tag !== "OCCU") write(2, "NOTE", description);
    cite(2, e.sourceIds);
  }
  const families = new Map<string, { ref: string; parents: string[]; children: Map<string, RelationshipKind> }>();
  function family(parents: string[]) {
    const key = JSON.stringify([...parents].sort());
    if (!families.has(key))
      families.set(key, { ref: "@F" + (families.size + 1) + "@", parents, children: new Map() });
    return families.get(key)!;
  }
  for (const r of data.relationships)
    if (r.kind === "spouse" || r.kind === "partner") family([r.fromId, r.toId]);
  for (const p of data.people) {
    for (const kind of ["biological_parent", "adoptive_parent", "step_parent"] as const) {
      const parents = data.relationships
        .filter((r) => r.toId === p.id && r.kind === kind)
        .map((r) => r.fromId);
      if (parents.length) family(parents).children.set(p.id, kind);
    }
  }
  for (const p of data.people) {
    lines.push("0 " + refs.get(p.id) + " INDI");
    if ("restriction" in p && p.restriction) write(1, "RESN", p.restriction);
    write(
      1,
      "NAME",
      p.surname
        ? (p.givenName ?? p.displayName.replace(p.surname, "").trim()) + " /" + p.surname + "/"
        : p.displayName,
    );
    for (const name of p.nameVariants ?? []) write(1, "NAME", name);
    if (p.sex) write(1, "SEX", p.sex);
    const events = data.events.filter(
      (e) => e.personIds.includes(p.id) && (e.kind !== "marriage" || e.personIds.length === 1),
    );
    for (const e of events) writeEvent(e);
    for (const [kind, date, placeId] of [
      ["birth", p.birth, p.birthPlaceId],
      ["death", p.death, p.deathPlaceId],
      ["burial", undefined, p.burialPlaceId],
    ] as const) {
      if (
        (date ||
          placeId ||
          (kind === "death" && "livingStatus" in p && p.livingStatus === "deceased")) &&
        !events.some((e) => e.kind === kind)
      )
        writeEvent({ id: "", kind, date, placeId, personIds: [p.id], epistemic: p.epistemic });
    }
    if (p.occupation && !events.some((e) => e.kind === "occupation"))
      write(1, "OCCU", p.occupation);
    if ("privateNotes" in p) for (const note of p.privateNotes ?? []) write(1, "NOTE", note);
    if ("summary" in p && p.summary) write(1, "NOTE", p.summary);
    cite(1, p.sourceIds);
    for (const f of families.values()) {
      const kind = f.children.get(p.id);
      if (kind) {
        lines.push("1 FAMC " + f.ref);
        if (kind === "adoptive_parent") write(2, "PEDI", "ADOPTED");
        if (kind === "step_parent") write(2, "PEDI", "STEP");
      }
      if (f.parents.includes(p.id)) lines.push("1 FAMS " + f.ref);
    }
  }
  for (const f of families.values()) {
    lines.push("0 " + f.ref + " FAM");
    const roles = new Set<string>();
    for (const id of f.parents) {
      let role = data.people.find((p) => p.id === id)?.sex === "F" ? "WIFE" : "HUSB";
      if (roles.has(role)) role = role === "WIFE" ? "HUSB" : "WIFE";
      roles.add(role);
      lines.push("1 " + role + " " + refs.get(id));
    }
    const event = data.events.find(
      (e) =>
        e.kind === "marriage" &&
        f.parents.length === 2 &&
        f.parents.every((id) => e.personIds.includes(id)),
    );
    const spouse = data.relationships.find(
      (r) => r.kind === "spouse" && f.parents.includes(r.fromId) && f.parents.includes(r.toId),
    );
    if (event) writeEvent(event);
    else if (spouse)
      writeEvent({
        id: "",
        kind: "marriage",
        personIds: f.parents,
        epistemic: spouse.epistemic,
        date: spouse.startDate,
        placeId: spouse.placeId,
        sourceIds: spouse.sourceIds,
      });
    for (const id of f.children.keys()) lines.push("1 CHIL " + refs.get(id));
  }
  for (const s of data.sources) {
    lines.push("0 " + sources.get(s.id) + " SOUR");
    write(1, "TITL", s.title);
    if (s.citation !== s.title) write(1, "TEXT", s.citation);
  }
  return [...lines, "0 TRLR", ""].join("\r\n");
}
