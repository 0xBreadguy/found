/**
 * found intake pull --endpoint=<url> [--token=<owner-token>] --out=<dir> [--ack]
 *
 * Downloads every quarantined submission (JSON + attachments) into
 * <dir>/intake/<submission-id>/ and records them in <dir>/intake-index.json.
 * With --ack, fully downloaded submissions are marked `pulled` on the server.
 * The token may also come from FOUND_OWNER_TOKEN (keeps it out of shell history).
 *
 * The server is treated as untrusted input: ids and keys are re-validated
 * before they become filesystem paths.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { IntakeSubmission } from "@found/core";
import { CliError, EXIT_USAGE, parseFlags, readJsonFile, writeFileAtomic, writeJsonAtomic } from "../lib/cli-kit";

const SUBMISSION_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ATTACHMENT_LEAF = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const ACK_BATCH = 20;
const MAX_PAGES = 1000;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface IntakeIndexEntry {
  id: string;
  kind: string;
  submittedAt: string;
  submitterName: string;
  summary: string;
  directory: string;
  attachments: { filename: string; path: string; mimeType: string; sizeBytes: number; sha256: string }[];
  pulledAt: string;
  acknowledged: boolean;
}

export interface IntakeIndex {
  kind: "found-intake-index";
  endpoint: string;
  updatedAt: string;
  submissions: IntakeIndexEntry[];
}

export interface IntakePullOptions {
  endpoint: string;
  token: string;
  outDir: string;
  ack: boolean;
  fetch?: FetchLike;
  log?: (line: string) => void;
}

export interface IntakePullResult {
  pulled: string[];
  acknowledged: string[];
  failed: { id: string; reason: string }[];
}

function normalizeEndpoint(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CliError(`--endpoint is not a valid URL: ${raw}`, EXIT_USAGE);
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new CliError("--endpoint must be https:// (plain http is only allowed for localhost) so the owner token is never sent in the clear.", EXIT_USAGE);
  }
  return url.origin + url.pathname.replace(/\/+$/, "").replace(/\/api\/intake\/pull$/, "");
}

function summarize(submission: IntakeSubmission): string {
  if (submission.kind === "document") return submission.title;
  if (submission.kind === "dispute") return `Dispute on ${submission.targetPersonId}${submission.targetField ? ` (${submission.targetField})` : ""}`;
  return `Suggest ${submission.relationKind} of ${submission.relationToPersonId}: ${submission.proposedName}`;
}

async function describeFailure(response: Response): Promise<string> {
  let detail = "";
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string") detail = ` — ${body.message}`;
  } catch {
    // Non-JSON error body: the status code is all we have.
  }
  return `HTTP ${response.status}${detail}`;
}

export async function pullIntake(options: IntakePullOptions): Promise<IntakePullResult> {
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const log = options.log ?? console.log;
  const endpoint = normalizeEndpoint(options.endpoint);
  const pullUrl = `${endpoint}/api/intake/pull`;
  const headers = { Authorization: `Bearer ${options.token}` };
  const outDir = resolve(options.outDir);
  const indexPath = join(outDir, "intake-index.json");

  const index: IntakeIndex = { kind: "found-intake-index", endpoint, updatedAt: "", submissions: [] };
  if (existsSync(indexPath)) {
    const previous = readJsonFile(indexPath) as Partial<IntakeIndex>;
    if (previous.kind !== "found-intake-index" || !Array.isArray(previous.submissions)) {
      throw new CliError(`${indexPath} exists but is not a Found intake index; refusing to overwrite it.`);
    }
    index.submissions = previous.submissions;
  }

  // 1. List every quarantined submission.
  const result: IntakePullResult = { pulled: [], acknowledged: [], failed: [] };
  const submissions: IntakeSubmission[] = [];
  let cursor: string | undefined;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) throw new CliError("The server kept returning more pages; giving up.");
    const response = await fetchImpl(cursor ? `${pullUrl}?cursor=${encodeURIComponent(cursor)}` : pullUrl, { headers });
    if (!response.ok) throw new CliError(`Listing the inbox failed: ${await describeFailure(response)}`);
    const body = (await response.json()) as { submissions?: unknown; unreadable?: unknown; truncated?: unknown; cursor?: unknown };
    if (!Array.isArray(body.submissions)) throw new CliError("The server response has no submissions list.");
    if (typeof body.unreadable === "number" && body.unreadable > 0)
      result.failed.push({ id: `page ${page + 1}`, reason: `${body.unreadable} unreadable submission(s)` });
    submissions.push(...(body.submissions as IntakeSubmission[]));
    if (body.truncated !== true || typeof body.cursor !== "string") break;
    cursor = body.cursor;
  }

  // 2. Download each one completely before it counts as pulled.
  for (const submission of submissions) {
    const id: unknown = submission?.id;
    if (typeof id !== "string" || !SUBMISSION_ID.test(id)) {
      result.failed.push({ id: String(id), reason: "invalid submission id from server" });
      continue;
    }
    try {
      const directory = join(outDir, "intake", id);
      const attachments: IntakeIndexEntry["attachments"] = [];
      for (const attachment of submission.attachments ?? []) {
        const prefix = `inbox/${id}/attachments/`;
        const leaf = typeof attachment.r2Key === "string" && attachment.r2Key.startsWith(prefix) ? attachment.r2Key.slice(prefix.length) : "";
        if (!ATTACHMENT_LEAF.test(leaf)) throw new Error(`unexpected attachment key ${JSON.stringify(attachment.r2Key)}`);
        const response = await fetchImpl(`${pullUrl}?key=${encodeURIComponent(attachment.r2Key)}`, { headers });
        if (!response.ok) throw new Error(`attachment ${leaf}: ${await describeFailure(response)}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length !== attachment.sizeBytes) {
          throw new Error(`attachment ${leaf}: expected ${attachment.sizeBytes} bytes, received ${bytes.length}`);
        }
        writeFileAtomic(join(directory, "attachments", leaf), bytes);
        attachments.push({
          filename: leaf,
          path: `intake/${id}/attachments/${leaf}`,
          mimeType: attachment.mimeType,
          sizeBytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
      }
      writeJsonAtomic(join(directory, "submission.json"), submission);
      const entry: IntakeIndexEntry = {
        id,
        kind: submission.kind,
        submittedAt: submission.submittedAt,
        submitterName: submission.submitterName,
        summary: summarize(submission),
        directory: `intake/${id}`,
        attachments,
        pulledAt: new Date().toISOString(),
        acknowledged: false,
      };
      index.submissions = [...index.submissions.filter((existing) => existing.id !== id), entry];
      result.pulled.push(id);
      log(`  pulled ${id}  ${submission.kind}  ${attachments.length} attachment(s)  ${entry.summary}`);
    } catch (error) {
      result.failed.push({ id, reason: error instanceof Error ? error.message : String(error) });
    }
  }

  // 3. Acknowledge only what is safely on disk.
  if (options.ack) {
    for (let start = 0; start < result.pulled.length; start += ACK_BATCH) {
      const ids = result.pulled.slice(start, start + ACK_BATCH);
      const response = await fetchImpl(pullUrl, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      if (!response.ok) {
        const reason = `acknowledge: ${await describeFailure(response)}`;
        for (const id of ids) result.failed.push({ id, reason });
        continue;
      }
      const body = (await response.json()) as { acknowledged?: unknown; missing?: unknown };
      const acknowledged = new Set(Array.isArray(body.acknowledged) ? body.acknowledged : []);
      const missing = new Set(Array.isArray(body.missing) ? body.missing : []);
      for (const id of ids) {
        if (missing.has(id) || !acknowledged.has(id))
          result.failed.push({ id, reason: "server did not acknowledge submission" });
        else result.acknowledged.push(id);
      }
      for (const id of missing)
        if (!ids.includes(id)) result.failed.push({ id: String(id), reason: "unexpected missing submission" });
    }
    const done = new Set(result.acknowledged);
    for (const entry of index.submissions) if (done.has(entry.id)) entry.acknowledged = true;
  }

  index.submissions.sort((a, b) => a.id.localeCompare(b.id));
  index.updatedAt = new Date().toISOString();
  writeJsonAtomic(indexPath, index);
  return result;
}

export async function runIntakePull(argv: string[]): Promise<number> {
  const flags = parseFlags(argv, {
    endpoint: { type: "string", required: true },
    token: { type: "string" },
    out: { type: "string", required: true },
    ack: { type: "boolean" },
  });
  const token = flags.token ?? process.env.FOUND_OWNER_TOKEN;
  if (!token) throw new CliError("Missing owner token: pass --token=<owner-token> or set FOUND_OWNER_TOKEN.", EXIT_USAGE);

  console.log(`Pulling quarantined submissions from ${flags.endpoint}`);
  const result = await pullIntake({ endpoint: flags.endpoint, token, outDir: flags.out, ack: flags.ack });
  for (const failure of result.failed) console.error(`  FAILED ${failure.id}: ${failure.reason}`);
  console.log(
    `${result.pulled.length} submission(s) pulled into ${join(flags.out, "intake")}` +
      (flags.ack ? `, ${result.acknowledged.length} acknowledged` : " (not acknowledged; re-run with --ack to clear them from the inbox)") +
      (result.failed.length > 0 ? `, ${result.failed.length} failed` : ""),
  );
  console.log(`Index: ${join(flags.out, "intake-index.json")} — unreviewed family submissions; treat as private.`);
  return result.failed.length > 0 ? 1 : 0;
}
