import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { checkCanaryBundle, distArgument } from "../src/canary-scan.ts";
import { checkHeaders, findPrivateStrings, scanDist, SENTINELS } from "../src/dist-scan.ts";
import { checkNVersion, runOracle } from "../src/n-version-oracle.ts";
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

describe("MoonBit oracle", () => {
  test("a malformed payload throws instead of returning verdicts", () => {
    expect(() => runOracle(["L|a|nonsense"], 1)).toThrow("line 1");
    expect(() => runOracle([], 0)).toThrow("empty payload");
  });

  test("agrees with core on every case", () => {
    const result = checkNVersion();
    expect(result.discrepancies).toEqual([]);
    expect(result.livingCases).toBeGreaterThan(5000);
    expect(result.chronologyCases).toBeGreaterThan(2000);
  }, 60_000);
});

describe("canary bundle", () => {
  test.each(["public-strict", "family-passcode"] as const)("%s leaks nothing", (mode) => {
    expect(checkCanaryBundle(mode).problems).toEqual([]);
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

  test("rejects a family-passcode bundle unless the deploy is declared gated", () => {
    const bundle = (mode: string) => JSON.stringify({ projectionMode: mode, people: [] }, null, 2);
    const family = bundle("family-passcode");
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
      expect(scan({ _headers: HEADERS, [name]: content }, { allowFamilyBundle: true }).ok).toBe(true);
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
    expect(csp("default-src 'self'; script-src 'self' 'unsafe-eval'")).toHaveLength(1);
    expect(csp("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'")).toEqual([]);
  });

  test("--dist needs a directory", () => {
    expect(distArgument([])).toBeUndefined();
    expect(distArgument(["--dist=build"])).toBe("build");
    expect(() => distArgument(["--dist"])).toThrow();
    expect(() => distArgument(["--dist="])).toThrow();
  });
});
