import { expect, test } from "bun:test";
import {
  adaptGenealogySnapshot,
  applyContentOverlay,
  auditArchive,
  calibrateUncertaintyKm,
  collectProtectedLivingNames,
  computeContentHash,
  computeMigrationCorridors,
  createDemoArchive,
  createDemoBundle,
  createReviewedText,
  explainLivingStatuses,
  exportArchiveToGedcom,
  lookupOfflinePlace,
  parseFuzzyDate as date,
  parseGedcomToArchive,
  projectContentOverlay,
  projectToPublicBundle,
  redactPii,
  redactor,
  resolveLivingStatus,
  scanner,
  scanTextForPii,
  SchemaDowngradeError,
  streetAddressPattern,
  validateContentOverlay,
  validatePublishedBundle,
  verifyReviewedText,
  type PrivateArchive,
  type PrivateContentOverlay,
  type PrivatePerson,
  type Relationship,
} from "../src";

const strict = { mode: "public-strict", referenceYear: 2026 } as const;
const family = { ...strict, mode: "family-passcode" } as const;
const reviewed = (text: string) => createReviewedText(text, "Editor", "2026-01-01T00:00:00Z");
function person(id: string, changes: Partial<PrivatePerson> = {}): PrivatePerson {
  return {
    id,
    displayName: "Relative " + id,
    livingStatus: "unknown",
    researchStatus: "partial",
    epistemic: "documented",
    confidence: "medium",
    ...changes,
  };
}
function parent(fromId: string, toId: string): Relationship {
  return {
    id: "link_" + fromId + "_" + toId,
    fromId,
    toId,
    kind: "biological_parent",
    epistemic: "verified",
  };
}
function archive(...people: PrivatePerson[]): PrivateArchive {
  return {
    kind: "private-archive",
    schemaVersion: 1,
    generatedAt: "2026-01-01",
    archiveId: "test",
    title: "Test",
    probandId: people[0]!.id,
    people,
    events: [],
    places: [],
    sources: [],
    relationships: [],
    media: [],
    stories: [],
  };
}

test("newer versions fail before shape checks, including private input", () => {
  const a = archive(person("p"));
  a.schemaVersion = 2;
  expect(() => validatePublishedBundle({ schemaVersion: 2 })).toThrow(SchemaDowngradeError);
  expect(() => projectToPublicBundle(a, strict)).toThrow(SchemaDowngradeError);
  expect(() => auditArchive(a)).toThrow(SchemaDowngradeError);
  expect(() => exportArchiveToGedcom(a)).toThrow(SchemaDowngradeError);
  for (const version of [0, 1.5, "1", undefined])
    expect(() => validatePublishedBundle({ schemaVersion: version })).toThrow();
  expect(() => validatePublishedBundle(archive(person("p")))).toThrow();
});

test("exact dates, dual years, open bounds and invalid calendar days", () => {
  for (const [raw, year, month, day] of [
    ["17 Jun 1908", 1908, 6, 17],
    ["1855-03-14", 1855, 3, 14],
    ["7 Nov 1904", 1904, 11, 7],
  ] as const)
    expect(date(raw)).toMatchObject({
      raw,
      qualifier: "exact",
      month,
      day,
      earliestYear: year,
      latestYear: year,
    });
  for (const raw of ["ABT 1700", "c. 1700", "circa 1700"])
    expect(date(raw)).toMatchObject({ qualifier: "about", earliestYear: 1698, latestYear: 1702 });
  expect(date("BEF 1900").latestYear).toBe(1899);
  expect(date("BEF 7 Nov 1904").latestYear).toBe(1904);
  expect(date("AFT 1850").latestYear).toBeUndefined();
  expect(date("BET 1880 AND 1898")).toMatchObject({
    earliestYear: 1880,
    latestYear: 1898,
    sortYear: 1889,
  });
  for (const raw of ["1750/51", "1628/29", "1699/00", "3 MAR 1750/51"]) {
    const d = date(raw);
    expect(d.calendar).toBe("dual_dated");
    expect(d.latestYear! - d.earliestYear!).toBe(1);
  }
  for (const raw of [
    "",
    "31 Feb 1850",
    "1750/57",
    "about the spring",
    "1900-02-29",
    "BET 1800 AND 1700",
  ])
    expect(date(raw).qualifier).toBe("unknown");
});

test("gazetteer resolves county, state, accent and country variants and orders routes in map coordinates", () => {
  expect(
    (["exact", "city", "county", "region", "country"] as const).map(calibrateUncertaintyKm),
  ).toEqual([0.25, 8, 35, 140, 450]);
  expect(lookupOfflinePlace("Chicago, Cook Co., IL, USA")).toMatchObject({
    locality: "Chicago",
    region: "Illinois",
    precision: "city",
  });
  expect(lookupOfflinePlace("Jefferson County, AL")).toMatchObject({
    precision: "county",
    region: "Alabama",
  });
  expect(lookupOfflinePlace("Schonau, Baden, Germany")?.locality).toBe("Schönau");
  for (const name of "MO AL FL IL NJ PA VA NC OH WI KY MD Amsterdam Utrecht Leeuwarden Beulake Overijssel Friesland Sherborne Dorchester Dorset Ipswich Suffolk London Campagna Salerno Calabria Lecce Berlin Heidelberg Baden Schönau Palatinate Galway Ulster".split(
    " ",
  ))
    expect(lookupOfflinePlace(name)?.lat).toBeNumber();
  expect(lookupOfflinePlace("Not a town")).toBeNull();
  const a = archive(person("a", { ahnentafel: 2 }), person("b", { ahnentafel: 1 }));
  a.places = ["Amsterdam", "London", "Chicago"].map((id) => ({
    id,
    ...lookupOfflinePlace(id)!,
  })) as typeof a.places;
  for (const [who, placeId, year] of [
    ["a", "London", "1880"],
    ["a", "Amsterdam", "1860"],
    ["b", "Chicago", "1899"],
  ] as const)
    a.events.push({
      id: "e" + year,
      personIds: [who],
      kind: "residence",
      placeId,
      date: date(year),
      epistemic: "documented",
    });
  const routes = computeMigrationCorridors(a.people, a.events, a.places);
  expect(routes.map((r) => r.toPlaceId)).toEqual(["London", "Chicago"]);
  expect(routes[0]?.fromCoords).toEqual([4.9, 52.37]);
});

test("FNV-1a, review state and changed text", () => {
  expect(computeContentHash("hello")).toBe("a430d84680aabd0b");
  const rt = reviewed("Ægir 🐦");
  expect(verifyReviewedText(rt)).toBeTrue();
  expect(verifyReviewedText({ ...rt, text: rt.text + "!" })).toBeFalse();
  expect(verifyReviewedText({ ...rt, state: "proposed" })).toBeFalse();
});

