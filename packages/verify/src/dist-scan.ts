/** Scan built files for private strings, family-only bundles, source maps and a missing CSP. */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";

/** Planted in the canary archive. None may appear in anything published. */
export const SENTINELS = {
  livingName: "CANARY_LIVING_NAME_8841",
  privateNote: "CANARY_PRIVATE_NOTE_9921",
  ssn: "999-00-4242",
  email: "canary.living@example.invalid",
  phone: "555-019-9988",
  address: "742 Evergreen Private Ln",
} as const;

const SSN = /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/g;

/** Lowercase letters and digits only, so slugs and reformatted numbers match. */
function squash(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Sentinels present in `text`, as written or reformatted, plus any SSN. */
export function findPrivateStrings(text: string): string[] {
  const squashed = squash(text);
  const found = Object.entries(SENTINELS)
    .filter(([, value]) => text.includes(value) || squashed.includes(squash(value)))
    .map(([name]) => `sentinel ${name}`);
  // Report where, never what: a real SSN must not be copied into CI logs.
  for (const match of text.matchAll(SSN)) found.push(`SSN-shaped number at offset ${match.index}`);
  return found;
}

/** Problems with the Content-Security-Policy in a Cloudflare `_headers` file. */
export function checkHeaders(headers: string): string[] {
  const policies: string[] = [];
  let path = "";
  for (const line of headers.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      path = line.trim();
      continue;
    }
    const header = line.trim();
    if (/^!\s*content-security-policy\s*$/i.test(header)) {
      return [`_headers removes Content-Security-Policy for ${path}`];
    }
    const policy = /^content-security-policy\s*:(.*)$/i.exec(header)?.[1];
    if (policy !== undefined && path === "/*") policies.push(policy);
  }
  if (policies.length === 0) return ["_headers sets no Content-Security-Policy for /*"];

  return policies.flatMap((policy) => {
    const directives = new Map(
      policy
        .split(";")
        .map((part) => part.trim().split(/\s+/))
        .filter((words) => words[0])
        .map(([name, ...values]) => [name!.toLowerCase(), values] as const)
    );
    const problems: string[] = [];
    const fallback = directives.get("default-src");
    if (!fallback?.length) problems.push("Content-Security-Policy has no default-src");
    for (const name of ["default-src", "script-src"]) {
      const values = directives.get(name) ?? [];
      if (values.includes("*")) problems.push(`Content-Security-Policy ${name} allows any origin`);
      if (values.includes("'unsafe-eval'")) {
        problems.push(`Content-Security-Policy ${name} allows eval`);
      }
    }
    return problems;
  });
}

/**
 * A bundle that may name living relatives. Matches JSON key syntax in any file,
 * including JSON escaped inside HTML; minified code uses unquoted keys.
 */
const FAMILY_BUNDLE = /"projectionMode\\*"\s*:\s*\\*"family-passcode\\*"/;

function readContents(path: string): Buffer {
  const bytes = readFileSync(path);
  if (path.endsWith(".gz")) return gunzipSync(bytes);
  if (path.endsWith(".br")) return brotliDecompressSync(bytes);
  return bytes;
}

export interface DistScanResult {
  ok: boolean;
  files: number;
  problems: string[];
}

/**
 * Check every file under `dir`. An empty or missing directory fails, and so does
 * a family-passcode bundle unless the command line says the deploy is gated.
 */
export function scanDist(
  dir: string,
  { allowFamilyBundle = process.argv.includes("--allow-family-bundle") } = {}
): DistScanResult {
  const problems: string[] = [];
  let files = 0;
  let hasHeaders = false;
  let entries: string[];
  try {
    entries = readdirSync(dir, { recursive: true, encoding: "utf8" });
  } catch (error) {
    return { ok: false, files, problems: [`cannot read ${dir}: ${String(error)}`] };
  }
  for (const name of entries) {
    const path = join(dir, name);
    const shown = relative(dir, path);
    try {
      if (!statSync(path).isFile()) continue;
      files++;
      const text = readContents(path).toString("utf8");
      problems.push(...findPrivateStrings(shown).map((what) => `${shown}: name has ${what}`));
      problems.push(...findPrivateStrings(text).map((what) => `${shown}: ${what}`));
      if (!allowFamilyBundle && FAMILY_BUNDLE.test(text)) {
        problems.push(`${shown}: family-passcode bundle (--allow-family-bundle is only for gated deploys)`);
      }
      if (/\.map(\.gz|\.br)?$/i.test(shown)) problems.push(`${shown}: source map`);
      if (/sourceMappingURL=data:/.test(text)) problems.push(`${shown}: inline source map`);
      if (shown === "_headers") {
        hasHeaders = true;
        problems.push(...checkHeaders(text));
      }
    } catch (error) {
      problems.push(`${shown}: cannot scan: ${String(error)}`);
    }
  }
  if (files === 0) problems.push(`${dir} has no files to scan`);
  if (!hasHeaders) problems.push("_headers is missing");
  return { ok: problems.length === 0, files, problems };
}
