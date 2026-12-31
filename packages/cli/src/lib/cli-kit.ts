/** Flag parsing, exit codes and filesystem helpers shared by every command. */

import { mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

/** A failure with a message meant for the terminal (no stack trace). */
export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = EXIT_FAILURE,
  ) {
    super(message);
    this.name = "CliError";
  }
}

export interface FlagSpec {
  type: "string" | "boolean";
  required?: boolean;
}

type FlagValues<S extends Record<string, FlagSpec>> = {
  [K in keyof S]: S[K]["type"] extends "boolean"
    ? boolean
    : S[K] extends { required: true }
      ? string
      : string | undefined;
};

/** Parses `--flag=value` / `--flag value` / `--switch`; unknown flags and stray arguments are usage errors. */
export function parseFlags<S extends Record<string, FlagSpec>>(argv: string[], spec: S): FlagValues<S> {
  const options = Object.fromEntries(Object.entries(spec).map(([name, flag]) => [name, { type: flag.type }]));
  let values: Record<string, string | boolean | undefined>;
  try {
    values = parseArgs({ args: argv, options, strict: true, allowPositionals: false }).values;
  } catch (error) {
    throw new CliError(error instanceof Error ? error.message : String(error), EXIT_USAGE);
  }
  const out: Record<string, string | boolean | undefined> = {};
  for (const [name, flag] of Object.entries(spec)) {
    const value = values[name];
    if (flag.type === "boolean") {
      out[name] = value === true;
    } else {
      if (flag.required && (typeof value !== "string" || value.length === 0)) {
        throw new CliError(`Missing required flag --${name}=<value>`, EXIT_USAGE);
      }
      out[name] = typeof value === "string" ? value : undefined;
    }
  }
  return out as FlagValues<S>;
}

export function parseYear(raw: string | undefined, flag: string): number {
  if (raw === undefined) return new Date().getUTCFullYear();
  const year = Number(raw);
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new CliError(`--${flag} must be a four-digit year, got "${raw}"`, EXIT_USAGE);
  }
  return year;
}

export function readTextFile(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new CliError(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function readJsonFile(path: string): unknown {
  const text = readTextFile(path);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CliError(`${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Resolves symlinks in OS kernel order for existing paths or their nearest existing ancestor. */
export function canonicalPath(filePath: string): string {
  try {
    return realpathSync.native(filePath);
  } catch {
    const parent = dirname(filePath);
    if (parent === filePath) return resolve(filePath);
    return resolve(canonicalPath(parent), basename(filePath));
  }
}

/** Canonical path for a write target, matching `writeFileAtomic`'s lexical `resolve(path)`. */
export function canonicalWritePath(filePath: string): string {
  return canonicalPath(resolve(filePath));
}

/** Writes via a sibling temp file + rename so a crash never leaves a half-written archive. */
export function writeFileAtomic(path: string, data: string | Uint8Array): void {
  const target = resolve(path);
  mkdirSync(dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  writeFileSync(temp, data);
  renameSync(temp, target);
}

export function writeJsonAtomic(path: string, value: unknown): void {
  writeFileAtomic(path, JSON.stringify(value, null, 2) + "\n");
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Recursively lists files under `root` as sorted POSIX-style paths relative to it. */
export function listFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (relative: string) => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) out.push(child);
    }
  };
  visit("");
  return out.sort();
}

/** Renders rows as an aligned plain-text table. */
export function formatTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, column) => Math.max(header.length, ...rows.map((row) => (row[column] ?? "").length)));
  const line = (cells: string[]) =>
    cells
      .map((cell, column) => (column === cells.length - 1 ? cell : cell.padEnd(widths[column] ?? 0)))
      .join("  ")
      .trimEnd();
  return [line(headers), line(widths.map((width) => "-".repeat(width))), ...rows.map(line)].join("\n");
}