test("conservative living solver propagates the youngest reliable child and refuses cycles", () => {
  const p = person("parent"),
    c = person("child"),
    g = person("grandchild", { birth: date("1939") });
  const a = archive(p, c, g);
  a.relationships = [parent(p.id, c.id), parent(c.id, g.id)];
  const resolve = () => resolveLivingStatus(p, a, 2026);
  expect(resolve()).toBe("deceased");
  g.birth = date("1940");
  expect(resolve()).toBe("presumed_living");
  c.birth = date("1910");
  a.relationships[0]!.epistemic = "disputed";
  expect(resolve()).toBe("presumed_living");
  a.relationships[0]!.epistemic = "verified";
  a.relationships.push(parent(g.id, p.id));
  expect(resolve()).toBe("presumed_living");
  a.events.push({ id: "ev", kind: "death", personIds: [p.id], epistemic: "disputed" });
  expect(resolve()).toBe("presumed_living");
  a.events[0]!.epistemic = "verified";
  expect(resolve()).toBe("deceased");
  p.livingStatus = "living";
  expect(resolve()).toBe("living");
});

test("age and publication monotonicity across a grid of birth bounds, later children and death evidence", () => {
  for (const birth of [
    undefined,
    "AFT 1800",
    "BEF 1916",
    "1801",
    "1915",
    "1916",
    "ABT 1915",
    "1990",
  ]) {
    const p = person("p", { birth: birth ? date(birth) : undefined });
    const c = person("c");
    const a = archive(p, c);
    const publish = () => !projectToPublicBundle(a, strict).people[0]!.isLiving;
    expect(publish()).toBe(["BEF 1916", "1801", "1915"].includes(birth ?? ""));
    a.relationships = [parent("p", "c")];
    let wasPublic = true;
    for (let year = 1880; year <= 2010; year += 5) {
      c.birth = date(String(year));
      const nowPublic = publish();
      expect(!nowPublic || wasPublic).toBeTrue();
      wasPublic = nowPublic;
      p.death = date("2012");
      expect(publish()).toBeTrue();
      p.livingStatus = "living";
      expect(publish()).toBeFalse();
      p.death = undefined;
      p.livingStatus = "unknown";
    }
  }
});

test("PII scanner recognizes private identifiers, streets, phones and literal Unicode aliases", () => {
  const text = "999-00-0001, a@example.invalid, +1 (555) 010-9000, 42 North Birch St., ZÖE (ZZ)";
  const scan = scanTextForPii(text, ["Zöe (ZZ)"]);
  expect(scan.findings.map((f) => f.kind)).toEqual([
    "ssn",
    "email",
    "phone",
    "address",
    "living_name",
  ]);
  expect(scanTextForPii("Born in 1890, moved in 1912.").clean).toBeTrue();
});

test("protected names include short forms, escape braces and ignore placeholder labels", () => {
  const a = archive(
    person("p", { displayName: "Mary Elizabeth Smith", nameVariants: ["Jane {Q}"] }),
    person("q", { displayName: "Unknown", nameVariants: ["Unnamed", "Living Relative", "Unnamed Relative", "[Unknown]"] }),
    person("h", { livingStatus: "deceased", publicSummary: reviewed("Mary Smith visited.") }),
  );
  const names = collectProtectedLivingNames(a.people, new Set(["p", "q"]));
  expect(names).toEqual(["Mary Elizabeth Smith", "Mary Smith", "Jane {Q}"]);
  expect(scanTextForPii("Jane {Q} and Smith, Mary", names).findings).toHaveLength(2);
  a.title = "Unknown";
  const b = projectToPublicBundle(a, strict);
  expect(b.title).toBe("Unknown");
  expect(b.people[2]?.summary).toBeUndefined();
});

test("street suffixes distinguish capitalized addresses from dates and saints", () => {
  for (const prose of ["1842 at St. Mary's Church", "1842 in the town of St. Louis",
    "1861 and fought all the way", "1842 Near Old Mill Road", "1842 Parish St. Louis"])
    expect(scanTextForPii(prose).clean).toBeTrue();
  for (const address of ["77 Birch Street", "42B North 3rd Ave.", "123 École RD", "8 St. Louis Way"])
    expect(scanTextForPii(address).findings[0]?.kind).toBe("address");
});

test("compiled scanner and redactor are reusable and isolated from streetAddressPattern lastIndex", () => {
  const names = ["Mary Smith", "Zöe (ZZ)"];
  const scan = scanner(names);
  const redact = redactor(names);
  const samples = [
    "999-00-0001, a@example.invalid, +1 (555) 010-9000, 42 North Birch St., Mary Smith and ZÖE (ZZ)",
    "Smith, Mary at 77 Birch Street (second call)",
    "https://example.invalid/photos/Mary%20Smith.jpg",
  ];
  // Simulate an external caller mutating the exported global regex's lastIndex.
  streetAddressPattern.lastIndex = 0;
  expect(streetAddressPattern.exec("42 North Birch St. extra")).not.toBeNull();
  expect(streetAddressPattern.lastIndex).toBeGreaterThan(0);
  try {
    for (let pass = 0; pass < 3; pass++) {
      for (const sample of samples) {
        expect(scan(sample)).toEqual(scanTextForPii(sample, names));
        expect(redact(sample)).toBe(redactPii(sample, names));
      }
    }
    expect(scan("42 North Birch St.").findings.map((f) => f.kind)).toEqual(["address"]);
    expect(redact("42 North Birch St.")).toBe("[street address omitted]");
  } finally {
    streetAddressPattern.lastIndex = 0;
  }
});

test("whitelist projection excludes stale, unreviewed, indirect and nested leaks in both modes", () => {
  const secret = "Sensitive canary";
  const p = person("p", {
    displayName: "Aster Vale",
    nameVariants: ["A. Vale"],
    birth: date("1999"),
    birthPlaceId: "home",
    privateSummary: secret,
    consentedForFamilyView: true,
    publicSummary: reviewed("Editor approved"),
  });
  const q = person("q", { displayName: "No Consent", livingStatus: "living" });
  const h = person("h", {
    livingStatus: "deceased",
    birth: date("1800"),
    privateNotes: [secret],
    privateIdentifiers: [{ kind: "historical_ssn", value: "999-00-0001" }],
    publicSummary: { ...reviewed("Original"), text: secret },
    reviewedWarmWith: reviewed("Ask No Consent"),
    notableHighlight: secret,
    occupation: "contact@example.invalid",
    tags: ["999-00-0001", "curator"],
  });
  const a = archive(p, q, h);
  Object.assign(h.birth!, { privateNotes: [secret] });
  a.subtitle = "With A. Vale";
  a.places.push({
    id: "home",
    canonicalName: "Private City",
    country: "USA",
    precision: "city",
    uncertaintyRadiusKm: 8,
  });
  a.relationships = [{ ...parent("h", "p"), startDate: date("1999"), placeId: "home" }];
  a.events.push(
    { id: "b", personIds: ["p", "h"], kind: "birth", date: p.birth, epistemic: "documented" },
    {
      id: "d",
      personIds: ["h"],
      kind: "other",
      reviewedDescription: reviewed("No Consent"),
      privateDescription: secret,
      epistemic: "documented",
    },
  );
  a.sources.push({
    id: "s",
    title: "Register",
    citation: "A record",
    quote: secret,
    tier: "direct",
  });
  a.media.push({
    id: "m",
    src: "media/print.jpg",
    category: "portrait",
    privateCaption: secret,
    reviewedCaption: reviewed("Print"),
    mimeType: "image/jpeg",
    mentions: ["h", "p"],
    exifStripped: true,
    consentedForFamilyView: true,
  });
  const result = projectToPublicBundle(a, strict);
  expect(result.people[0]?.displayName).toBe("Living Relative");
  expect(result.media).toHaveLength(0);
  expect(result.places).toHaveLength(0);
  expect(result.events).toHaveLength(1);
  expect(result.relationships[0]?.startDate).toBeUndefined();
  expect(result.stats.livingRedactedCount).toBe(2);
  expect(JSON.stringify(result)).not.toMatch(/Aster Vale|A\. Vale|1999|Private City/);
  const allowed = projectToPublicBundle(a, family);
  expect(allowed.people[0]?.displayName).toBe("Aster Vale");
  expect(allowed.people[0]?.birth).toBeUndefined();
  expect(allowed.media).toHaveLength(1);
  for (const b of [result, allowed])
    expect(JSON.stringify(b)).not.toMatch(
      /Sensitive canary|privateNotes|privateIdentifiers|privateSummary|No Consent|999-00-0001|contact@/,
    );
  a.media[0]!.consentedForFamilyView = false;
  expect(projectToPublicBundle(a, family).media).toHaveLength(0);
  const dropped = projectToPublicBundle(a, { ...strict, keepRedactedPlaceholders: false });
  expect(dropped.people.map((p) => p.id)).toEqual(["h"]);
  expect(dropped.relationships).toHaveLength(0);
  expect(dropped.probandId).toBe("h");
});

