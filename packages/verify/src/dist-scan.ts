/** Scan built files for private strings, family-only bundles, source maps, asset limits and CSP. */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import {
  validateContentOverlay,
  validatePublishedBundle,
  type PublishedContentOverlay,
} from "@found/core";

/** Cloudflare Pages rejects any single static asset over 25 MiB. */
export const MAX_PAGES_ASSET_BYTES = 25 * 1024 * 1024;

/** Marker compiled into `apps/web/build/_worker.js` when a build requires the passcode gate. */
export const REQUIRED_GATE_MARKER = "__FOUND_REQUIRES_GATE_ACTIVE__";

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
const SCRIPT_TAG = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const DATA_BLOCK_TYPE = /\btype\s*=\s*["']?(?:application\/(?:ld\+)?json|importmap|speculationrules)\b/i;

/** Lowercase letters and digits only, so slugs and reformatted numbers match. */
function squash(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Sentinels present in `text`, as written or reformatted, plus any SSN. */
export function findPrivateStrings(text: string, options: { rawOnly?: boolean } = {}): string[] {
  const squashed = options.rawOnly ? "" : squash(text);
  const found = Object.entries(SENTINELS)
    .filter(([, value]) => text.includes(value) || (!options.rawOnly && squashed.includes(squash(value))))
    .map(([name]) => `sentinel ${name}`);
  // Report where, never what: a real SSN must not be copied into CI logs.
  for (const match of text.matchAll(SSN)) found.push(`SSN-shaped number at offset ${match.index}`);
  return found;
}

function isVerifiedBinaryAsset(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  // PNG
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return true;
  }
  // WOFF2
  if (bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32) return true;
  return false;
}

function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(SCRIPT_TAG)) {
    const attributes = match[1] ?? "";
    const body = match[2] ?? "";
    if (/\bsrc\s*=/i.test(attributes) || DATA_BLOCK_TYPE.test(attributes) || body.trim() === "") continue;
    hashes.push(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return hashes;
}

/** Problems with the Content-Security-Policy in a Cloudflare `_headers` file. */
export function checkHeaders(headers: string, requiredScriptHashes: readonly string[] = []): string[] {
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
      if (values.includes("*") || values.includes("http:") || values.includes("https:")) {
        problems.push(`Content-Security-Policy ${name} allows any origin`);
      }
      if (values.includes("'unsafe-eval'")) {
        problems.push(`Content-Security-Policy ${name} allows eval`);
      }
      if (values.includes("'unsafe-inline'")) {
        problems.push(`Content-Security-Policy ${name} allows unsafe-inline`);
      }
    }
    const connectValues = directives.get("connect-src") ?? [];
    if (connectValues.includes("*") || connectValues.includes("http:") || connectValues.includes("https:")) {
      problems.push("Content-Security-Policy connect-src allows any origin");
    }
    if (requiredScriptHashes.length > 0) {
      const scriptSources = directives.get("script-src") ?? fallback ?? [];
      for (const hash of requiredScriptHashes) {
        if (!scriptSources.includes(hash)) {
          problems.push(`Content-Security-Policy script-src is missing inline script hash ${hash} (run seal-csp)`);
        }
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
const PRIVATE_DATA_KIND = /"kind\\*"\s*:\s*\\*"(?:private-archive|private-content-overlay)\\*"/;
const OVERLAY_FILENAME = /(?:^|\/)overlay-([^/]+)\.json$/;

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
 * a family-passcode bundle unless the command line says the deploy is gated AND
 * `_worker.js` carries the compiled gate-required marker.
 */
export function scanDist(
  dir: string,
  { allowFamilyBundle = process.argv.includes("--allow-family-bundle") } = {}
): DistScanResult {
  const problems: string[] = [];
  let files = 0;
  let headersText: string | null = null;
  let workerText: string | null = null;
  let hasFamilyBundle = false;
  const htmlScriptHashes = new Set<string>();
  const allShownFiles: string[] = [];
  const bundleMediaByDir = new Map<string, { bundleFile: string; refs: Set<string> }>();
  const bundleRawByDir = new Map<string, { bundleFile: string; raw: unknown }>();
  const jsonVariantsByLogical = new Map<string, Array<{ shown: string; text: string }>>();
  const overlaysByDir = new Map<
    string,
    Array<{ shown: string; overlay: PublishedContentOverlay }>
  >();
  let entries: string[];
  try {
    entries = readdirSync(dir, { recursive: true, encoding: "utf8" });
  } catch (error) {
    return { ok: false, files, problems: [`cannot read ${dir}: ${String(error)}`] };
  }
  for (const name of entries) {
    const path = join(dir, name);
    const shown = relative(dir, path).replace(/\\/g, "/");
    try {
      const stat = statSync(path);
      if (!stat.isFile()) continue;
      files++;
      allShownFiles.push(shown);
      problems.push(...findPrivateStrings(shown).map((what) => `${shown}: name has ${what}`));
      if (stat.size > MAX_PAGES_ASSET_BYTES) {
        problems.push(
          `${shown}: exceeds Cloudflare Pages 25 MiB asset limit (${(stat.size / (1024 * 1024)).toFixed(1)} MiB)`
        );
        continue;
      }
      if (/\.map(\.gz|\.br)?$/i.test(shown)) problems.push(`${shown}: source map`);
      const bytes = readContents(path);
      if (!shown.endsWith(".gz") && !shown.endsWith(".br") && isVerifiedBinaryAsset(bytes)) {
        // Scan binary media/fonts in latin1 without `squash()` so real EXIF/tEXt
        // sentinels and SSNs are still caught without multi-second UTF-8/regex overhead.
        const latin = bytes.toString("latin1");
        problems.push(...findPrivateStrings(latin, { rawOnly: true }).map((what) => `${shown}: ${what}`));
        continue;
      }
      const text = bytes.toString("utf8");
      problems.push(...findPrivateStrings(text).map((what) => `${shown}: ${what}`));
      if (FAMILY_BUNDLE.test(text)) {
        hasFamilyBundle = true;
        if (!allowFamilyBundle) {
          problems.push(`${shown}: family-passcode bundle (--allow-family-bundle is only for gated deploys)`);
        }
      }
      if (PRIVATE_DATA_KIND.test(text)) {
        problems.push(`${shown}: unprojected private archive or private overlay in build output`);
      }
      if (/sourceMappingURL=data:/.test(text)) problems.push(`${shown}: inline source map`);
      if (shown === "_headers") headersText = text;
      if (shown === "_worker.js") workerText = text;
      if (shown.endsWith(".html")) {
        for (const hash of inlineScriptHashes(text)) htmlScriptHashes.add(hash);
      }
      const logicalShown = shown.replace(/\.(?:gz|br)$/i, "");
      if (logicalShown === "published-bundle.json" || logicalShown.endsWith("/published-bundle.json")) {
        const variants = jsonVariantsByLogical.get(logicalShown) ?? [];
        variants.push({ shown, text });
        jsonVariantsByLogical.set(logicalShown, variants);
        try {
          const parsed = JSON.parse(text) as {
            kind?: unknown;
            media?: Array<{ src?: unknown }>;
          };
          if (parsed.kind === "published-bundle") {
            const bundleDir = dirname(logicalShown) === "." ? "" : dirname(logicalShown);
            if (Array.isArray(parsed.media) && (!bundleMediaByDir.has(bundleDir) || logicalShown === shown)) {
              const refs = new Set<string>();
              for (const m of parsed.media) {
                if (typeof m?.src === "string") {
                  refs.add(m.src.replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, ""));
                }
              }
              bundleMediaByDir.set(bundleDir, { bundleFile: shown, refs });
            }
            if (!bundleRawByDir.has(bundleDir) || logicalShown === shown) {
              bundleRawByDir.set(bundleDir, { bundleFile: shown, raw: parsed });
            }
          }
        } catch {
          // Non-bundle JSON or malformed JSON: handled by schema validation elsewhere.
        }
      }
      const overlayNameMatch = OVERLAY_FILENAME.exec(logicalShown);
      if (overlayNameMatch || (logicalShown.endsWith(".json") && text.includes('"published-content-overlay"'))) {
        const variants = jsonVariantsByLogical.get(logicalShown) ?? [];
        variants.push({ shown, text });
        jsonVariantsByLogical.set(logicalShown, variants);
        try {
          const parsed = JSON.parse(text) as unknown;
          const overlay = validateContentOverlay(parsed);
          if (overlayNameMatch && basename(logicalShown) !== `overlay-${overlay.locale}.json`) {
            problems.push(
              `${shown}: overlay filename does not match locale "${overlay.locale}"`,
            );
          }
          const overlayDir = dirname(logicalShown) === "." ? "" : dirname(logicalShown);
          const list = overlaysByDir.get(overlayDir) ?? [];
          list.push({ shown, overlay });
          overlaysByDir.set(overlayDir, list);
        } catch (error) {
          problems.push(
            `${shown}: invalid content overlay: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (error) {
      problems.push(`${shown}: cannot scan: ${String(error)}`);
    }
  }
  for (const [logicalShown, variants] of jsonVariantsByLogical) {
    if (variants.length < 2) continue;
    const canonical = variants.find((v) => v.shown === logicalShown) ?? variants[0]!;
    for (const variant of variants) {
      if (variant.shown !== canonical.shown && variant.text !== canonical.text) {
        problems.push(`${variant.shown}: compressed sibling diverges from ${canonical.shown}`);
      }
    }
  }
  for (const [bundleDir, { bundleFile, refs }] of bundleMediaByDir) {
    const evPrefix = bundleDir ? `${bundleDir}/evidence/` : "evidence/";
    for (const shown of allShownFiles) {
      if (!shown.startsWith(evPrefix)) continue;
      const relToBundle = bundleDir ? shown.slice(bundleDir.length + 1) : shown;
      if (!refs.has(relToBundle)) {
        problems.push(`${shown}: unreferenced evidence file (not referenced in ${bundleFile})`);
      }
    }
  }
  for (const [overlayDir, entries] of overlaysByDir) {
    const sibling = bundleRawByDir.get(overlayDir);
    if (!sibling) {
      for (const { shown } of entries) {
        problems.push(`${shown}: orphaned content overlay (no sibling published-bundle.json)`);
      }
      continue;
    }
    let validatedBundle;
    try {
      validatedBundle = validatePublishedBundle(sibling.raw);
    } catch (error) {
      for (const { shown } of entries) {
        problems.push(
          `${shown}: sibling ${sibling.bundleFile} is invalid: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      continue;
    }
    for (const { shown, overlay } of entries) {
      try {
        validateContentOverlay(overlay, validatedBundle);
      } catch (error) {
        problems.push(
          `${shown}: incompatible with sibling ${sibling.bundleFile}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  if (hasFamilyBundle && allowFamilyBundle) {
    if (workerText === null || !workerText.includes(REQUIRED_GATE_MARKER)) {
      problems.push(
        `_worker.js: missing or ungated worker for family-passcode deploy (rebuild so build/_worker.js enforces the passcode gate)`
      );
    }
  }
  if (files === 0) problems.push(`${dir} has no files to scan`);
  if (headersText === null) {
    problems.push("_headers is missing");
  } else {
    problems.push(...checkHeaders(headersText, [...htmlScriptHashes].sort()));
  }
  return { ok: problems.length === 0, files, problems };
}
