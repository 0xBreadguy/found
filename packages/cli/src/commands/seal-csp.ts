/**
 * found seal-csp --build=<dir>
 *
 * The site's CSP (`static/_headers`) has `script-src 'self'` with no
 * 'unsafe-inline', but SvelteKit writes a small inline bootstrap <script> into
 * every HTML page, and its content changes with each build. This command
 * hashes every inline script in the build output and adds the hashes to the
 * script-src of <dir>/_headers, so the strict policy and the app both hold.
 * Idempotent: previous hashes are replaced.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CliError, isDirectory, listFiles, parseFlags, writeFileAtomic } from "../lib/cli-kit";

const SCRIPT_TAG = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const DATA_BLOCK_TYPE = /\btype\s*=\s*["']?(?:application\/(?:ld\+)?json|importmap|speculationrules)\b/i;

/** `'sha256-...'` sources for every executable inline script in an HTML document. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(SCRIPT_TAG)) {
    const attributes = match[1] ?? "";
    const body = match[2] ?? "";
    if (/\bsrc\s*=/i.test(attributes) || DATA_BLOCK_TYPE.test(attributes) || body.trim() === "") continue;
    hashes.push(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return hashes;
}

/** Rewrites every `script-src` directive in a _headers file to carry exactly `hashes`. */
export function sealHeaders(headers: string, hashes: readonly string[]): string {
  let sealed = 0;
  const out = headers.replace(/^[ \t]*Content-Security-Policy:[^\r\n]*/gim, (line) =>
    line.replace(/([:;][ \t]*script-src)(?=[ \t;]|$)([^;]*)/gi, (_match, directive: string, sources: string) => {
      sealed++;
      const kept = sources.split(/\s+/).filter((source) => source !== "" && !source.startsWith("'sha256-"));
      return [directive, ...kept, ...hashes].join(" ");
    }),
  );
  if (sealed === 0) throw new CliError("_headers has no script-src directive to seal.");
  return out;
}

export function runSealCsp(argv: string[]): number {
  const flags = parseFlags(argv, { build: { type: "string", required: true } });
  const build = resolve(flags.build);
  if (!isDirectory(build)) throw new CliError(`--build is not a directory: ${flags.build}`);
  const headersPath = join(build, "_headers");
  if (!existsSync(headersPath)) throw new CliError(`${headersPath} not found — is this the Pages build output?`);

  const pages = listFiles(build).filter((file) => file.endsWith(".html"));
  const hashes = [...new Set(pages.flatMap((file) => inlineScriptHashes(readFileSync(join(build, file), "utf8"))))].sort();
  writeFileAtomic(headersPath, sealHeaders(readFileSync(headersPath, "utf8"), hashes));
  console.log(`Sealed ${headersPath}: ${hashes.length} inline script hash(es) from ${pages.length} HTML page(s).`);
  return 0;
}