test("public loader rejects unknown nested keys, leaked persons, PII, and incomplete bundles", () => {
  const b = projectToPublicBundle(
    archive(person("p", { birth: date("1850") }), person("q")),
    strict,
  );
  expect(validatePublishedBundle(JSON.parse(JSON.stringify(b))).people).toHaveLength(2);
  expect(() => validatePublishedBundle({ ...b, events: undefined })).toThrow();
  expect(() => validatePublishedBundle({ ...b, title: "999-00-0001" })).toThrow();
  b.people[1]!.displayName = "Leaked";
  expect(() => validatePublishedBundle(b)).toThrow();
  b.people[1]!.displayName = "Living Relative";
  Object.assign(b.people[0]!.birth!, { privateDescription: "Injected" });
  expect(() => validatePublishedBundle(b)).toThrow();
});

test("provably deceased ancestor keeps own name when sharing a homonym with a hidden living descendant", () => {
  const grandfather = person("g1", {
    displayName: "Arthur Lindholm",
    givenName: "Arthur",
    surname: "Lindholm",
    birth: date("1860"),
    death: date("1920"),
    publicSummary: reviewed("Lived in Uppsala with grandson Arthur Lindholm."),
  });
  const father = person("f1", {
    displayName: "Arthur Lindholm",
    givenName: "Arthur",
    surname: "Lindholm",
    birth: date("1887-07-08"),
  });
  const livingSon = person("s1", {
    displayName: "Arthur Lindholm",
    givenName: "Arthur",
    surname: "Lindholm",
    livingStatus: "living",
  });
  const a = archive(grandfather, father, livingSon);
  a.relationships = [parent("g1", "f1"), parent("f1", "s1")];
  const out = projectToPublicBundle(a, strict);
  const byId = new Map(out.people.map((p) => [p.id, p]));
  expect(byId.get("g1")?.displayName).toBe("Arthur Lindholm");
  expect(byId.get("f1")?.displayName).toBe("Arthur Lindholm");
  expect(byId.get("s1")?.displayName).toBe("Living Relative");
  // Free-text prose mentioning the homonym is still scrubbed.
  expect(byId.get("g1")?.summary).toBeUndefined();
});

test("DAG and chronology audit catches contradictions, dangling refs and duplicate IDs", () => {
  const mother = person("m", { sex: "F", birth: date("1900"), death: date("1910") });
  const father = person("f", { sex: "M", birth: date("1890"), death: date("1910") });
  const child = person("c", { birth: date("1911"), death: date("1901") });
  const a = archive(mother, father, child);
  a.relationships = [parent("m", "c"), parent("f", "c")];
  expect(auditArchive(a).summary.chronologyErrors).toBe(3);
  child.birth = date("1913");
  expect(auditArchive(a).summary.chronologyErrors).toBe(3);
  child.birth = date("BET 1901 AND 1915");
  expect(auditArchive(a).ok).toBeTrue();
  a.relationships.push(parent("c", "m"), parent("missing", "f"));
  a.events.push({
    id: "e",
    personIds: ["absent"],
    placeId: "there",
    kind: "other",
    sourceIds: ["unknown"],
    epistemic: "documented",
  });
  a.media.push({
    id: "e",
    src: "test.jpg",
    mimeType: "image/jpeg",
    category: "document",
    mentions: ["ghost"],
    privateCaption: "",
  });
  const report = auditArchive(a);
  expect(report.ok).toBeFalse();
  expect(report.summary).toMatchObject({ cycles: 1, danglingRefs: 5 });
  expect(report.errors.some((e) => e.code === "duplicate_id")).toBeTrue();
});

for (const version of ["5.5.1", "7.0"])
  test("GEDCOM " + version + " pointers, notes and events survive import/export", () => {
    const text = [
      "0 HEAD",
      "1 GEDC",
      "2 VERS " + version,
      "0 @I1@ INDI",
      "1 NAME Élise /North/",
      "1 SEX F",
      "1 BIRT",
      "2 DATE 17 Jun 1850",
      "2 PLAC London, England",
      "2 SOUR @S1@",
      "1 OCCU Librarian",
      "1 RESI",
      "2 DATE 1875",
      "2 PLAC Chicago, IL",
      "1 NOTE Three",
      "2 CONC  books",
      "2 CONT Next line",
      "1 FAMS @F1@",
      "0 @I2@ INDI",
      "1 NAME Alex /Vale/",
      "1 SEX M",
      "1 DEAT",
      "2 DATE 1899",
      "1 BURI",
      "2 PLAC Chicago",
      "0 @I3@ INDI",
      "1 NAME Jean /Vale/",
      "1 FAMC @F1@",
      "0 @F1@ FAM",
      "1 HUSB @I2@",
      "1 WIFE @I1@",
      "1 CHIL @I3@",
      "1 MARR",
      "2 DATE 1874",
      "2 PLAC London",
      "0 @S1@ SOUR",
      "1 TITL Parish register",
      "0 TRLR",
    ];
    let result = parseGedcomToArchive("\uFEFF" + text.join("\r\n"), {
      archiveId: "example",
      title: "Example",
    });
    for (let i = 0; i < 2; i++) {
      const { archive: a, warnings } = result;
      expect(warnings).toEqual([]);
      expect(a.people).toHaveLength(3);
      expect(a.people[0]).toMatchObject({
        displayName: "Élise North",
        occupation: "Librarian",
        privateNotes: ["Three books\nNext line"],
      });
      expect(a.people[1]?.livingStatus).toBe("deceased");
      expect(a.sources[0]?.title).toBe("Parish register");
      expect(a.relationships.filter((r) => r.kind === "biological_parent")).toHaveLength(2);
      expect(a.events.map((e) => e.kind).sort()).toEqual([
        "birth",
        "burial",
        "death",
        "marriage",
        "occupation",
        "residence",
      ]);
      expect(auditArchive(a).ok).toBeTrue();
      result = parseGedcomToArchive(exportArchiveToGedcom(a));
    }
    expect(exportArchiveToGedcom(projectToPublicBundle(result.archive, strict))).not.toContain(
      "Three books",
    );
    expect(parseGedcomToArchive("0 HEAD\n3 bad\n0 TRLR").warnings.length).toBeGreaterThan(0);
  });

