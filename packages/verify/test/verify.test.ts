import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { createDemoArchive, projectToPublicBundle } from "@found/core";
import { checkCanaryBundle, checkCanaryOverlay, distArgument } from "../src/canary-scan.ts";
import { checkHeaders, findPrivateStrings, MAX_PAGES_ASSET_BYTES, REQUIRED_GATE_MARKER, scanDist, SENTINELS } from "../src/dist-scan.ts";
import { checkLifecycle, checkMutations, DESIGN_RULES } from "../src/spock-verifier.ts";

describe("publish lifecycle", () => {
  test("matches the state space Spock reports for publish-lifecycle.spk", () => {
    const result = checkLifecycle();
    expect(result.violations).toEqual([]);
    expect(result.canAlwaysPublish).toBe(true);
    // `spock check --exact` prints 222 distinct states, depth 7 and 1,421
    // generated: these 1,413 edges plus the 8 initial states.
    expect(result).toMatchObject({ states: 222, edges: 1413, depth: 7, publishedStates: 27 });
  });

  test("every rule is needed", () => {
    const mutations = checkMutations();
    expect(mutations.map((m) => m.rule).sort()).toEqual(
      (Object.keys(DESIGN_RULES) as (keyof typeof DESIGN_RULES)[]).sort()
    );
    for (const mutation of mutations) expect(mutation).toMatchObject({ ok: true });
  });

  test("a violation comes with the shortest run that reaches it", () => {
    const { violations } = checkLifecycle({ ...DESIGN_RULES, flagRevokes: false });
    expect(violations.map((v) => v.invariant)).toEqual(["InvNoLivingLeakPublished"]);
    expect(violations[0]!.trace.map((step) => step.action)).toEqual([
      "init",
      "reviewText",
      "markPublishable",
      "publish",
      "flagLivingMention",
    ]);
  });
});

describe("canary bundle", () => {
  test.each(["public-strict", "family-passcode"] as const)("%s leaks nothing", (mode) => {
    expect(checkCanaryBundle(mode).problems).toEqual([]);
    expect(checkCanaryOverlay(mode).problems).toEqual([]);
  });
});

