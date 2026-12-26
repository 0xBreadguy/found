#!/usr/bin/env bun
/**
 * Compiles `apps/web/worker.ts` into `apps/web/build/_worker.js` after `vite build`.
 *
 * Automatically detects whether the build output contains a `family-passcode`
 * bundle and compiles `__FOUND_REQUIRES_GATE__=true` into `_worker.js` so the
 * passcode gate fails closed (HTTP 503) even if `ARCHIVE_MODE` is unset or the
 * build is deployed from the wrong working directory.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";

const FAMILY_BUNDLE = /"projectionMode\\*"\s*:\s*\\*"family-passcode\\*"/;
const GATE_MARKER = "__FOUND_REQUIRES_GATE_ACTIVE__";

function readTextForModeScan(path: string): string {
  const bytes = readFileSync(path);
  if (path.endsWith(".gz")) return gunzipSync(bytes).toString("utf8");
  if (path.endsWith(".br")) return brotliDecompressSync(bytes).toString("utf8");
  return bytes.toString("utf8");
}

function buildContainsFamilyBundle(buildDir: string): boolean {
  for (const name of readdirSync(buildDir, { recursive: true, encoding: "utf8" })) {
    if (name === "_worker.js") continue;
    const full = join(buildDir, name);
    if (!statSync(full).isFile()) continue;
    if (!/\.(?:json|html|js|mjs|cjs|txt)(?:\.(?:gz|br))?$/i.test(name)) continue;
    if (FAMILY_BUNDLE.test(readTextForModeScan(full))) return true;
  }
  return false;
}

const webDir = resolve(import.meta.dir, "..");
const buildArg = process.argv.find((arg) => arg.startsWith("--build="))?.slice("--build=".length);
const buildDir = buildArg ? resolve(buildArg) : join(webDir, "build");
const outFile = join(buildDir, "_worker.js");

if (!existsSync(buildDir)) {
  console.error(`error: build directory not found: ${buildDir}`);
  process.exit(1);
}

const requiresGate = buildContainsFamilyBundle(buildDir);
const result = await Bun.build({
  entrypoints: [join(webDir, "worker.ts")],
  outdir: buildDir,
  naming: "_worker.js",
  target: "browser",
  format: "esm",
  define: {
    __FOUND_REQUIRES_GATE__: requiresGate ? "true" : "false",
  },
});

if (!result.success || !existsSync(outFile)) {
  for (const log of result.logs) console.error(log);
  console.error(`error: failed to bundle ${outFile}`);
  process.exit(1);
}

const compiled = readFileSync(outFile, "utf8");
if (compiled.includes("__FOUND_REQUIRES_GATE__")) {
  console.error(`error: ${outFile} still contains unexpanded __FOUND_REQUIRES_GATE__`);
  process.exit(1);
}
if (requiresGate && !compiled.includes(GATE_MARKER)) {
  console.error(`error: ${outFile} is missing expected ${GATE_MARKER} marker`);
  process.exit(1);
}
if (!requiresGate && compiled.includes(GATE_MARKER)) {
  console.error(`error: ${outFile} unexpectedly retained ${GATE_MARKER} in public build`);
  process.exit(1);
}

console.log(`Built ${outFile} (gate=${requiresGate ? "required" : "optional"}).`);
