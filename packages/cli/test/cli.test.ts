/**
 * CLI commands end to end against a small fictional research snapshot, plus
 * the evidence metadata stripper and the CSP sealer. No real family data.
 */

import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SCHEMA_VERSION,
  createReviewedText,
  projectContentOverlay,
  projectToPublicBundle,
  validateContentOverlay,
  validatePublishedBundle,
  type PrivateArchive,
  type PrivateContentOverlay,
} from "@found/core";
import { main } from "../src/cli";
import { checkExportedBundle, checkExportedOverlay } from "../src/commands/export";
import { inlineScriptHashes, sealHeaders } from "../src/commands/seal-csp";
import { evidenceSlots, pdfHasEmbeddedExif, prepareEvidence, stripJpegMetadata, stripPngMetadata } from "../src/lib/evidence";

const scratch = mkdtempSync(join(tmpdir(), "found-cli-"));
const output: string[] = [];

beforeAll(() => {
  for (const method of ["log", "warn", "error"] as const) {
    spyOn(console, method).mockImplementation((...args: unknown[]) => void output.push(args.join(" ")));
  }
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function write(path: string, data: string | Uint8Array): string {
  const full = join(scratch, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, data);
  return full;
}
const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(scratch, path), "utf8")) as T;
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

// --- Synthetic media (structurally valid; the stripper never decodes pixels) ---

function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
}
/** Little-endian EXIF block: orientation tag + a fake GPS payload that must not survive. */
function exifPayload(orientation: number): number[] {
  return [
    ...ascii("Exif\0\0"), ...ascii("II"), 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00,
    0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    ...ascii("GPS 38.6270N 90.1994W home"),
  ];
}
const JFIF = segment(0xe0, [...ascii("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const ICC = segment(0xe2, [...ascii("ICC_PROFILE\0"), 1, 1, 9, 9, 9]);
const DQT = segment(0xdb, [0, 16, 11, 10, 16, 24, 40, 51, 61]);
const SCAN = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0x78];
const EOI = [0xff, 0xd9];

function jpeg(orientation: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    ...JFIF,
    ...segment(0xe1, exifPayload(orientation)),
    ...segment(0xe1, ascii("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>Photographer Name</x:xmpmeta>")),
    ...segment(0xe2, ascii("MPF\0preview index")),
    ...ICC,
    ...segment(0xed, ascii("Photoshop 3.0\0 8BIM caption")),
    ...segment(0xfe, ascii("comment: scanned at home")),
    ...DQT,
    ...SCAN,
    ...EOI,
    ...ascii("TRAILER motion photo video bytes"),
  ]);
}

function pngChunk(type: string, data: number[]): number[] {
  return [0, 0, data.length >> 8, data.length & 0xff, ...ascii(type), ...data, 0xde, 0xad, 0xbe, 0xef];
}
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = pngChunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
const IDAT = pngChunk("IDAT", [1, 2, 3, 4, 5]);
const IEND = pngChunk("IEND", []);
const PNG_WITH_TEXT = new Uint8Array([
  ...PNG_HEAD, ...IHDR, ...pngChunk("tEXt", ascii("Author\0A Living Person")), ...pngChunk("eXIf", ascii("II*\0GPS")),
  ...pngChunk("pHYs", [0, 0, 11, 19, 0, 0, 11, 19, 1]), ...IDAT, ...pngChunk("tIME", [7, 234, 12, 25, 0, 0, 0]), ...IEND, ...ascii("trailing"),
]);
const contains = (haystack: Uint8Array, needle: string) => Buffer.from(haystack).includes(needle);