describe("artifact scan", () => {
  const root = mkdtempSync(join(tmpdir(), "found-dist-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const HEADERS = "/*\n  Content-Security-Policy: default-src 'self'\n";
  let next = 0;
  function scan(files: Record<string, string | Uint8Array>, options?: { allowFamilyBundle: boolean }) {
    const dir = join(root, String(next++));
    mkdirSync(dir);
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), content);
    }
    return scanDist(dir, options);
  }

  test("a clean build passes", () => {
    expect(scan({ _headers: HEADERS, "index.html": "<p>1850-1900</p>" })).toEqual({
      ok: true,
      files: 2,
      problems: [],
    });
  });

  test("an empty or missing directory fails", () => {
    expect(scan({}).ok).toBe(false);
    expect(scanDist(join(root, "absent")).ok).toBe(false);
  });

  test.each(Object.entries(SENTINELS))("finds the %s sentinel", (_, value) => {
    expect(scan({ _headers: HEADERS, "a/b.js": `x="${value}"` }).ok).toBe(false);
  });

  test("finds private strings when compressed, reformatted or in a file name", () => {
    const text = `x="${SENTINELS.address}"`;
    expect(scan({ _headers: HEADERS, "a.js.gz": gzipSync(text) }).ok).toBe(false);
    expect(findPrivateStrings("canary-living-name-8841.jpg")).toEqual(["sentinel livingName"]);
    expect(scan({ _headers: HEADERS, "canary-living-name-8841.jpg": "" }).ok).toBe(false);
    expect(findPrivateStrings("call (555) 019 9988")).toEqual(["sentinel phone"]);
  });

  test("finds any SSN without repeating it, and ignores dates", () => {
    const found = findPrivateStrings("ssn 123-45-6789");
    expect(found).toEqual(["SSN-shaped number at offset 4"]);
    expect(findPrivateStrings("1908-06-17 and 12-123-45-67890")).toEqual([]);
  });

  test("rejects a family-passcode bundle unless the deploy is declared gated with a gated _worker.js", () => {
    const bundle = (mode: string) => JSON.stringify({ projectionMode: mode, people: [] }, null, 2);
    const family = bundle("family-passcode");
    const gatedWorker = `export const GATE_MARKER = "${REQUIRED_GATE_MARKER}";`;
    for (const [name, content] of Object.entries({
      "local-preview/published-bundle.json": family,
      "nested.json": JSON.stringify({ data: { bundle: JSON.parse(family) } }),
      "a.json.gz": gzipSync(family),
      "a.json.br": brotliCompressSync(family),
      "inlined.html": `<script type="application/json">${JSON.stringify({ body: family })}</script>`,
    })) {
      expect(scan({ _headers: HEADERS, [name]: content }).problems).toEqual([
        `${name}: family-passcode bundle (--allow-family-bundle is only for gated deploys)`,
      ]);
      // Even with --allow-family-bundle, missing or ungated _worker.js must fail closed.
      expect(scan({ _headers: HEADERS, [name]: content }, { allowFamilyBundle: true }).ok).toBe(false);
      expect(
        scan(
          { _headers: HEADERS, "_worker.js": "export default { fetch() {} }", [name]: content },
          { allowFamilyBundle: true },
        ).ok,
      ).toBe(false);
      expect(
        scan(
          { _headers: HEADERS, "_worker.js": gatedWorker, [name]: content },
          { allowFamilyBundle: true },
        ).ok,
      ).toBe(true);
    }
    // The public bundle, and viewer code that merely knows the mode, both pass.
    expect(
      scan({
        _headers: HEADERS,
        "demo.json": bundle("public-strict"),
        "a.js": 'b.projectionMode==="family-passcode"?"Family":"Public"',
      }).problems
    ).toEqual([]);
  });

  test("enforces Cloudflare Pages 25 MiB asset cap, orphan evidence check, and binary sentinel/SSN scanning", () => {
    const oversized = new Uint8Array(MAX_PAGES_ASSET_BYTES + 1);
    const overRes = scan({ _headers: HEADERS, "big.bin": oversized });
    expect(overRes.ok).toBe(false);
    expect(overRes.problems.some((p) => p.includes("25 MiB"))).toBe(true);

    // JPEG magic bytes with an SSN embedded in an unstripped comment must still fail.
    const jpegWithSsn = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0x00, 0x10]),
      Buffer.from("SSN 123-45-6789"),
      Buffer.from([0xff, 0xd9]),
    ]);
    expect(scan({ _headers: HEADERS, "photo.jpg": jpegWithSsn }).ok).toBe(false);

    // Clean JPEG passes.
    const cleanJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    expect(scan({ _headers: HEADERS, "photo.jpg": cleanJpeg }).ok).toBe(true);

    // Orphan file under evidence/ not referenced by sibling published-bundle.json fails.
    const pubBundle = JSON.stringify({
      kind: "published-bundle",
      projectionMode: "public-strict",
      media: [{ id: "m1", src: "evidence/portraits/a2.jpg" }],
    });
    expect(
      scan({
        _headers: HEADERS,
        "family/published-bundle.json": pubBundle,
        "family/evidence/portraits/a2.jpg": cleanJpeg,
      }).problems,
    ).toEqual([]);
    const orphanRes = scan({
      _headers: HEADERS,
      "family/published-bundle.json": pubBundle,
      "family/evidence/portraits/a2.jpg": cleanJpeg,
      "family/evidence/portraits/stale-living.jpg": cleanJpeg,
    });
    expect(orphanRes.ok).toBe(false);
    expect(orphanRes.problems[0]).toContain("unreferenced evidence file");
  });

  test("validates built content overlays, blocks private/family/orphan/compressed leaks, and enforces full sibling bundle consistency", () => {
    const gatedWorker = `export const GATE_MARKER = "${REQUIRED_GATE_MARKER}";`;
    const demoArchive = createDemoArchive();
    const publicBundle = projectToPublicBundle(demoArchive, { mode: "public-strict", referenceYear: 2026 });
    const familyBundle = projectToPublicBundle(demoArchive, { mode: "family-passcode", referenceYear: 2026 });
    const decPerson = publicBundle.people.find((p) => !p.isLiving && !p.isRedactedPlaceholder)!;
    const livingPerson = publicBundle.people.find((p) => p.isLiving || p.isRedactedPlaceholder)!;

    const bundleJson = (mode: "public-strict" | "family-passcode") =>
      JSON.stringify(mode === "public-strict" ? publicBundle : familyBundle);
    const overlay = (overrides: Record<string, unknown> = {}) =>
      JSON.stringify({
        kind: "published-content-overlay",
        schemaVersion: 1,
        archiveId: publicBundle.archiveId,
        locale: "de",
        projectionMode: "public-strict",
        generatedAt: "2026-01-01T00:00:00Z",
        title: "Familienarchiv",
        people: { [decPerson.id]: { occupation: "Uhrmacher" } },
        ...overrides,
      });

    // Clean public-strict bundle + overlay passes.
    expect(
      scan({
        _headers: HEADERS,
        "family/published-bundle.json": bundleJson("public-strict"),
        "family/overlay-de.json": overlay(),
      }).problems,
    ).toEqual([]);

    // family-passcode overlay fails without --allow-family-bundle + gated _worker.js.
    expect(
      scan({
        _headers: HEADERS,
        "family/published-bundle.json": bundleJson("family-passcode"),
        "family/overlay-de.json": overlay({ projectionMode: "family-passcode" }),
      }).ok,
    ).toBe(false);
    expect(
      scan(
        {
          _headers: HEADERS,
          "_worker.js": gatedWorker,
          "family/published-bundle.json": bundleJson("family-passcode"),
          "family/overlay-de.json": overlay({ projectionMode: "family-passcode" }),
        },
        { allowFamilyBundle: true },
      ).problems,
    ).toEqual([]);

    // Orphan overlay with no sibling published-bundle.json fails closed.
    expect(
      scan({
        _headers: HEADERS,
        "family/overlay-de.json": overlay(),
      }).ok,
    ).toBe(false);

    // Compressed overlay with PII fails closed.
    expect(
      scan({
        _headers: HEADERS,
        "family/published-bundle.json": bundleJson("public-strict"),
        "family/overlay-de.json.gz": gzipSync(overlay({ title: "Contact test@example.org" })),
      }).ok,
    ).toBe(false);

    // Divergent compressed bundle sibling fails closed (cannot smuggle stale evidence refs).
    expect(
      scan({
        _headers: HEADERS,
        "family/published-bundle.json": bundleJson("public-strict"),
        "family/published-bundle.json.gz": gzipSync(
          JSON.stringify({ ...publicBundle, title: "Stale compressed copy" }),
        ),
      }).ok,
    ).toBe(false);

    // Raw private-content-overlay in build output always fails closed.
    expect(
      scan({
        _headers: HEADERS,
        "family/published-bundle.json": bundleJson("public-strict"),
        "family/overlay-de.json": JSON.stringify({
          kind: "private-content-overlay",
          schemaVersion: 1,
          archiveId: publicBundle.archiveId,
          locale: "de",
          generatedAt: "2026-01-01T00:00:00Z",
        }),
      }).ok,
    ).toBe(false);

    // Mismatched filename locale, archiveId, PII, living person, dangling story/event, or mode mismatch all fail.
    for (const [name, content] of [
      ["family/overlay-fr.json", overlay({ locale: "de" })],
      ["family/overlay-de.json", overlay({ archiveId: "other" })],
      ["family/overlay-de.json", overlay({ title: "Contact test@example.org" })],
      ["family/overlay-de.json", overlay({ people: { [livingPerson.id]: { occupation: "Secret" } } })],
      ["family/overlay-de.json", overlay({ stories: { st_removed_after_redaction: { title: "Leaked" } } })],
      ["family/overlay-de.json", overlay({ events: { ev_removed_after_redaction: { placeLabel: "Leaked" } } })],
    ] as const) {
      expect(
        scan({
          _headers: HEADERS,
          "family/published-bundle.json": bundleJson("public-strict"),
          [name]: content,
        }).ok,
      ).toBe(false);
    }
    expect(
      scan(
        {
          _headers: HEADERS,
          "_worker.js": gatedWorker,
          "family/published-bundle.json": bundleJson("public-strict"),
          "family/overlay-de.json": overlay({ projectionMode: "family-passcode" }),
        },
        { allowFamilyBundle: true },
      ).ok,
    ).toBe(false);
  });

  test("finds source maps", () => {
    expect(scan({ _headers: HEADERS, "a.js.map": "{}" }).problems).toEqual([
      "a.js.map: source map",
    ]);
    expect(
      scan({ _headers: HEADERS, "a.js": "//# sourceMappingURL=data:application/json;base64,e30=" })
        .problems
    ).toEqual(["a.js: inline source map"]);
  });

  test("requires a usable Content-Security-Policy for every path", () => {
    const csp = (value: string) => checkHeaders(`/*\n  Content-Security-Policy: ${value}\n`);
    expect(scan({ "index.html": "" }).problems).toEqual(["_headers is missing"]);
    expect(checkHeaders("/*\n  X-Frame-Options: DENY\n")).toHaveLength(1);
    expect(checkHeaders("/admin/*\n  Content-Security-Policy: default-src 'self'\n")).toHaveLength(1);
    expect(checkHeaders(`${HEADERS}/embed\n  ! Content-Security-Policy\n`)).toHaveLength(1);
    expect(csp("img-src 'self'")).toHaveLength(1);
    expect(csp("default-src *")).toHaveLength(1);
    expect(csp("default-src https:")).toHaveLength(1);
    expect(csp("default-src 'self'; script-src 'self' 'unsafe-eval'")).toHaveLength(1);
    expect(csp("default-src 'self'; script-src 'self' 'unsafe-inline'")).toHaveLength(1);
    expect(csp("default-src 'self'; connect-src *")).toHaveLength(1);
    expect(csp("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'")).toEqual([]);
    // Unsealed inline <script> in built HTML fails until seal-csp adds its hash.
    expect(scan({ _headers: HEADERS, "index.html": "<script>console.log(1)</script>" }).ok).toBe(false);
  });

  test("--dist needs a directory", () => {
    expect(distArgument([])).toBeUndefined();
    expect(distArgument(["--dist=build"])).toBe("build");
    expect(() => distArgument(["--dist"])).toThrow();
    expect(() => distArgument(["--dist="])).toThrow();
  });
});