test("GEDCOM death and burial require affirmative evidence bounded by the reference year", () => {
  for (const tag of ["DEAT", "BURI"]) {
    for (const [detail, expected] of [
      ["", false], ["   n  \n2 DATE 1900", false], ["\n2 DATE AFT 1910", false],
      ["\n2 DATE 2070\n2 PLAC London", false], ["\n2 DATE uncertain", false],
      ["  y ", true], ["\n2 PLAC Dublin", true], ["\n2 DATE 2026", true],
    ] as const) {
      const { archive: a } = parseGedcomToArchive("0 @I1@ INDI\n1 " + tag + detail);
      expect(resolveLivingStatus(a.people[0]!, a, 2026) === "deceased").toBe(expected);
      if (!detail || detail.includes("n  ")) expect(a.events).toHaveLength(0);
      if (detail.includes("2026")) expect(resolveLivingStatus(a.people[0]!, a, 2025)).toBe("presumed_living");
    }
  }
});

test("GEDCOM keeps restrictions and non-biological parentage across a private round trip", () => {
  for (const pedigree of ["ADOPTED", "STEP", "FOSTER"]) {
    const { archive: a } = parseGedcomToArchive([
      "0 @I1@ INDI", "1 NAME Iris /Vale/", "1 FAMC @F1@", "2 PEDI " + pedigree,
      "1 BIRT", "2 DATE 1810", "1 RESN locked, confidential",
      "0 @I2@ INDI", "1 NAME Alex /Hill/",
      "0 @I3@ INDI", "1 NAME Morgan /Reed/", "1 DEAT Y", "1 RESN PRIVACY",
      "0 @I4@ INDI", "1 NAME Jo /Lane/", "1 DEAT Y", "1 RESI", "2 RESN PRIVACY",
      "2 PLAC Hidden Village", "0 @F1@ FAM", "1 HUSB @I2@", "1 CHIL @I1@",
    ].join("\n"));
    for (const data of [a, parseGedcomToArchive(exportArchiveToGedcom(a)).archive]) {
      expect(data.relationships[0]?.kind).toBe(pedigree === "ADOPTED" ? "adoptive_parent" : "step_parent");
      expect(resolveLivingStatus(data.people[1]!, data, 2026)).toBe("presumed_living");
      data.subtitle = "Remembered by Iris Vale";
      const b = projectToPublicBundle(data, strict);
      expect(JSON.stringify(b)).not.toMatch(/Iris|Morgan|Hidden Village|1810/);
      expect(b.people[3]?.displayName).toBe("Jo Lane");
    }
  }
});

test("GEDCOM links inline and shared photos without assuming permission or metadata removal", () => {
  const { archive: a } = parseGedcomToArchive([
    "0 @I1@ INDI", "1 DEAT Y", "1 OBJE", "2 FILE photos/one.jpg", "3 TITL Portrait",
    "1 OBJE @O1@", "0 @I2@ INDI", "1 OBJE @O1@", "0 @O1@ OBJE", "1 FILE group.png",
  ].join("\n"));
  expect(a.media).toHaveLength(2);
  expect(a.media[0]).toMatchObject({ src: "photos/one.jpg", mentions: ["p_I1"], privateCaption: "Portrait", mimeType: "image/jpeg", exifStripped: false });
  expect(a.media[1]).toMatchObject({ mentions: ["p_I1", "p_I2"], mimeType: "image/png", exifStripped: false });
  a.media[0]!.reviewedCaption = reviewed("Portrait");
  for (const flag of [false, undefined, true]) {
    a.media[0]!.exifStripped = flag;
    expect(projectToPublicBundle(a, strict).media).toHaveLength(flag ? 1 : 0);
  }
});