describe("evidence metadata stripping", () => {
  test("JPEG: keeps what renders, drops EXIF/XMP/IPTC/MPF/comments and trailers", () => {
    const stripped = stripJpegMetadata(jpeg(1))!;
    expect([...stripped]).toEqual([0xff, 0xd8, ...JFIF, ...ICC, ...DQT, ...SCAN, ...EOI]);
    for (const leaked of ["GPS", "Exif", "xmpmeta", "Photoshop", "MPF", "comment", "TRAILER"]) expect(contains(stripped, leaked)).toBe(false);
  });

  test("JPEG: a non-default orientation survives as a minimal EXIF block with nothing else in it", () => {
    const stripped = stripJpegMetadata(jpeg(6))!;
    expect(stripped.length).toBe(2 + 36 + JFIF.length + ICC.length + DQT.length + SCAN.length + 2);
    expect([...stripped.subarray(2, 6)]).toEqual([0xff, 0xe1, 0x00, 0x22]);
    expect(stripped[31]).toBe(6);
    expect(contains(stripped, "GPS")).toBe(false);
    // Stripping is idempotent.
    expect([...stripJpegMetadata(stripped)!]).toEqual([...stripped]);
  });

  test("JPEG: truncated or malformed input is refused, never passed through", () => {
    const full = jpeg(1);
    expect(stripJpegMetadata(full.subarray(0, 40))).toBeNull();
    expect(stripJpegMetadata(new Uint8Array([0xff, 0xd8, ...JFIF, ...DQT, ...SCAN]))).toBeNull();
    expect(stripJpegMetadata(new Uint8Array([0xff, 0xd8, 0x00, 0x01, 0x02]))).toBeNull();
    expect(stripJpegMetadata(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  test("PNG: keeps rendering chunks only and stops at IEND", () => {
    const stripped = stripPngMetadata(PNG_WITH_TEXT)!;
    expect([...stripped]).toEqual([...PNG_HEAD, ...IHDR, ...pngChunk("pHYs", [0, 0, 11, 19, 0, 0, 11, 19, 1]), ...IDAT, ...IEND]);
    expect(stripPngMetadata(PNG_WITH_TEXT.subarray(0, 30))).toBeNull();
  });

  test("prepareEvidence verifies type against extension and refuses what it cannot clean", () => {
    expect(prepareEvidence("A2-photo.jpg", jpeg(1))).toMatchObject({ ok: true, mimeType: "image/jpeg" });
    expect(prepareEvidence("A2-photo.png", jpeg(1))).toEqual({ ok: false, reason: "extension_mismatch" });
    expect(prepareEvidence("A2-notes.jpg", new Uint8Array(ascii("plain text")))).toEqual({ ok: false, reason: "unrecognized_type" });
    expect(prepareEvidence("A2-broken.jpg", jpeg(1).subarray(0, 40))).toEqual({ ok: false, reason: "malformed" });
    const pdf = new Uint8Array(ascii("%PDF-1.4\n1 0 obj\nstream\n"));
    expect(prepareEvidence("A2-deed.pdf", pdf)).toMatchObject({ ok: true, mimeType: "application/pdf" });
    for (const marker of ["/Info", "/Author", "/Creator", "/Producer", "/Title", "/Subject", "/Metadata", "<x:xmpmeta>"]) {
      const bytes = new Uint8Array([...pdf, ...ascii(marker + " (private)")]);
      expect(prepareEvidence("A2-deed.pdf", bytes)).toEqual({ ok: false, reason: "pdf_metadata" });
    }
    const photoPdf = new Uint8Array([...pdf, ...ascii("Exif\0\0MM")]);
    expect(pdfHasEmbeddedExif(photoPdf)).toBe(true);
    expect(prepareEvidence("A2-photo.pdf", photoPdf)).toEqual({ ok: false, reason: "pdf_embedded_exif" });
  });

  test("evidenceSlots reads every A<n> prefix", () => {
    expect(evidenceSlots("A2-a1-group.jpg")).toEqual([2, 1]);
    expect(evidenceSlots("A10-1950-census.jpg")).toEqual([10]);
    expect(evidenceSlots("A12-A13-karberg-headstone.jpg")).toEqual([12, 13]);
    expect(evidenceSlots("A432-A878-pension-s32459.pdf")).toEqual([432, 878]);
    expect(evidenceSlots("A4-context-1950-A9-mention.jpg")).toEqual([4]);
    expect(evidenceSlots("Alabama-map.jpg")).toEqual([]);
    expect(evidenceSlots("census-A10.jpg")).toEqual([]);
  });
});

describe("seal-csp", () => {
  const html = `<!doctype html><html><head>
<script type="application/json" id="data">{"a":1}</script>
<script src="/_app/start.js"></script>
</head><body><div><script>
{ __sveltekit_x = { base: "" }; import("/_app/start.js"); }
</script></div><script type="module">console.log("two")</script></body></html>`;

  test("hashes executable inline scripts only", () => {
    const hashes = inlineScriptHashes(html);
    expect(hashes).toHaveLength(2);
    // Known answer from `printf '%s' 'console.log("two")' | openssl dgst -sha256 -binary | openssl base64`.
    expect(hashes[1]).toBe("'sha256-1GWD5w6V4NzPMrMr+hXDJXL/L3cJjsIzJuXtpBLVzQI='");
  });

  test("adds hashes to script-src and is idempotent", () => {
    const headers = "/*\n  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:\n  X-Content-Type-Options: nosniff\n";
    const once = sealHeaders(headers, ["'sha256-AAA='", "'sha256-BBB='"]);
    expect(once).toContain("script-src 'self' 'wasm-unsafe-eval' 'sha256-AAA=' 'sha256-BBB='; worker-src 'self' blob:");
    expect(once).not.toContain("unsafe-inline'; worker");
    expect(sealHeaders(once, ["'sha256-AAA='", "'sha256-BBB='"])).toBe(once);
    expect(sealHeaders(once, ["'sha256-CCC='"])).toContain("script-src 'self' 'wasm-unsafe-eval' 'sha256-CCC='; worker-src");
    expect(() => sealHeaders("/*\n  X-Frame-Options: DENY\n", [])).toThrow(/script-src/);
  });

  test("leaves comments, other headers and script-src-elem alone", () => {
    const comments = "  # Content-Security-Policy: script-src 'self'\r\nX-Note: script-src 'self'\r\n";
    const line = "  Content-Security-Policy: script-src-elem 'none'; script-src 'self'";
    expect(sealHeaders(comments + line + "\r\n", ["'sha256-X'"])).toBe(comments + line + " 'sha256-X'\r\n");
    expect(() => sealHeaders(comments, [])).toThrow(/script-src/);
  });

  test("seals a build directory in place", async () => {
    write("build/index.html", html);
    write("build/nested/page.html", "<script>one()</script>");
    write("build/_headers", "/*\n  Content-Security-Policy: default-src 'self'; script-src 'self'; connect-src 'self'\n");
    expect(await main(["seal-csp", `--build=${join(scratch, "build")}`])).toBe(0);
    const sealed = readFileSync(join(scratch, "build/_headers"), "utf8");
    expect(sealed.match(/'sha256-/g)).toHaveLength(3);
    expect(sealed).toContain("; connect-src 'self'");
    expect(await main(["seal-csp", `--build=${join(scratch, "missing")}`])).toBe(1);
  });
});

describe("import-genealogy -> audit -> export", () => {
  const LIVING_NAME = "Tobias Quillfeather Harrow";

  beforeAll(() => {
    const ticket = (n: number, title: string, status: string, extra: Record<string, unknown> = {}) =>
      write(`snapshot/tickets/A-${n}.json`, JSON.stringify({ id: `A-${n}`, ahnentafel: n, generation: Math.floor(Math.log2(n)) + 1, title, status, confidence: "high", summary: "", warmWith: "", ...extra }));
    ticket(1, LIVING_NAME, "living", { summary: "Born 1989. Living." });
    ticket(2, "Edmund Harrow (1880–1950)", "complete", { summary: "Glassmaker. Death certificate lists SSN 123-45-6789." });
    ticket(3, "Unknown Lindholm", "cold", { warmWith: "Search the 1900 parish register." });
    write("snapshot/tickets/README.json", "{}");
    // Both manifest shapes.
    write("snapshot/notes/w1-harrow-nodes.json", JSON.stringify([{ id: "A-4", ahnentafel: 4, name: "Josiah Harrow", events: [{ type: "birth", date: "ABT 1850", canonicalPlace: "Sherborne, Dorset, England", precision: "city", lat: 50.95, lng: -2.52 }, { type: "death", date: "1911" }] }]));
    write("snapshot/notes/w2-lindholm-nodes.json", JSON.stringify({ wave: "w2", nodes: [{ id: "A-5", ahnentafel: 5, name: "Marta Lindholm", events: [{ type: "death", date: "3 Mar 1920" }] }] }));
    write("snapshot/notes/w2-lindholm.md", "# not a manifest");
    write("snapshot/evidence/headstones/A2-edmund-harrow-headstone.jpg", jpeg(6));
    write("snapshot/evidence/headstones/A4-A5-harrow-lindholm-headstone.png", PNG_WITH_TEXT);
    write("snapshot/evidence/portraits/A2-a1-group.jpg", jpeg(1));
    write("snapshot/evidence/portraits/A1-tobias-portrait.jpg", jpeg(1));
    write("snapshot/evidence/portraits/A2-A1-edmund-with-grandson.jpg", jpeg(1));
    write("snapshot/evidence/census/A3-unknown-lindholm-census.jpg", jpeg(1));
    write("snapshot/evidence/census/A2-not-really-a-photo.jpg", "plain text");
    write("snapshot/evidence/vital-records/A2-death-certificate.pdf", "%PDF-1.4\n%fictional\n");
    write("snapshot/evidence/vital-records/A2-phone-photo.pdf", new Uint8Array([...ascii("%PDF-1.4\n"), ...ascii("Exif\0\0II")]));
  });

  test("imports the snapshot and copies only clean evidence of provably deceased people", async () => {
    const code = await main([
      "import-genealogy",
      `--source=${join(scratch, "snapshot")}`,
      `--out=${join(scratch, "private.local.json")}`,
      `--copy-evidence=${join(scratch, "site/evidence")}`,
      "--title=The Harrow Test Archive",
      "--reference-year=2026",
    ]);
    expect(code).toBe(0);

    const archive = readJson<PrivateArchive>("private.local.json");
    expect(archive.kind).toBe("private-archive");
    expect(archive.title).toBe("The Harrow Test Archive");
    expect(archive.people.map((person) => person.id).sort()).toEqual(["p_a1", "p_a2", "p_a3", "p_a4", "p_a5"]);
    expect(archive.people.find((person) => person.id === "p_a1")!.livingStatus).toBe("living");

    const copied = (path: string) => existsSync(join(scratch, "site/evidence", path));
    expect(copied("headstones/A2-edmund-harrow-headstone.jpg")).toBe(true);
    expect(copied("headstones/A4-A5-harrow-lindholm-headstone.png")).toBe(true);
    expect(copied("vital-records/A2-death-certificate.pdf")).toBe(true);
    // Living proband, a photo that also shows him, an undated unknown, a fake JPEG and a photo-PDF stay behind.
    expect(copied("portraits/A2-a1-group.jpg")).toBe(false);
    expect(copied("portraits/A1-tobias-portrait.jpg")).toBe(false);
    expect(copied("portraits/A2-A1-edmund-with-grandson.jpg")).toBe(false);
    expect(copied("census/A3-unknown-lindholm-census.jpg")).toBe(false);
    expect(copied("census/A2-not-really-a-photo.jpg")).toBe(false);
    expect(copied("vital-records/A2-phone-photo.pdf")).toBe(false);
    expect(existsSync(join(scratch, "site/evidence/portraits"))).toBe(false);

    const published = readFileSync(join(scratch, "site/evidence/headstones/A2-edmund-harrow-headstone.jpg"));
    expect(published.includes("GPS")).toBe(false);
    expect(readFileSync(join(scratch, "site/evidence/headstones/A4-A5-harrow-lindholm-headstone.png")).includes("A Living Person")).toBe(false);

    // Media records carry bundle-relative paths, never absolute ones, and only stripped copies are flagged.
    const bySrc = new Map(archive.media.map((item) => [item.src, item]));
    expect([...bySrc.keys()].every((src) => src.startsWith("evidence/") && !src.includes(scratch))).toBe(true);
    expect(bySrc.get("evidence/headstones/A2-edmund-harrow-headstone.jpg")).toMatchObject({ category: "headstone", mimeType: "image/jpeg", mentions: ["p_a2"], exifStripped: true });
    expect(bySrc.get("evidence/headstones/A4-A5-harrow-lindholm-headstone.png")!.mentions.sort()).toEqual(["p_a4", "p_a5"]);
    expect(bySrc.get("evidence/portraits/A2-A1-edmund-with-grandson.jpg")).toMatchObject({ mentions: ["p_a2", "p_a1"], exifStripped: false });
    expect(bySrc.get("evidence/portraits/A2-a1-group.jpg")).toMatchObject({ mentions: ["p_a2", "p_a1"], exifStripped: false });
    expect(bySrc.get("evidence/portraits/A1-tobias-portrait.jpg")).toMatchObject({ exifStripped: false });
    expect(bySrc.has("evidence/census/A2-not-really-a-photo.jpg")).toBe(false);
    expect(JSON.stringify(archive)).not.toContain(scratch);
  });

  test("audit passes on the import and exits 1 on a broken archive", async () => {
    expect(await main(["audit", `--input=${join(scratch, "private.local.json")}`, "--reference-year=2026"])).toBe(0);

    const broken = readJson<PrivateArchive>("private.local.json");
    broken.relationships.push({ id: "parent_ghost", fromId: "p_missing", toId: "p_a1", kind: "biological_parent", epistemic: "candidate" });
    write("broken.local.json", JSON.stringify(broken));
    output.length = 0;
    expect(await main(["audit", `--input=${join(scratch, "broken.local.json")}`])).toBe(1);
    expect(output.join("\n")).toMatch(/LEVEL\s+CODE\s+SUBJECT\s+MESSAGE/);
    expect(output.join("\n")).toContain("FAIL");
  });

  test("export writes a valid bundle with the living proband redacted", async () => {
    for (const mode of ["public-strict", "family-passcode"]) {
      const out = `bundle-${mode}.json`;
      expect(await main(["export", `--input=${join(scratch, "private.local.json")}`, `--out=${join(scratch, out)}`, `--mode=${mode}`, "--reference-year=2026"])).toBe(0);
      const text = readFileSync(join(scratch, out), "utf8");
      const bundle = validatePublishedBundle(JSON.parse(text));
      expect(bundle.projectionMode).toBe(mode as "public-strict");
      expect(bundle.people.find((person) => person.id === "p_a1")).toMatchObject({ isLiving: true, isRedactedPlaceholder: true, displayName: "Living Relative" });
      expect(bundle.people.find((person) => person.id === "p_a2")!.displayName).toBe("Edmund Harrow");
      expect(text).not.toContain("Quillfeather");
      expect(text).not.toContain("123-45-6789");
      expect(text).not.toContain("privateIdentifiers");
    }
  });

  test("the final privacy check fails closed on anything that slipped through projection", () => {
    const archive = readJson<PrivateArchive>("private.local.json");
    const bundle = projectToPublicBundle(archive, { mode: "public-strict", referenceYear: 2026 });
    const serialize = (value: unknown) => JSON.stringify(value, null, 2);
    expect(checkExportedBundle(bundle, serialize(bundle), archive, 2026)).toEqual([]);

    const leaks: [string, string][] = [
      ["ssn", "SSN 987-65-4321 per the certificate"],
      ["email", "write to cousin@example.org"],
      ["phone", "call (314) 555-0142"],
      ["living_name", `as told by ${LIVING_NAME}`],
    ];
    for (const [kind, text] of leaks) {
      const tampered = structuredClone(bundle);
      tampered.people.find((person) => person.id === "p_a2")!.summary = text;
      const findings = checkExportedBundle(tampered, serialize(tampered), archive, 2026);
      expect(findings.map((finding) => finding.kind)).toContain(kind);
      expect(findings.find((finding) => finding.kind === kind)!.path).toMatch(/^people\[\d+\]\.summary$/);
      // The report masks the match instead of repeating it.
      expect(JSON.stringify(findings)).not.toContain(text.match(/\d{3}-\d{2}-\d{4}|\S+@\S+|\(314\) 555-0142|Quillfeather/)![0]);
    }

    // Private-only identifiers are sentinels for the whole serialized output, wherever they land.
    const withIdentifier: PrivateArchive = structuredClone(archive);
    withIdentifier.people.find((person) => person.id === "p_a2")!.privateIdentifiers = [{ kind: "draft_serial", value: "DS-4471-K" }];
    const tampered = structuredClone(bundle);
    tampered.archiveId = "leak-DS-4471-K";
    const findings = checkExportedBundle(tampered, serialize(tampered), withIdentifier, 2026);
    expect(findings.map((finding) => finding.kind)).toEqual(["private_identifier:draft_serial"]);
  });

  test("review-deceased and export project and re-check content overlays with zero homonym exemption", async () => {
    const archive = readJson<PrivateArchive>("private.local.json");
    // Add a deceased ancestor sharing the exact full name of the hidden living proband (homonym).
    archive.people.push({
      id: "p_homonym",
      displayName: LIVING_NAME,
      givenName: "Tobias",
      surname: "Harrow",
      livingStatus: "deceased",
      researchStatus: "complete",
      epistemic: "documented",
      confidence: "high",
      birth: { raw: "1840", qualifier: "exact", earliestYear: 1840, latestYear: 1840, sortYear: 1840 },
      death: { raw: "1905", qualifier: "exact", earliestYear: 1905, latestYear: 1905, sortYear: 1905 },
      privateIdentifiers: [
        { kind: "draft_serial", value: "OVL-9988-X" },
        { kind: "other", value: "A7K" },
      ],
    });
    const archivePath = write("overlay-archive.json", JSON.stringify(archive));
    const draftOverlay: PrivateContentOverlay = {
      kind: "private-content-overlay",
      schemaVersion: SCHEMA_VERSION,
      archiveId: archive.archiveId,
      locale: "de",
      generatedAt: "2026-01-01T00:00:00Z",
      title: "Das Harrow-Testarchiv",
      people: {
        p_a1: { privateSummary: "Lebende Person darf nie gestempelt werden." },
        p_a2: {
          privateSummary: `Glasbläser, erwähnt von ${LIVING_NAME}.`,
          // Contains a privateIdentifier -> must fail closed (not be rewritten to "[living relative]").
          privateHighlight: "Akte OVL-9988-X erhalten.",
          occupation: "Glasbläser",
        },
      },
    };
    const draftPath = write("overlay-de.draft.json", JSON.stringify(draftOverlay));
    const reviewedArchivePath = join(scratch, "overlay-archive.reviewed.json");
    const reviewedOverlayPath = join(scratch, "overlay-de.reviewed.json");

    // Colliding --out and --overlay-out must fail with usage error 2.
    expect(
      await main([
        "review-deceased",
        `--input=${archivePath}`,
        `--out=${reviewedArchivePath}`,
        "--reviewer=Editor",
        "--reference-year=2026",
        `--overlay-in=${draftPath}`,
        `--overlay-out=${reviewedArchivePath}`,
      ]),
    ).toBe(2);

    expect(
      await main([
        "review-deceased",
        `--input=${archivePath}`,
        `--out=${reviewedArchivePath}`,
        "--reviewer=Editor",
        "--reference-year=2026",
        `--overlay-in=${draftPath}`,
        `--overlay-out=${reviewedOverlayPath}`,
      ]),
    ).toBe(0);

    const reviewedOverlay = readJson<PrivateContentOverlay>("overlay-de.reviewed.json");
    expect(reviewedOverlay.people?.p_a1?.summary).toBeUndefined();
    expect(reviewedOverlay.people?.p_a2?.summary?.text).toBe(
      "Glasbläser, erwähnt von [living relative].",
    );
    expect(reviewedOverlay.people?.p_a2?.notableHighlight).toBeUndefined();

    const exportedBundlePath = join(scratch, "site-de/published-bundle.json");
    expect(
      await main([
        "export",
        `--input=${reviewedArchivePath}`,
        `--out=${exportedBundlePath}`,
        `--overlay=${reviewedOverlayPath}`,
        "--mode=public-strict",
        "--reference-year=2026",
      ]),
    ).toBe(0);

    const exportedOverlayText = readFileSync(join(scratch, "site-de/overlay-de.json"), "utf8");
    const exportedBundle = validatePublishedBundle(readJson("site-de/published-bundle.json"));
    const exportedOverlay = validateContentOverlay(JSON.parse(exportedOverlayText), exportedBundle);
    expect(exportedOverlay.title).toBe("Das Harrow-Testarchiv");
    expect(exportedOverlay.people?.p_a2?.occupation).toBe("Glasbläser");
    expect(exportedOverlay.people?.p_a1).toBeUndefined();
    expect(exportedOverlayText).not.toContain("Quillfeather");
    expect(exportedOverlayText).not.toContain("OVL-9988-X");

    // Re-exporting into a directory with an existing sibling overlay (or compressed sibling) without --overlay must fail closed.
    expect(
      await main([
        "export",
        `--input=${reviewedArchivePath}`,
        `--out=${exportedBundlePath}`,
        "--mode=public-strict",
        "--reference-year=2026",
      ]),
    ).toBe(1);

    write("site-gz/overlay-de.json.gz", "stale");
    expect(
      await main([
        "export",
        `--input=${reviewedArchivePath}`,
        `--out=${join(scratch, "site-gz/published-bundle.json")}`,
        "--mode=public-strict",
        "--reference-year=2026",
      ]),
    ).toBe(1);

    // A planned overlay symlink pointing at a different stale sibling must not exempt that stale sibling.
    const staleTarget = write("site-link/overlay-pt-br.json", "stale");
    symlinkSync(staleTarget, join(scratch, "site-link/overlay-de.json"));
    expect(
      await main([
        "export",
        `--input=${reviewedArchivePath}`,
        `--out=${join(scratch, "site-link/published-bundle.json")}`,
        `--overlay=${reviewedOverlayPath}`,
        "--mode=public-strict",
        "--reference-year=2026",
      ]),
    ).toBe(1);

    // Output path that would overwrite an input (even via symlinked dir or raw `symlink/..`) must exit 2 without touching sources.
    const sameDirOverlay = write("same-dir/overlay-de.json", readFileSync(reviewedOverlayPath, "utf8"));
    const sameDirArchive = write("same-dir/private.json", readFileSync(reviewedArchivePath, "utf8"));
    const sameDirSub = join(scratch, "same-dir/sub");
    mkdirSync(sameDirSub, { recursive: true });
    const aliasHolder = join(scratch, "alias-holder");
    mkdirSync(aliasHolder, { recursive: true });
    const aliasDir = join(aliasHolder, "same-dir-alias");
    const aliasSub = join(aliasHolder, "sub-alias");
    symlinkSync(join(scratch, "same-dir"), aliasDir);
    symlinkSync(sameDirSub, aliasSub);
    const rawOverlayBefore = readFileSync(sameDirOverlay, "utf8");
    const rawArchiveBefore = readFileSync(sameDirArchive, "utf8");
    // Direct dir, symlinked dir, kernel `symlink/..` on --overlay, kernel `symlink/..` on --input, and lexical `symlink/..` on --out.
    const collisionRuns: string[][] = [
      ["export", `--input=${reviewedArchivePath}`, `--out=${join(scratch, "same-dir/published-bundle.json")}`, `--overlay=${sameDirOverlay}`, "--reference-year=2026"],
      ["export", `--input=${reviewedArchivePath}`, `--out=${aliasDir}/published-bundle.json`, `--overlay=${sameDirOverlay}`, "--reference-year=2026"],
      ["export", `--input=${reviewedArchivePath}`, `--out=${join(scratch, "same-dir/published-bundle.json")}`, `--overlay=${aliasSub}/../overlay-de.json`, "--reference-year=2026"],
      ["export", `--input=${aliasSub}/../private.json`, `--out=${sameDirArchive}`, "--reference-year=2026"],
      ["export", `--input=${join(aliasHolder, "private-in.json")}`, `--out=${aliasSub}/../private-in.json`, "--reference-year=2026"],
    ];
    write("alias-holder/private-in.json", rawArchiveBefore);
    for (const args of collisionRuns) {
      expect(await main(args)).toBe(2);
    }
    expect(readFileSync(sameDirOverlay, "utf8")).toBe(rawOverlayBefore);
    expect(readFileSync(sameDirArchive, "utf8")).toBe(rawArchiveBefore);
    expect(readFileSync(join(aliasHolder, "private-in.json"), "utf8")).toBe(rawArchiveBefore);

    // A short identifier matching a fixed schema key ("ID") must not reject clean exports,
    // while a non-ISO generatedAt containing a short numeric identifier must still be caught.
    const withSchemaKeyId: PrivateArchive = structuredClone(archive);
    withSchemaKeyId.people.find((p) => p.id === "p_homonym")!.privateIdentifiers!.push(
      { kind: "other", value: "ID" },
      { kind: "other", value: "123" },
    );
    expect(checkExportedBundle(exportedBundle, JSON.stringify(exportedBundle), withSchemaKeyId, 2026)).toEqual([]);
    const badTimestamp = structuredClone(exportedBundle);
    badTimestamp.generatedAt = "ref 123";
    expect(
      checkExportedBundle(badTimestamp, JSON.stringify(badTimestamp), withSchemaKeyId, 2026).map((f) => f.kind),
    ).toEqual(["private_identifier:other"]);

    // Colliding --out=overlay-de.json with overlay-de.json must exit 2 without writing.
    expect(
      await main([
        "export",
        `--input=${reviewedArchivePath}`,
        `--out=${join(scratch, "site-collide/overlay-de.json")}`,
        `--overlay=${reviewedOverlayPath}`,
        "--reference-year=2026",
      ]),
    ).toBe(2);
    expect(existsSync(join(scratch, "site-collide/overlay-de.json"))).toBe(false);

    // Independent final gate checkExportedOverlay blocks homonym names, short & long privateIdentifiers
    // (even after JSON newline escapes), living person keys, masks keys/IDs, and avoids generic-PII false positives.
    const cleanCheck = checkExportedOverlay(exportedOverlay, exportedOverlayText, archive, 2026);
    expect(cleanCheck).toEqual([]);

    const tamperedEmailOnly = structuredClone(exportedOverlay);
    tamperedEmailOnly.title = "Mail leak@example.org";
    const emailFindings = checkExportedOverlay(
      tamperedEmailOnly,
      JSON.stringify(tamperedEmailOnly),
      archive,
      2026,
    );
    expect(emailFindings.map((f) => f.kind)).toEqual(["email"]);

    const tamperedHomonym = structuredClone(exportedOverlay);
    tamperedHomonym.people = {
      ...tamperedHomonym.people,
      p_homonym: {
        summary: `Biografie von ${LIVING_NAME}`,
        contradictions: { [LIVING_NAME]: { title: "Hinweis" } },
      },
    };
    const homonymFindings = checkExportedOverlay(
      tamperedHomonym,
      JSON.stringify(tamperedHomonym),
      archive,
      2026,
    );
    expect(homonymFindings.map((f) => f.kind)).toContain("living_name");
    expect(JSON.stringify(homonymFindings)).not.toContain("Quillfeather");

    const tamperedLivingKey = structuredClone(exportedOverlay);
    tamperedLivingKey.people = { ...tamperedLivingKey.people, p_a1: { occupation: "Leak" } };
    expect(
      checkExportedOverlay(tamperedLivingKey, JSON.stringify(tamperedLivingKey), archive, 2026).map(
        (f) => f.kind,
      ),
    ).toContain("living_person_overlay");

    const tamperedIdentifier = structuredClone(exportedOverlay);
    tamperedIdentifier.title = "Archiv OVL-9988-X";
    const idFindings = checkExportedOverlay(
      tamperedIdentifier,
      JSON.stringify(tamperedIdentifier),
      archive,
      2026,
    );
    expect(idFindings.map((f) => f.kind)).toContain("private_identifier:draft_serial");
    expect(JSON.stringify(idFindings)).not.toContain("p_homonym");

    const tamperedShortIdentifier = structuredClone(exportedOverlay);
    tamperedShortIdentifier.title = "Metadata\nA7K";
    expect(
      checkExportedOverlay(
        tamperedShortIdentifier,
        JSON.stringify(tamperedShortIdentifier),
        archive,
        2026,
      ).map((f) => f.kind),
    ).toEqual(["private_identifier:other"]);

    // --overlays-dir exports multiple overlays and refuses duplicate locales.
    const overlaysDir = join(scratch, "overlays-dir");
    write("overlays-dir/de.json", readFileSync(reviewedOverlayPath, "utf8"));
    write(
      "overlays-dir/es.json",
      JSON.stringify({
        kind: "private-content-overlay",
        schemaVersion: SCHEMA_VERSION,
        archiveId: archive.archiveId,
        locale: "es",
        generatedAt: "2026-01-01T00:00:00Z",
        title: "Archivo de prueba Harrow",
        people: { p_a2: { summary: createReviewedText("Vidriero.", "Editor", "2026-01-01T00:00:00Z") } },
      } satisfies PrivateContentOverlay),
    );
    expect(
      await main([
        "export",
        `--input=${reviewedArchivePath}`,
        `--out=${join(scratch, "site-multi/published-bundle.json")}`,
        `--overlays-dir=${overlaysDir}`,
        "--reference-year=2026",
      ]),
    ).toBe(0);
    expect(existsSync(join(scratch, "site-multi/overlay-de.json"))).toBe(true);
    expect(existsSync(join(scratch, "site-multi/overlay-es.json"))).toBe(true);

    // Duplicate locale across --overlay and --overlays-dir exits with usage error 2.
    expect(
      await main([
        "export",
        `--input=${reviewedArchivePath}`,
        `--out=${join(scratch, "site-dup/published-bundle.json")}`,
        `--overlay=${reviewedOverlayPath}`,
        `--overlays-dir=${overlaysDir}`,
        "--reference-year=2026",
      ]),
    ).toBe(2);
    expect(existsSync(join(scratch, "site-dup/published-bundle.json"))).toBe(false);

    // Projecting directly with a stale hash drops the field cleanly.
    const directProjected = projectContentOverlay(archive, draftOverlay, {
      mode: "public-strict",
      referenceYear: 2026,
    });
    expect(directProjected.people?.p_a2?.summary).toBeUndefined();
    expect(directProjected.people?.p_a2?.occupation).toBe("Glasbläser");
  });

  test("review preserves paragraphs, scrubs short names and requires explicit metadata removal", async () => {
    const a = readJson<PrivateArchive>("private.local.json");
    a.people[0]!.nameVariants = ["Jane {Q}", "Unknown"];
    const photo = a.media.find((m) => m.src.endsWith("A2-edmund-harrow-headstone.jpg"))!;
    delete photo.exifStripped;
    a.stories.push({
      id: "test", title: "Book", subtitle: "A story", era: "Past", region: "West", tag: "discovery",
      personIds: ["p_a2"], placeIds: [], summary: "Unknown",
      body: "1842 at St. Mary's Church\n\nTobias Harrow  and Jane {Q} lived at 42 Birch St.",
    });
    const input = write("review-input.json", JSON.stringify(a));
    const out = join(scratch, "reviewed.json");
    expect(await main(["review-deceased", "--input=" + input, "--out=" + out, "--reviewer=Editor"])).toBe(0);
    const reviewed = readJson<PrivateArchive>("reviewed.json");
    expect(reviewed.stories[0]?.reviewedBody?.text).toBe(
      "1842 at St. Mary's Church\n\n[living relative] and [living relative] lived at [street address omitted]",
    );
    expect(reviewed.media.find((m) => m.id === photo.id)!.reviewedCaption).toBeUndefined();
    const bundle = projectToPublicBundle(a, { mode: "public-strict", referenceYear: 2026 });
    bundle.title = "Tobias Harrow";
    expect(checkExportedBundle(bundle, JSON.stringify(bundle), a, 2026)[0]?.kind).toBe("living_name");
  });

  test("refuses archives from a newer schema version, and non-archives", async () => {
    const newer = { ...readJson<PrivateArchive>("private.local.json"), schemaVersion: SCHEMA_VERSION + 1 };
    write("newer.local.json", JSON.stringify(newer));
    for (const command of ["audit", "export", "review-deceased"]) {
      output.length = 0;
      const args = [command, `--input=${join(scratch, "newer.local.json")}`, ...(command === "review-deceased" ? ["--reviewer=Editor"] : []), ...(command !== "audit" ? [`--out=${join(scratch, "never.json")}`] : [])];
      expect(await main(args)).toBe(1);
      expect(output.join("\n")).toMatch(/Refusing to open schemaVersion/);
    }
    expect(existsSync(join(scratch, "never.json"))).toBe(false);

    // A published bundle is not an archive.
    expect(await main(["audit", `--input=${join(scratch, "bundle-public-strict.json")}`])).toBe(1);
    expect(await main(["export", `--input=${join(scratch, "missing.json")}`, `--out=${join(scratch, "never.json")}`])).toBe(1);
  });

  test("review-deceased rejects unknown or privacy-restricted --consent-living-ids before writing", async () => {
    const a = readJson<PrivateArchive>("private.local.json");
    a.people.push({
      id: "p_restricted",
      displayName: "Restricted Person",
      livingStatus: "living",
      restriction: "PRIVACY",
      epistemic: "candidate",
      researchStatus: "living",
      confidence: "unverified",
    });
    const input = write("consent-input.json", JSON.stringify(a));
    const out = join(scratch, "consent-out.json");
    expect(await main(["review-deceased", `--input=${input}`, `--out=${out}`, "--reviewer=Editor", "--consent-living-ids=p_a1,p_typo"])).toBe(2);
    expect(existsSync(out)).toBe(false);
    expect(await main(["review-deceased", `--input=${input}`, `--out=${out}`, "--reviewer=Editor", "--consent-living-ids=p_restricted"])).toBe(2);
    expect(existsSync(out)).toBe(false);
    expect(await main(["review-deceased", `--input=${input}`, `--out=${out}`, "--reviewer=Editor", "--consent-living-ids=p_a1"])).toBe(0);
    expect(existsSync(out)).toBe(true);
  });

  test("import-genealogy classifies unrecognized types separately from living_or_unknown_person and prints hints", async () => {
    output.length = 0;
    const code = await main([
      "import-genealogy",
      `--source=${join(scratch, "snapshot")}`,
      `--out=${join(scratch, "classified.json")}`,
      `--copy-evidence=${join(scratch, "classified-evidence")}`,
      "--reference-year=2026",
    ]);
    expect(code).toBe(0);
    const logs = output.join("\n");
    expect(logs).toContain("unrecognized_type");
    expect(logs).toContain("pdf_embedded_exif");
  });
});

describe("import-gedcom", () => {
  test("rejects .gdz/ZIP and empty/garbage files without touching preexisting output, and decodes ANSI", async () => {
    const existing = write("keep-me.json", '{"keep":true}\n');
    const fakeZip = write("tree.gdz", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]));
    expect(await main(["import-gedcom", `--input=${fakeZip}`, `--out=${existing}`])).toBe(2);
    expect(readFileSync(existing, "utf8")).toBe('{"keep":true}\n');

    const junk = write("junk.ged", "not a gedcom file at all\n");
    expect(await main(["import-gedcom", `--input=${junk}`, `--out=${existing}`])).toBe(1);
    expect(readFileSync(existing, "utf8")).toBe('{"keep":true}\n');

    const ansiBytes = Buffer.from(
      "0 HEAD\r\n1 CHAR ANSI\r\n0 @I1@ INDI\r\n1 NAME Jos\u00e9 /M\u00fcller/\r\n1 BIRT\r\n2 DATE 1860\r\n1 DEAT Y\r\n0 TRLR\r\n",
      "latin1",
    );
    const ansiPath = write("ansi.ged", ansiBytes);
    const ansiOut = join(scratch, "ansi-out.json");
    expect(await main(["import-gedcom", `--input=${ansiPath}`, `--out=${ansiOut}`])).toBe(0);
    const parsed = readJson<PrivateArchive>("ansi-out.json");
    expect(parsed.people[0]?.displayName).toBe("José Müller");
  });
});

test("intake returns failure on unreadable or unacknowledged submissions and records only confirmed IDs", async () => {
  const id = "2026-01-01T00-00-00-000Z-00000000-0000-4000-8000-000000000000";
  const submission = { id, kind: "document", title: "Letter", attachments: [] };
  const fetch = spyOn(globalThis, "fetch");
  try {
    for (const [unreadable, acknowledged, missing, code, confirmed] of [
      [0, [id], [], 0, true],
      [1, [id], [], 1, true],
      [0, ["unrequested"], [], 1, false],
      [0, [id], [id], 1, false],
    ] as const) {
      fetch.mockResolvedValueOnce(Response.json({ submissions: [submission], unreadable }))
        .mockResolvedValueOnce(Response.json({ acknowledged, missing }));
      expect(await main(["intake", "pull", "--endpoint=https://example.invalid", "--token=t", "--ack", "--out=" + scratch])).toBe(code);
      const index = readJson<{ submissions: { acknowledged: boolean }[] }>("intake-index.json");
      expect(index.submissions[0]?.acknowledged).toBe(confirmed);
    }
  } finally {
    fetch.mockRestore();
  }
});

describe("demo and usage", () => {
  test("demo writes a valid fictional bundle", async () => {
    expect(await main(["demo", `--out=${join(scratch, "demo/bundle.json")}`])).toBe(0);
    const bundle = validatePublishedBundle(readJson("demo/bundle.json"));
    expect(bundle.kind).toBe("published-bundle");
    expect(bundle.people.length).toBeGreaterThan(10);
  });

  test("usage errors exit 2", async () => {
    expect(await main([])).toBe(2);
    expect(await main(["help"])).toBe(0);
    expect(await main(["frobnicate"])).toBe(2);
    expect(await main(["intake"])).toBe(2);
    expect(await main(["demo"])).toBe(2);
    expect(await main(["demo", "--out=x.json", "--bogus"])).toBe(2);
    expect(await main(["export", "--input=a.json", "--out=b.json", "--mode=everything"])).toBe(2);
    expect(await main(["export", "--input=a.json", "--out=b.json", "--reference-year=soon"])).toBe(2);
    expect(await main(["intake", "pull", "--endpoint=http://archive.example", "--token=t", `--out=${scratch}`])).toBe(2);
  });
});