test("adapter keeps disputed vital records, URL secrets and children's births out of public data", () => {
  const a = adaptGenealogySnapshot({ tickets: [
    { id: "A1", name: "Mary Elizabeth Smith", birth: { date: "1800", grade: "candidate" },
      death: { date: "2000", epistemic: "disputed" } },
    { id: "A2", name: "Jo Hill", livingStatus: "deceased", sources: [
      "https://example.org/register?token=secret#private",
      { citation: "https://example.org/deed%3Ftoken=secret" },
      { url: "https://example.org/Mary%20Smith?token=secret" },
      { title: "Index", url: "https://example.org/Mary%2520Smith" },
    ], events: [
      { kind: "child_birth", date: "1999", place: "Secret Town" },
      { kind: "other", description: "Birth of daughter", date: "1998", place: "Private City" },
    ] },
  ] });
  expect(a.events.slice(0, 2).map((e) => e.epistemic)).toEqual(["candidate", "disputed"]);
  expect(resolveLivingStatus(a.people[0]!, a, 2026)).toBe("presumed_living");
  const b = projectToPublicBundle(a, strict);
  expect(b.sources[0]).toMatchObject({ title: "https://example.org/register", citation: "https://example.org/register" });
  expect(JSON.stringify(b)).not.toMatch(/token|#private|Mary|Smith|199[89]|Secret Town|Private City/);
});

test("adapter merges mixed waves, preserves conflicting evidence privately and matches all evidence prefixes", () => {
  const a = adaptGenealogySnapshot({
    tickets: [
      { id: "A-1", title: "Child", status: "living" },
      {
        id: "A-2",
        title: "[Unknown] (1855–1920)",
        summary: "Historical SSN 999-00-0001",
        status: "cold",
      },
      { id: "A-3", title: "Other parent", status: "partial" },
    ],
    waveManifests: [
      [
        {
          ahnentafel: 2,
          name: "Emil North",
          confidence: "high",
          status: "partial",
          warmWith: ["Check the parish roll."],
          events: [
            {
              type: "birth",
              rawPlace: "London",
              canonicalPlace: "London, England",
              date: "1855-03-14",
              lat: 51.5,
              lng: -0.1,
              precision: "city",
            },
          ],
          sources: [{ label: "Register", url: "https://example.invalid/folio" }],
        },
      ],
      {
        nodes: [
          { id: "A-2", events: [{ type: "death", date: "1921", rawPlace: "Chicago" }] },
          {
            id: "A-3",
            places: [{ event: "birth", date: "1859", label: "Galway", lat: 53.27, lon: -9.05 }],
          },
        ],
      },
    ],
    evidence: [
      { filename: "A2-A3-folio.jpg", src: "media/folio.jpg", verified: true },
      { filename: "A2-file.png", verified: false },
      { filename: "A22-other.pdf", verified: true },
    ],
  });
  expect(a.people).toHaveLength(3);
  const p = a.people[1]!;
  expect(p).toMatchObject({
    id: "p_a2",
    displayName: "Emil North",
    ahnentafel: 2,
    confidence: "high",
    birth: { day: 14 },
    livingStatus: "deceased",
  });
  expect(p.privateIdentifiers).toEqual([{ kind: "historical_ssn", value: "999-00-0001" }]);
  expect(JSON.stringify(a).split("999-00-0001")).toHaveLength(2);
  expect(p.publicSummary?.state).toBe("proposed");
  expect(p.contradictions).toHaveLength(1);
  expect(a.relationships.map((r) => [r.fromId, r.toId])).toEqual([
    ["p_a2", "p_a1"],
    ["p_a3", "p_a1"],
  ]);
  expect(a.places.find((pl) => pl.id === a.people[2]!.birthPlaceId)?.lng).toBe(-9.05);
  expect(a.media).toHaveLength(1);
  expect(a.media[0]?.mentions).toEqual(["p_a2", "p_a3"]);
  expect(a.mysteries?.[0]?.whatWouldUnlock).toBe("Check the parish roll.");
  expect(auditArchive(a).ok).toBeTrue();
  expect(JSON.stringify(projectToPublicBundle(a, strict))).not.toMatch(
    /999-00-0001|privateIdentifiers|Historical SSN/,
  );
});

test("adapter prefers canonical ticket displayName over stale or placeholder wave manifests", () => {
  const a = adaptGenealogySnapshot({
    tickets: [
      {
        id: "A-9",
        title: "Jane / Juliana (Smith) Doe (1910–1936) [Strongly Supported]",
        status: "partial",
      },
      {
        id: "A-10",
        title: "Arthur ('Art') Vale Sr. (1881–1959, Harbor Town → River City) [Candidate]",
        status: "complete",
      },
      { id: "A-11", title: "Unknown", status: "cold" },
      { id: "A-12", title: "Maria [North?]", status: "cold" },
      { id: "A-13", title: "Elizabeth [Unknown] Lane (b. bef. 1784)", status: "cold" },
      { id: "A-14", title: "John West (1760/63–1833) — same person as A-6", status: "complete" },
    ],
    waveManifests: [
      {
        nodes: [
          { id: "A-9", name: "[Unknown] (Mother of Arthur Vale)" },
          { id: "A-10", name: "Arturo Vale" },
          { id: "A-11", name: "Clara West" },
          { id: "A-12", name: "[Unknown]" },
          { id: "A-13", name: "Unknown (Wife of Thomas Lane)" },
          { id: "A-14", name: "J. West (1760–1833)" },
        ],
      },
    ],
  });
  const byId = new Map(a.people.map((person) => [person.id, person]));
  expect(byId.get("p_a9")).toMatchObject({
    displayName: "Jane / Juliana (Smith) Doe",
    birth: { earliestYear: 1910 },
    death: { latestYear: 1936 },
  });
  expect(byId.get("p_a10")?.displayName).toBe("Arthur ('Art') Vale Sr.");
  expect(byId.get("p_a11")?.displayName).toBe("Clara West");
  expect(byId.get("p_a12")?.displayName).toBe("Maria [North?]");
  expect(byId.get("p_a13")?.displayName).toBe("Elizabeth [Unknown] Lane");
  expect(byId.get("p_a14")?.displayName).toBe("John West");
});

test("fictional demo is connected, reviewed, reproducible and matches the public JSON byte for byte", async () => {
  const a = createDemoArchive();
  expect(auditArchive(a).ok).toBeTrue();
  const b = createDemoBundle();
  const disk = await Bun.file(
    new URL("../../../data/demo/published-bundle.json", import.meta.url),
  ).text();
  expect(disk === JSON.stringify(b, null, 2) + "\n").toBeTrue();
  expect(validatePublishedBundle(JSON.parse(disk)).stats).toEqual(b.stats);
  expect(b.stats).toMatchObject({ maxGeneration: 16, earliestYear: 1568, livingRedactedCount: 4 });
  expect(Object.keys(b.stats.byCountry)).toHaveLength(6);
  expect(b.mysteries.length).toBeGreaterThanOrEqual(8);
  expect(b.stories.length).toBeGreaterThanOrEqual(5);
  expect(b.corridors.length).toBeGreaterThan(10);
  expect(b.people.some((p) => p.contradictions?.some((c) => c.status === "resolved"))).toBeTrue();
  expect(
    b.relationships.some((r) => r.kind === "biological_parent" && r.epistemic === "disputed"),
  ).toBeTrue();
  const ancestors = new Set([b.probandId]);
  const seen = new Set<string>();
  for (const id of ancestors)
    for (const r of b.relationships)
      if (r.kind === "biological_parent" && r.toId === id) {
        if (ancestors.has(r.fromId)) seen.add(r.fromId);
        ancestors.add(r.fromId);
      }
  expect(ancestors.size).toBe(b.people.length);
  expect(seen.size).toBeGreaterThan(0);
  expect(
    scanTextForPii(
      disk,
      a.people.filter((p) => p.livingStatus === "living").map((p) => p.displayName),
    ).clean,
  ).toBeTrue();
  expect(/privateIdentifiers|privateNotes|privateSummary|data:|<svg/.test(disk)).toBeFalse();
  a.stories[0]!.body += " Edit";
  expect(projectToPublicBundle(a, strict).stories.length).toBe(b.stories.length - 1);
});

test("relative events never become the subject's own vital dates or death proof", () => {
  const a = adaptGenealogySnapshot({
    tickets: [{ id: "A-1", title: "Example" }],
    waveManifests: [
      {
        nodes: [
          {
            id: "A-1",
            events: [
              { type: "child_birth", date: "1900" },
              { type: "Birth of son Example", date: "1902" },
              { type: "Death of wife Example", date: "1910" },
              { type: "spouse_burial", date: "1911" },
            ],
          },
        ],
      },
    ],
  });
  const p = a.people[0]!;
  expect(a.events.map((e) => e.kind)).toEqual(["other", "other", "other", "other"]);
  expect(p.birth).toBeUndefined();
  expect(p.death).toBeUndefined();
  expect(resolveLivingStatus(p, a, 2026)).toBe("presumed_living");
});

test("private identifiers and disputed birth evidence cannot slip through reviewed fields", () => {
  const p = person("person", {
    privateIdentifiers: [{ kind: "passport", value: "Pass-77" }],
    publicSummary: reviewed("Listed as Pass-77."),
  });
  const a = archive(p);
  a.events.push({
    id: "event",
    personIds: [p.id],
    kind: "birth",
    date: date("1800"),
    epistemic: "candidate",
  });
  expect(resolveLivingStatus(p, a, 2026)).toBe("presumed_living");
  p.livingStatus = "deceased";
  expect(projectToPublicBundle(a, strict).people[0]?.summary).toBeUndefined();
});

test("two-person GEDCOM families preserve all biological edges across record orderings", () => {
  const rows = [
    "0 @I1@ INDI\n1 NAME Ada /Vale/\n1 FAMS @F1@",
    "0 @I2@ INDI\n1 NAME Eli /West/\n1 FAMS @F1@",
    "0 @I3@ INDI\n1 NAME Ada /West/\n1 FAMC @F1@",
    "0 @F1@ FAM\n1 CHIL @I3@\n1 HUSB @I2@\n1 WIFE @I1@",
  ];
  function check(prefix: string[], rest: string[]) {
    if (rest.length) {
      for (const row of rest)
        check(
          [...prefix, row],
          rest.filter((r) => r !== row),
        );
      return;
    }
    const { archive: a } = parseGedcomToArchive(prefix.join("\n"));
    expect(
      a.relationships
        .filter((r) => r.kind === "biological_parent")
        .map((r) => [r.fromId, r.toId])
        .sort(),
    ).toEqual([
      ["p_I1", "p_I3"],
      ["p_I2", "p_I3"],
    ]);
    expect(auditArchive(a).ok).toBeTrue();
  }
  check([], rows);
});

test("GEDCOM fails closed on duplicate restricted INDI pointers and event-level shared living media", () => {
  const ged = [
    "0 HEAD",
    "0 @I1@ INDI",
    "1 NAME Ada /Vale/",
    "1 BIRT",
    "2 DATE 1850",
    "1 DEAT Y",
    "1 OBJE @M1@",
    "0 @I1@ INDI",
    "1 NAME Ada /Vale/",
    "1 RESN PRIVACY",
    "0 @I2@ INDI",
    "1 NAME Eli /Vale/",
    "1 BIRT",
    "2 DATE 1860",
    "1 DEAT Y",
    "1 OBJE @M2@",
    "0 @I3@ INDI",
    "1 NAME Living /Vale/",
    "1 BIRT",
    "2 DATE 1995",
    "1 CENS",
    "2 DATE 2000",
    "2 OBJE @M2@",
    "0 @M1@ OBJE",
    "1 FILE photos/ada.jpg",
    "0 @M2@ OBJE",
    "1 FILE photos/shared.jpg",
    "0 TRLR",
  ].join("\n");
  const { archive: a, warnings } = parseGedcomToArchive(ged);
  expect(warnings.some((w) => w.includes("Duplicate GEDCOM pointer @I1@"))).toBeTrue();
  // Later duplicate INDI carried RESN PRIVACY -> propagated to p_I1 so she is redacted!
  expect(a.people.find((p) => p.id === "p_I1")?.restriction).toBe("PRIVACY");
  const pub = projectToPublicBundle(a, strict);
  expect(pub.people.find((p) => p.id === "p_I1")?.isRedactedPlaceholder).toBeTrue();
  // Shared photo attached via living person's 2 OBJE under CENS must record both mentions!
  const shared = a.media.find((m) => m.src === "photos/shared.jpg");
  expect(shared?.mentions.sort()).toEqual(["p_I2", "p_I3"]);
  // Restricted person's photo is dropped completely.
  expect(a.media.find((m) => m.src === "photos/ada.jpg")).toBeUndefined();
});

test("GEDCOM assigns cycle-safe ancestor generations and picks deepest leaf on ancestor-first exports", () => {
  const ged = [
    "0 HEAD",
    "0 @I1@ INDI", "1 NAME Founder /North/", "1 BIRT", "2 DATE 1820", "1 DEAT Y", "1 FAMS @F1@",
    "0 @I2@ INDI", "1 NAME Parent /North/", "1 BIRT", "2 DATE 1850", "1 DEAT Y", "1 FAMC @F1@", "1 FAMS @F2@",
    "0 @I3@ INDI", "1 NAME Leaf /North/", "1 BIRT", "2 DATE 1880", "1 DEAT Y", "1 FAMC @F2@",
    "0 @F1@ FAM", "1 HUSB @I1@", "1 CHIL @I2@",
    "0 @F2@ FAM", "1 HUSB @I2@", "1 CHIL @I3@",
    "0 TRLR",
  ].join("\n");
  const { archive: a } = parseGedcomToArchive(ged);
  expect(a.probandId).toBe("p_I3");
  expect(a.people.find((p) => p.id === "p_I3")?.generation).toBe(1);
  expect(a.people.find((p) => p.id === "p_I2")?.generation).toBe(2);
  expect(a.people.find((p) => p.id === "p_I1")?.generation).toBe(3);
  expect(projectToPublicBundle(a, strict).stats.maxGeneration).toBe(3);
});

test("adapter treats statusRecommendation=living as living across mixed waves", () => {
  const a = adaptGenealogySnapshot({
    tickets: [{ id: "A-1", title: "Alex North", status: "open" }],
    waveManifests: [[{ ahnentafel: 1, statusRecommendation: "Living" }]],
  });
  expect(a.people[0]?.livingStatus).toBe("living");
  expect(projectToPublicBundle(a, strict).people[0]?.isRedactedPlaceholder).toBeTrue();
});

test("extended date formats, CJK dates, calendar escapes and JULIAN month guard", () => {
  expect(date("1910年")).toMatchObject({ qualifier: "exact", earliestYear: 1910, latestYear: 1910 });
  expect(date("1910年5月3日")).toMatchObject({ qualifier: "exact", earliestYear: 1910, month: 5, day: 3 });
  expect(date("May 12, 1905")).toMatchObject({ qualifier: "exact", earliestYear: 1905, month: 5, day: 12 });
  expect(date("1905/03/12")).toMatchObject({ qualifier: "exact", earliestYear: 1905, month: 3, day: 12 });
  expect(date("1890s")).toMatchObject({ qualifier: "between", earliestYear: 1890, latestYear: 1899 });
  expect(date("@#DGREGORIAN@ 1905")).toMatchObject({ calendar: "gregorian", latestYear: 1905 });
  expect(date("@#DJULIAN@ 1750")).toMatchObject({ calendar: "julian", latestYear: 1750 });
  expect(date("INT 1905 (about 1905)")).toMatchObject({ qualifier: "exact", latestYear: 1905 });
  expect(date("TO 1980")).toMatchObject({ qualifier: "before", latestYear: 1980 });
  expect(date("TO 1980").earliestYear).toBeUndefined();
  expect(date("FROM 1980")).toMatchObject({ qualifier: "after", earliestYear: 1980 });
  expect(date("FROM 1980").latestYear).toBeUndefined();
  // Non-month words like JULIAN must not match July; unsupported calendars stay unknown.
  expect(date("JULIAN 1700").qualifier).toBe("unknown");
  expect(date("@#DHEBREW@ 5665").qualifier).toBe("unknown");
});

test("GEDCOM keeps affirmative death/cremation with unreadable dates, date-level RESN, and round-trips DEAT Y", () => {
  const ged = [
    "0 HEAD",
    "0 @I1@ INDI", "1 NAME Great /Grandpa/", "1 DEAT Y", "2 DATE Unknown",
    "0 @I2@ INDI", "1 NAME Placed /Ancestor/", "1 DEAT", "2 PLAC Dublin", "2 DATE Unknown",
    "0 @I3@ INDI", "1 NAME Cremated /Ancestor/", "1 CREM", "2 DATE 1979",
    "0 @I4@ INDI", "1 NAME Restricted /Date/", "1 DEAT", "2 DATE 1980", "3 RESN PRIVACY",
    "0 TRLR",
  ].join("\n");
  const { archive: a } = parseGedcomToArchive(ged);
  const decisions = explainLivingStatuses(a, 2026);
  expect(decisions.get("p_I1")?.status).toBe("deceased");
  expect(decisions.get("p_I2")?.status).toBe("deceased");
  expect(decisions.get("p_I3")?.status).toBe("deceased");
  // Date-level RESN suppresses the date so the death event no longer proves death.
  expect(decisions.get("p_I4")?.status).toBe("presumed_living");
  // Round-trip preserves DEAT Y when the date has no parseable years.
  const reparsed = parseGedcomToArchive(exportArchiveToGedcom(a)).archive;
  expect(resolveLivingStatus(reparsed.people[0]!, reparsed, 2026)).toBe("deceased");
});

test("conflicting open-ended birth stays presumed living and placeholders stay indistinguishable", () => {
  const conflict = archive(person("p1", { birth: date("1890") }));
  conflict.events.push({
    id: "e_conflict",
    personIds: ["p1"],
    kind: "birth",
    date: date("AFT 1960"),
    epistemic: "documented",
  });
  expect(explainLivingStatuses(conflict, 2026).get("p1")).toMatchObject({
    status: "presumed_living",
    protected: true,
    reason: "birth_within_limit",
  });

  // Living, presumed living, unknown, and RESN-restricted deceased serialize byte-identically.
  const variants = [
    archive(person("p1", { displayName: "Secret One", livingStatus: "living" })),
    archive(person("p1", { displayName: "Secret Two", livingStatus: "presumed_living" })),
    archive(person("p1", { displayName: "Secret Three", livingStatus: "unknown", birth: date("1920") })),
    archive(person("p1", { displayName: "Secret Four", livingStatus: "deceased", death: date("1990"), restriction: "PRIVACY" })),
  ].map((item) => JSON.stringify(projectToPublicBundle(item, strict)));
  expect(new Set(variants).size).toBe(1);
});

test("content overlay projection blocks living people, homonym prose leaks, PII, private identifiers, and unreviewed drafts", () => {
  const livingDescendant = person("p_living", {
    displayName: "Arthur Pendelton",
    givenName: "Arthur",
    surname: "Pendelton",
    livingStatus: "living",
    birth: date("1985"),
    privateIdentifiers: [{ kind: "other", value: "PRIV-LIVE-901" }],
  });
  const consentedLiving = person("p_consented", {
    displayName: "Clara Bright",
    livingStatus: "living",
    consentedForFamilyView: true,
    birth: date("1990"),
  });
  const homonymAncestor = person("p_homonym", {
    displayName: "Arthur Pendelton",
    givenName: "Arthur",
    surname: "Pendelton",
    livingStatus: "deceased",
    researchStatus: "cold",
    birth: date("1840"),
    death: date("1910"),
    birthPlaceId: "pl_old",
    deathPlaceId: "pl_new",
    occupation: "Clockmaker",
    branch: "Pendelton",
    publicSummary: reviewed("Deceased clockmaker."),
    reviewedWarmWith: reviewed("Find the 1840 baptism record."),
    reviewedHighlight: reviewed("Built the town clock."),
    significance: { tier: 2, label: "Turning point", reason: "Crossed the Atlantic", score: 75 },
    privateIdentifiers: [
      { kind: "draft_serial", value: "DRAFT-7744-Z" },
      { kind: "other", value: "A7K" },
    ],
    contradictions: [
      {
        id: "c_age",
        title: "Birth year",
        claim: "1840",
        resolution: "Confirmed 1840",
        status: "resolved",
        reviewedClaim: reviewed("1840"),
        reviewedResolution: reviewed("Confirmed 1840"),
      },
      {
        id: "c_Arthur_Pendelton",
        title: "Unsafe id",
        claim: "1840",
        resolution: "Confirmed",
        status: "open",
        reviewedClaim: reviewed("1840"),
        reviewedResolution: reviewed("Confirmed"),
      },
    ],
  });
  const cleanAncestor = person("p_clean", {
    displayName: "Hanna Weber",
    livingStatus: "deceased",
    researchStatus: "cold",
    birth: date("1852"),
    death: date("1924"),
    birthPlaceId: "pl_old",
    publicSummary: reviewed("Weaver from Baden."),
    reviewedWarmWith: reviewed("Check Baden parish book."),
    reviewedHighlight: reviewed("Founded the family workshop."),
  });

  const a = archive(livingDescendant, consentedLiving, homonymAncestor, cleanAncestor);
  a.places = [
    {
      id: "pl_old",
      canonicalName: "Freiburg, Baden, Germany",
      country: "Germany",
      precision: "city",
      lat: 47.99,
      lng: 7.85,
      uncertaintyRadiusKm: 8,
    },
    {
      id: "pl_new",
      canonicalName: "St. Louis, Missouri, United States",
      country: "United States",
      precision: "city",
      lat: 38.63,
      lng: -90.2,
      uncertaintyRadiusKm: 8,
    },
  ];
  a.stories = [
    {
      id: "st_crossing",
      title: "The Crossing",
      subtitle: "1872 voyage",
      era: "1870s",
      region: "Baden",
      tag: "migration",
      personIds: ["p_clean"],
      placeIds: ["pl_old"],
      summary: "Left Baden in 1872.",
      body: "Sailed west in 1872.",
      reviewedSummary: reviewed("Left Baden in 1872."),
      reviewedBody: reviewed("Sailed west in 1872."),
    },
  ];
  a.events = [
    {
      id: "ev_birth",
      personIds: ["p_clean"],
      kind: "birth",
      date: date("1852"),
      placeId: "pl_old",
      placeLabel: "Freiburg, Baden",
      reviewedDescription: reviewed("Born in Freiburg."),
      epistemic: "documented",
    },
  ];
  a.media = [
    {
      id: "med_1",
      category: "portrait",
      src: "evidence/portraits/hanna.jpg",
      mimeType: "image/jpeg",
      privateCaption: "Hanna portrait",
      reviewedCaption: reviewed("Portrait of Hanna"),
      mentions: ["p_clean"],
      exifStripped: true,
    },
  ];

  const bundle = projectToPublicBundle(a, strict);
  // Sanity check: deceased homonym keeps own displayName in canonical bundle.
  expect(bundle.people.find((p) => p.id === "p_homonym")?.displayName).toBe("Arthur Pendelton");

  const privateOverlay: PrivateContentOverlay = {
    kind: "private-content-overlay",
    schemaVersion: 1,
    archiveId: a.archiveId,
    locale: "de",
    generatedAt: "2026-01-02T00:00:00Z",
    title: "Das Familienarchiv",
    subtitle: "Erstellt für Arthur Pendelton", // homonym living name -> MUST be dropped
    people: {
      p_living: { summary: reviewed("Darf niemals erscheinen."), occupation: "Geheim" },
      p_consented: { summary: reviewed("Auch lebende Personen erhalten keinen Overlay.") },
      p_homonym: {
        // Mentions hidden living homonym -> MUST be blocked in overlay!
        summary: reviewed("Arthur Pendelton war Uhrmacher."),
        // Mentions deceased privateIdentifier -> MUST be blocked!
        notableHighlight: reviewed("Registriert unter DRAFT-7744-Z."),
        // Tampered ReviewedText hash -> MUST be blocked!
        warmWith: { ...reviewed("Sauber"), text: "Nachträglich geändert" },
        privateSummary: "Ungeprüfter Entwurf",
        occupation: "Uhrmacher",
        branch: "Linie Pendelton",
        significance: { label: "Wendepunkt", reason: "Überquerte den Atlantik" },
        contradictions: {
          c_age: {
            title: "Geburtsjahr",
            claim: reviewed("1840"),
            resolution: reviewed("Bestätigt 1840"),
          },
          c_nonexistent: { title: "Phantom" },
        },
      },
      p_clean: {
        summary: reviewed("Weberin aus Baden."),
        notableHighlight: reviewed("Gründete die Familienwerkstatt."),
        warmWith: reviewed("Kirchenbuch in Baden prüfen."),
        occupation: "Weberin",
        branch: "Code A7K", // short privateIdentifier -> MUST be blocked
      },
    },
    stories: {
      st_crossing: {
        title: "Die Überfahrt",
        subtitle: "Reise 1872",
        era: "1870er",
        region: "Baden",
        summary: reviewed("Verließ Baden im Jahr 1872."),
        body: reviewed("Segelte 1872 nach Westen."),
        privateBody: "Geheimer Entwurf",
        citations: ["Passagierliste 1872", "Kontakt 555-019-9988"],
      },
      st_missing: { title: "Dangling" },
    },
    mysteries: {
      m_p_clean: {
        prompt: reviewed("Was ist über Hannas Eltern bekannt?"),
        eraHint: "1850er",
      },
    },
    places: {
      pl_old: {
        canonicalName: "Freiburg, Baden, Deutschland",
        country: "Deutschland",
      },
      pl_new: {
        canonicalName: "St. Louis, Missouri, Vereinigte Staaten",
        country: "Vereinigte Staaten",
      },
    },
    events: {
      ev_birth: {
        placeLabel: "Freiburg im Breisgau",
        description: reviewed("In Freiburg geboren."),
        privateDescription: "Ungeprüft",
      },
    },
    media: {
      med_1: {
        caption: reviewed("Porträt von Hanna"),
        privateCaption: "Ungeprüft",
      },
    },
  };

  const overlay = projectContentOverlay(a, privateOverlay, strict);
  const serialized = JSON.stringify(overlay);
  expect(overlay.title).toBe("Das Familienarchiv");
  expect(overlay.subtitle).toBeUndefined();
  expect(overlay.people?.p_living).toBeUndefined();
  expect(overlay.people?.p_consented).toBeUndefined();
  expect(overlay.people?.p_homonym?.summary).toBeUndefined();
  expect(overlay.people?.p_homonym?.notableHighlight).toBeUndefined();
  expect(overlay.people?.p_homonym?.warmWith).toBeUndefined();
  expect(overlay.people?.p_homonym?.occupation).toBe("Uhrmacher");
  expect(overlay.people?.p_homonym?.contradictions?.c_age?.title).toBe("Geburtsjahr");
  expect(overlay.people?.p_homonym?.contradictions?.c_nonexistent).toBeUndefined();
  expect(bundle.people.find((p) => p.id === "p_homonym")?.contradictions?.map((c) => c.id)).toEqual(["c_age"]);
  expect(overlay.people?.p_clean?.branch).toBeUndefined();
  expect(overlay.stories?.st_crossing?.citations).toEqual(["Passagierliste 1872"]);
  expect(overlay.stories?.st_missing).toBeUndefined();
  expect(serialized).not.toContain("Arthur Pendelton");
  expect(serialized).not.toContain("DRAFT-7744-Z");
  expect(serialized).not.toContain("A7K");
  expect(serialized).not.toContain("PRIV-LIVE-901");
  expect(serialized).not.toContain("Ungeprüft");
  expect(serialized).not.toContain("Nachträglich");
  expect(serialized).not.toContain("555-019-9988");

  // Even in family-passcode mode, consenting living people never get overlay entries.
  const familyOverlay = projectContentOverlay(a, privateOverlay, family);
  expect(familyOverlay.projectionMode).toBe("family-passcode");
  expect(familyOverlay.people?.p_consented).toBeUndefined();

  // Pure non-mutating application & canonical preservation.
  const canonicalBefore = JSON.stringify(bundle);
  const localized = applyContentOverlay(bundle, overlay);
  expect(JSON.stringify(bundle)).toBe(canonicalBefore);
  expect(localized.title).toBe("Das Familienarchiv");
  expect(localized.people.find((p) => p.id === "p_clean")?.summary).toBe("Weberin aus Baden.");
  expect(localized.people.find((p) => p.id === "p_homonym")?.summary).toBe("Deceased clockmaker.");
  expect(localized.people.find((p) => p.id === "p_homonym")?.significance?.label).toBe("Wendepunkt");
  expect(localized.stories[0]?.title).toBe("Die Überfahrt");
  expect(localized.mysteries.find((m) => m.id === "m_p_clean")).toMatchObject({
    prompt: "Was ist über Hannas Eltern bekannt?",
    whatWouldUnlock: "Kirchenbuch in Baden prüfen.",
    regionHint: "Freiburg, Baden, Deutschland",
    eraHint: "1850er",
  });
  expect(localized.places.find((p) => p.id === "pl_old")?.country).toBe("Deutschland");
  expect(localized.corridors[0]).toMatchObject({
    fromLabel: "Freiburg, Baden, Deutschland",
    toLabel: "St. Louis, Missouri, Vereinigte Staaten",
    fromCountry: "Deutschland",
    toCountry: "Vereinigte Staaten",
  });
  expect(localized.stats.byCountry["Deutschland"]).toBe(2);
  expect(localized.events[0]?.description).toBe("In Freiburg geboren.");
  expect(localized.media[0]?.caption).toBe("Porträt von Hanna");

  // Refuse applying a family-passcode overlay onto a public-strict bundle.
  expect(applyContentOverlay(bundle, familyOverlay)).toBe(bundle);
});

test("validateContentOverlay enforces schema downgrade refusal, strict shape, PII, and bundle referential safety", () => {
  const b = createDemoBundle();
  const valid = {
    kind: "published-content-overlay",
    schemaVersion: 1,
    archiveId: b.archiveId,
    locale: "de",
    projectionMode: "public-strict",
    generatedAt: "2026-01-01T00:00:00Z",
    title: "Demo-Archiv",
  };
  expect(validateContentOverlay(valid, b).title).toBe("Demo-Archiv");
  expect(() => validateContentOverlay({ ...valid, schemaVersion: 2 })).toThrow(SchemaDowngradeError);
  expect(() => validateContentOverlay({ ...valid, extraKey: "nope" })).toThrow();
  expect(() => validateContentOverlay({ ...valid, locale: "../de" })).toThrow();
  expect(() => validateContentOverlay({ ...valid, locale: "DE" })).toThrow();
  expect(() => validateContentOverlay({ ...valid, title: "   " })).toThrow();
  expect(() => validateContentOverlay({ ...valid, title: "Email test@example.com" })).toThrow();
  expect(() => validateContentOverlay({ ...valid, archiveId: "other-archive" }, b)).toThrow();
  expect(() =>
    validateContentOverlay({ ...valid, projectionMode: "family-passcode" }, b),
  ).toThrow();

  const living = b.people.find((p) => p.isLiving || p.isRedactedPlaceholder)!;
  expect(() =>
    validateContentOverlay(
      { ...valid, people: { [living.id]: { occupation: "Should fail" } } },
      b,
    ),
  ).toThrow();
});
