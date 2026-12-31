/**
 * Pages Functions: passcode gate, quarantined intake and owner pull, driven
 * through the real handlers against an in-memory R2 bucket.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { API_ROUTES, createWorkerHandler } from "../../../apps/web/functions/lib/worker-core";
import { onRequest as middleware } from "../../../apps/web/functions/_middleware";
import { onRequest as authLogout } from "../../../apps/web/functions/api/auth/logout";
import { onRequest as authStatus } from "../../../apps/web/functions/api/auth/status";
import { onRequest as authUnlock } from "../../../apps/web/functions/api/auth/unlock";
import { onRequest as intakeDispute } from "../../../apps/web/functions/api/intake/dispute";
import { onRequest as intakePull } from "../../../apps/web/functions/api/intake/pull";
import { onRequest as intakeStatus } from "../../../apps/web/functions/api/intake/status";
import { onRequest as intakeSuggest } from "../../../apps/web/functions/api/intake/suggest";
import { onRequest as intakeUpload } from "../../../apps/web/functions/api/intake/upload";
import {
  ATTEMPT_WINDOW_MS,
  MAX_FAILED_ATTEMPTS,
  SESSION_TTL_SECONDS,
  createSessionToken,
  limitAttempts,
  safeNextPath,
  verifySecret,
  verifySessionToken,
} from "../../../apps/web/functions/lib/auth";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_REQUEST_BYTES, parseInboxKey, resolveIntakeBucket, sanitizeFilename, sniffAllowedMime } from "../../../apps/web/functions/lib/r2";
import {
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_EVENT_SUBMITTED,
  WEBHOOK_SIGNATURE_HEADER,
  notifyIntakeWebhook,
  resolveWebhookUrl,
  signWebhookPayload,
} from "../../../apps/web/functions/lib/webhook";
import type { Env, KVNamespaceLike, PagesContext, PagesHandler } from "../../../apps/web/functions/types";
import { pullIntake, type IntakeIndex } from "../src/commands/intake-pull";
import { MockR2Bucket } from "./mock-r2";

const ORIGIN = "https://archive.example";
const PASSCODE = "harrow-lindholm-1568";
const OWNER_TOKEN = "owner-token-3f9c1b7e5a";
const STATIC_BODY = "STATIC ASSET";

function context(request: Request, env: Env): PagesContext & { passedThrough: () => boolean } {
  let passed = false;
  return {
    request,
    env,
    params: {},
    data: {},
    waitUntil: () => {},
    next: async () => {
      passed = true;
      return new Response(STATIC_BODY, { status: 200 });
    },
    passedThrough: () => passed,
  };
}

function call(handler: PagesHandler, request: Request, env: Env): Promise<Response> {
  return Promise.resolve(handler(context(request, env)));
}

function get(path: string, headers: Record<string, string> = {}): Request {
  return new Request(ORIGIN + path, { headers });
}

function postJson(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(ORIGIN + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

function postForm(path: string, form: FormData, headers: Record<string, string> = {}): Request {
  return new Request(ORIGIN + path, { method: "POST", headers: { Origin: ORIGIN, ...headers }, body: form });
}

/** The gate page's form post, as a browser sends it. */
function postGate(fields: Record<string, string>, headers: Record<string, string> = {}): Request {
  return new Request(ORIGIN + "/api/auth/unlock", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: ORIGIN, ...headers },
    body: new URLSearchParams(fields).toString(),
  });
}

/** In-memory Workers KV: flat sorted keys, opaque cursors and a small page size so scans span pages. */
function mockKv(pageSize: number): KVNamespaceLike & { values: Map<string, Uint8Array<ArrayBuffer>> } {
  const values = new Map<string, Uint8Array<ArrayBuffer>>();
  const metadata = new Map<string, Record<string, unknown>>();
  return {
    values,
    async put(key, value, options) {
      values.set(key, new Uint8Array(await new Response(value as string | ArrayBuffer | Uint8Array<ArrayBuffer>).arrayBuffer()));
      metadata.set(key, options?.metadata ?? {});
    },
    async getWithMetadata<M>(key: string) {
      return { value: values.get(key)?.slice().buffer ?? null, metadata: (metadata.get(key) as M | undefined) ?? null };
    },
    async list({ prefix = "", limit = 1000, cursor } = {}) {
      if (cursor !== undefined && !/^opaque-\d+$/.test(cursor)) throw new Error("KV rejects cursors it did not issue");
      const start = Number(cursor?.slice("opaque-".length) ?? 0);
      const end = start + Math.min(limit, pageSize);
      const names = [...values.keys()].filter((name) => name.startsWith(prefix)).sort();
      const keys = names.slice(start, end).map((name) => ({ name, metadata: metadata.get(name) }));
      return end < names.length ? { keys, list_complete: false, cursor: `opaque-${end}` } : { keys, list_complete: true };
    },
    async delete(key) {
      values.delete(key);
    },
  };
}

async function sessionCookieFor(env: Env): Promise<string> {
  return `found_session=${await createSessionToken(env)}`;
}

// --- Sample files (headers only; the validator reads magic bytes) ---

function bytes(head: number[], totalLength = 256): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.max(totalLength, head.length));
  out.set(head);
  return out;
}
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...ascii("JFIF")]);
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = bytes([...ascii("RIFF"), 0x24, 0, 0, 0, ...ascii("WEBPVP8 ")]);
const HEIC = bytes([0, 0, 0, 0x18, ...ascii("ftypheic"), 0, 0, 0, 0, ...ascii("mif1heic")]);
const HEIF_MIF1 = bytes([0, 0, 0, 0x18, ...ascii("ftypmif1"), 0, 0, 0, 0, ...ascii("mif1heic")]);
const AVIF = bytes([0, 0, 0, 0x1c, ...ascii("ftypavif"), 0, 0, 0, 0, ...ascii("avifmif1miaf")]);
const PDF = bytes(ascii("%PDF-1.7\n%âãÏÓ\n"));
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

function uploadForm(file: { name: string; type: string; data: Uint8Array<ArrayBuffer> } | null, fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  if (file) form.append("file", new File([file.data], file.name, { type: file.type }));
  const merged = { submitterName: "Aunt Maren", ...fields };
  for (const [name, value] of Object.entries(merged)) form.append(name, value);
  return form;
}

// ---------------------------------------------------------------------------

describe("passcode middleware", () => {
  test("passes every request straight through when FAMILY_PASSCODE is unset", async () => {
    for (const path of ["/", "/p/p_a4", "/_app/immutable/entry/start.js", "/api/intake/upload"]) {
      const ctx = context(get(path), {});
      const response = await middleware(ctx);
      expect(ctx.passedThrough()).toBe(true);
      expect(await response.text()).toBe(STATIC_BODY);
    }
  });

  test("blocks unauthenticated pages with the gate and API calls with 401 JSON", async () => {
    const env: Env = { FAMILY_PASSCODE: PASSCODE };

    const page = context(get("/p/p_a4?view=map"), env);
    const pageResponse = await middleware(page);
    expect(page.passedThrough()).toBe(false);
    expect(pageResponse.status).toBe(401);
    expect(pageResponse.headers.get("Content-Type")).toContain("text/html");
    expect(pageResponse.headers.get("Cache-Control")).toBe("no-store");
    const html = await pageResponse.text();
    expect(html).toContain('action="/api/auth/unlock"');
    expect(html).toContain('name="next" value="/p/p_a4?view=map"');
    expect(html).not.toContain("<script");
    expect(html).not.toContain(PASSCODE);

    for (const path of ["/api/intake/upload", "/api/intake/dispute", "/api/intake/suggest", "/api/anything"]) {
      const api = context(get(path), env);
      const response = await middleware(api);
      expect(api.passedThrough()).toBe(false);
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ ok: false, error: "unauthorized" });
    }

    // The bundle, overlays and app code are gated too, not just HTML.
    for (const path of [
      "/_app/immutable/entry/start.js",
      "/local-preview/published-bundle.json",
      "/demo/published-bundle.json",
      "/family/published-bundle.json",
      "/family/overlay-de.json",
      "/local-preview/overlay-de.json",
    ]) {
      const asset = context(get(path), env);
      expect((await middleware(asset)).status).toBe(401);
      expect(asset.passedThrough()).toBe(false);
    }
  });

  test("leaves auth endpoints, intake status, owner pull and icons/fonts reachable", async () => {
    const env: Env = { FAMILY_PASSCODE: PASSCODE };
    for (const path of ["/api/auth/status", "/api/auth/unlock", "/api/auth/logout", "/api/intake/status", "/api/intake/pull", "/favicon.svg", "/_app/immutable/assets/serif.woff2"]) {
      const ctx = context(get(path), env);
      await middleware(ctx);
      expect(ctx.passedThrough()).toBe(true);
    }
    // Look-alikes are not open.
    for (const path of [
      "/api/intake/pull/extra",
      "/api/intake/status.json",
      "/favicon.svg/secret",
      "/api/authx/status",
      "/api/auth/other",
      "/api/auth/%2e%2e/intake/upload",
      "/api/auth/..%2fintake/upload",
      "/demo/published-bundle.json%2f..%2Fserif.woff2",
      "/demo/%2E%2e%5cserif.woff2",
    ]) {
      const ctx = context(get(path), env);
      await middleware(ctx);
      expect(ctx.passedThrough()).toBe(false);
    }
  });

  test("unlocks with a valid session cookie and rejects forged, expired or foreign ones", async () => {
    const env: Env = { FAMILY_PASSCODE: PASSCODE, SESSION_SECRET: "s3cret" };
    const token = await createSessionToken(env);

    const ok = context(get("/", { Cookie: `theme=dark; found_session=${token}` }), env);
    await middleware(ok);
    expect(ok.passedThrough()).toBe(true);

    const [version, expires, nonce, signature] = token.split(".") as [string, string, string, string];
    const extended = `${version}.${Number(expires) + 86_400}.${nonce}.${signature}`;
    const expired = await createSessionToken(env, Date.now() - (SESSION_TTL_SECONDS + 60) * 1000);
    const otherPasscode = await createSessionToken({ ...env, FAMILY_PASSCODE: "different" });
    const otherSecret = await createSessionToken({ ...env, SESSION_SECRET: "rotated" });
    for (const forged of [extended, expired, otherPasscode, otherSecret, "v1.9999999999.x.AAAA", "", "garbage"]) {
      const ctx = context(get("/", { Cookie: `found_session=${forged}` }), env);
      const response = await middleware(ctx);
      expect(ctx.passedThrough()).toBe(false);
      expect(response.status).toBe(401);
    }
    expect(await verifySessionToken(env, token)).toBe(true);
    expect(await verifySessionToken(env, expired)).toBe(false);
  });

  test("unlocks via ?invite=, sets the cookie and strips the token from the URL", async () => {
    const env: Env = { FAMILY_PASSCODE: PASSCODE };
    const ctx = context(get(`/p/p_a4?invite=${PASSCODE}&view=tree`), env);
    const response = await middleware(ctx);
    expect(ctx.passedThrough()).toBe(false);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/p/p_a4?view=tree");
    const setCookie = response.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toMatch(/^found_session=v1\./);
    for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(setCookie).toContain(attribute);

    // The cookie it issued works on the redirected request.
    const cookie = setCookie.split(";")[0]!;
    const followed = context(get("/p/p_a4?view=tree", { Cookie: cookie }), env);
    await middleware(followed);
    expect(followed.passedThrough()).toBe(true);
  });

  test("rejects a wrong invite token without setting a cookie", async () => {
    const env: Env = { FAMILY_PASSCODE: PASSCODE };
    for (const invite of ["wrong", "", PASSCODE.toUpperCase(), PASSCODE + "x"]) {
      const ctx = context(get(`/?invite=${encodeURIComponent(invite)}`), env);
      const response = await middleware(ctx);
      expect(ctx.passedThrough()).toBe(false);
      expect(response.status).toBe(401);
      expect(response.headers.get("Set-Cookie")).toBeNull();
      expect(await response.text()).not.toContain(PASSCODE);
    }
  });

  test("never redirects off-site from a //host path", async () => {
    const env: Env = { FAMILY_PASSCODE: PASSCODE };
    const cookie = await sessionCookieFor(env);
    for (const path of ["//evil.example/", "/\\evil.example/", "/.//evil.example/"]) {
      const visitors: Record<string, string>[] = [{}, { Cookie: cookie }];
      for (const headers of visitors) {
        const response = await middleware(context(get(`${path}?invite=${PASSCODE}`, headers), env));
        expect(response.status).toBe(302);
        expect(response.headers.get("Location")).toBe("/");
      }
      expect(await (await middleware(context(get(path), env))).text()).toContain('name="next" value="/"');
      const badInvite = context(get(`${path}?invite=wrong`, { "CF-Connecting-IP": "192.0.2.1" }), env);
      expect(await (await middleware(badInvite)).text()).toContain('name="next" value="/"');
    }
  });

  test("marks gated responses uncacheable and leaves public sites and fonts alone", async () => {
    const env: Env = { FAMILY_PASSCODE: PASSCODE };
    const asset = async (path: string, siteEnv: Env, headers: Record<string, string> = {}) => {
      const ctx = context(get(path, headers), siteEnv);
      ctx.next = async () =>
        new Response(STATIC_BODY, { headers: { "Cache-Control": "public, max-age=31536000, immutable", Vary: "Accept-Encoding", ETag: '"a"' } });
      return middleware(ctx);
    };
    const gated = await asset("/local-preview/published-bundle.json", env, { Cookie: await sessionCookieFor(env) });
    expect(gated.status).toBe(200);
    expect(gated.headers.get("Cache-Control")).toBe("private, no-store");
    expect(gated.headers.get("Vary")).toBe("Accept-Encoding, Cookie");
    expect(gated.headers.get("ETag")).toBe('"a"');
    expect(await gated.text()).toBe(STATIC_BODY);

    expect((await asset("/demo/published-bundle.json", {})).headers.get("Cache-Control")).toContain("public");
    expect((await asset("/_app/immutable/assets/serif.woff2", env)).headers.get("Cache-Control")).toContain("public");
  });

  test("FAMILY_INVITE_TOKEN replaces the passcode in invite links, and only there", async () => {
    const env: Env = { FAMILY_PASSCODE: PASSCODE, FAMILY_INVITE_TOKEN: "invite-7d1f" };
    const visit = (invite: string) => middleware(context(get(`/?invite=${invite}`, { "CF-Connecting-IP": "192.0.2.2" }), env));
    const invited = await visit("invite-7d1f");
    expect(invited.status).toBe(302);
    const followed = context(get("/", { Cookie: invited.headers.get("Set-Cookie")!.split(";")[0]! }), env);
    await middleware(followed);
    expect(followed.passedThrough()).toBe(true);

    expect((await visit(PASSCODE)).status).toBe(401);
    expect((await call(authUnlock, postJson("/api/auth/unlock", { passcode: PASSCODE }), env)).status).toBe(200);
    const tokenAsPasscode = postJson("/api/auth/unlock", { passcode: "invite-7d1f" }, { "CF-Connecting-IP": "192.0.2.2" });
    expect((await call(authUnlock, tokenAsPasscode, env)).status).toBe(401);
  });

  test("fails closed without a passcode when anything declares the site private, typos included", async () => {
    const privateEnvs: Env[] = [
      ...["family-passcode", "family_passcode", "familypasscode", "public", "public_strict", " "].map((ARCHIVE_MODE) => ({ ARCHIVE_MODE })),
      { FAMILY_INVITE_TOKEN: "invite-7d1f" },
    ];
    for (const env of privateEnvs) {
      for (const path of ["/", "/api/intake/status"]) {
        const ctx = context(get(path), env);
        expect((await middleware(ctx)).status).toBe(503);
        expect(ctx.passedThrough()).toBe(false);
      }
      expect((await call(authUnlock, postJson("/api/auth/unlock", { passcode: "x" }), env)).status).toBe(503);
    }
    for (const ARCHIVE_MODE of ["public-strict", "", undefined]) {
      const ctx = context(get("/"), { ARCHIVE_MODE });
      await middleware(ctx);
      expect(ctx.passedThrough()).toBe(true);
    }
  });
});

describe("auth endpoints", () => {
  const env: Env = { FAMILY_PASSCODE: PASSCODE };

  test("status reports whether a gate exists and whether the caller is through it", async () => {
    expect(await (await call(authStatus, get("/api/auth/status"), {})).json()).toEqual({ authRequired: false, authenticated: true });
    expect(await (await call(authStatus, get("/api/auth/status"), env)).json()).toEqual({ authRequired: true, authenticated: false });
    const cookie = await sessionCookieFor(env);
    expect(await (await call(authStatus, get("/api/auth/status", { Cookie: cookie }), env)).json()).toEqual({ authRequired: true, authenticated: true });
  });

  test("unlock (JSON) issues a session only for the right passcode", async () => {
    const wrong = await call(authUnlock, postJson("/api/auth/unlock", { passcode: "nope" }), env);
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("Set-Cookie")).toBeNull();

    const right = await call(authUnlock, postJson("/api/auth/unlock", { passcode: `  ${PASSCODE} ` }), env);
    expect(right.status).toBe(200);
    expect(await right.json()).toMatchObject({ ok: true, authenticated: true });
    const cookie = (right.headers.get("Set-Cookie") ?? "").split(";")[0]!;
    const ctx = context(get("/", { Cookie: cookie }), env);
    await middleware(ctx);
    expect(ctx.passedThrough()).toBe(true);
  });

  test("unlock (gate form) redirects to a same-origin path only", async () => {
    const ok = await call(authUnlock, postGate({ passcode: PASSCODE, next: "/p/p_a4?view=map" }), env);
    expect(ok.status).toBe(303);
    expect(ok.headers.get("Location")).toBe("/p/p_a4?view=map");
    expect(ok.headers.get("Set-Cookie")).toContain("found_session=v1.");

    for (const next of ["//evil.example", "https://evil.example/", "/\\evil.example", "javascript:alert(1)"]) {
      const response = await call(authUnlock, postGate({ passcode: PASSCODE, next }), env);
      expect(response.headers.get("Location")).toBe("/");
    }

    const bad = await call(authUnlock, postGate({ passcode: "nope", next: "/p/p_a4" }), env);
    expect(bad.status).toBe(401);
    expect(bad.headers.get("Set-Cookie")).toBeNull();
    expect(await bad.text()).toContain('role="alert"');
  });

  test("the gate page lets browsers send a real Origin, which unlock requires", async () => {
    // Under no-referrer, browsers post the form with `Origin: null`.
    const gate = await middleware(context(get("/"), env));
    expect(gate.headers.get("Referrer-Policy")).toBe("same-origin");
    expect(await gate.text()).toContain('<meta name="referrer" content="same-origin">');

    expect((await call(authUnlock, postGate({ passcode: PASSCODE, next: "/" }), env)).status).toBe(303);
    expect((await call(authUnlock, postGate({ passcode: PASSCODE, next: "/" }, { Origin: "null" }), env)).status).toBe(403);
  });

  test("ten failed attempts from one address lock unlock and invite links with 429", async () => {
    const from = (ip: string) => ({ "CF-Connecting-IP": ip });
    const ip = from("198.51.100.7");
    // Successes are not counted, and failures are shared between both entry points.
    for (let i = 0; i < 12; i++) {
      expect((await call(authUnlock, postJson("/api/auth/unlock", { passcode: PASSCODE }, ip), env)).status).toBe(200);
    }
    // In parallel: guesses in flight together must not slip past the limit.
    const statuses = await Promise.all(
      Array.from({ length: 14 }, async (_, i) =>
        i % 2 === 0
          ? (await call(authUnlock, postJson("/api/auth/unlock", { passcode: `guess-${i}` }, ip), env)).status
          : (await middleware(context(get(`/?invite=guess-${i}`, ip), env))).status,
      ),
    );
    expect(statuses.filter((status) => status === 401)).toHaveLength(MAX_FAILED_ATTEMPTS);
    expect(statuses.filter((status) => status === 429)).toHaveLength(4);

    // Locked out even with the right secret; a different address is not.
    const blocked = await Promise.all([
      call(authUnlock, postJson("/api/auth/unlock", { passcode: PASSCODE }, ip), env),
      call(authUnlock, postGate({ passcode: PASSCODE, next: "/" }, ip), env),
      middleware(context(get(`/?invite=${PASSCODE}`, ip), env)),
    ]);
    for (const response of blocked) {
      expect(response.status).toBe(429);
      expect(response.headers.get("Set-Cookie")).toBeNull();
      const retryAfter = Number(response.headers.get("Retry-After"));
      expect(retryAfter).toBeGreaterThan(0);
      expect(retryAfter).toBeLessThanOrEqual(ATTEMPT_WINDOW_MS / 1000);
    }
    expect((await call(authUnlock, postJson("/api/auth/unlock", { passcode: PASSCODE }, from("198.51.100.8")), env)).status).toBe(200);

    // A relative who is already signed in keeps access from that address.
    const signedIn = context(get("/", { ...ip, Cookie: await sessionCookieFor(env) }), env);
    await middleware(signedIn);
    expect(signedIn.passedThrough()).toBe(true);
  });

  test("the attempt window slides, and an IPv6 /64 counts as one client", async () => {
    const start = Date.now();
    const attempt = (ip: string, atMs: number, ok = false) =>
      limitAttempts(get("/", { "CF-Connecting-IP": ip }), async () => ok, start + atMs);
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
      expect(await attempt(`2001:db8::${i + 1}`, i * 1000)).toEqual({ ok: false, retryAfterSeconds: null });
    }
    expect(await attempt("2001:db8:0:0:ffff::1", 60_000, true)).toEqual({ ok: false, retryAfterSeconds: 240 });
    expect(await attempt("2001:db8:0:1::1", 60_000, true)).toEqual({ ok: true });
    // Only the oldest failure has expired, so exactly one more guess is allowed.
    expect(await attempt("2001:db8::1", ATTEMPT_WINDOW_MS)).toEqual({ ok: false, retryAfterSeconds: null });
    expect(await attempt("2001:db8::1", ATTEMPT_WINDOW_MS)).toEqual({ ok: false, retryAfterSeconds: 1 });
  });

  test("unlock and logout reject cross-origin posts and non-POST methods", async () => {
    const crossOrigin = await call(authUnlock, postJson("/api/auth/unlock", { passcode: PASSCODE }, { Origin: "https://evil.example" }), env);
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.headers.get("Set-Cookie")).toBeNull();
    expect((await call(authUnlock, get("/api/auth/unlock"), env)).status).toBe(405);
    expect((await call(authLogout, get("/api/auth/logout"), env)).status).toBe(405);
  });

  test("logout clears the cookie", async () => {
    const response = await call(authLogout, postJson("/api/auth/logout", {}), env);
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toMatch(/^found_session=; .*Max-Age=0/);
  });

  test("helpers: constant-time compare and redirect sanitizer", async () => {
    expect(await verifySecret("same", "same")).toBe(true);
    expect(await verifySecret("same", "samf")).toBe(false);
    expect(await verifySecret("", "x")).toBe(false);
    expect(safeNextPath("/tree")).toBe("/tree");
    expect(safeNextPath(undefined)).toBe("/");
    expect(safeNextPath("tree")).toBe("/");
  });
});

describe("intake status", () => {
  test("reports intake, gate and session state", async () => {
    expect(await (await call(intakeStatus, get("/api/intake/status"), {})).json()).toMatchObject({ intakeEnabled: false, authRequired: false, authenticated: true });
    const env: Env = { INTAKE_BUCKET: new MockR2Bucket(), FAMILY_PASSCODE: PASSCODE };
    expect(await (await call(intakeStatus, get("/api/intake/status"), env)).json()).toMatchObject({ intakeEnabled: true, authRequired: true, authenticated: false });
    const cookie = await sessionCookieFor(env);
    expect(await (await call(intakeStatus, get("/api/intake/status", { Cookie: cookie }), env)).json()).toMatchObject({
      intakeEnabled: true,
      authRequired: true,
      authenticated: true,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      maxRequestBytes: MAX_UPLOAD_REQUEST_BYTES,
    });
  });
});

describe("document upload", () => {
  test("stores a valid photo and its metadata in the quarantined inbox only", async () => {
    const bucket = new MockR2Bucket();
    const form = uploadForm(
      { name: "Grandma's letter (1954).JPG", type: "image/jpeg", data: JPEG },
      {
        title: "Letter from Utrecht",
        notes: "Found in the attic.\nMentions the crossing.",
        associatedPersonIds: '["p_a14","p_a15"]',
        associatedMysteryId: "m_p_a28",
        eventKind: "migration",
        approximateDate: "abt 1954",
        location: "Utrecht, Netherlands",
        submitterRelation: "Granddaughter",
        status: "merged",
        id: "attacker-chosen",
      },
    );
    const response = await call(intakeUpload, postForm("/api/intake/upload", form), { INTAKE_BUCKET: bucket });
    expect(response.status).toBe(201);
    const receipt = (await response.json()) as { ok: boolean; id: string; status: string; submittedAt: string };
    expect(receipt).toMatchObject({ ok: true, status: "quarantined" });
    expect(Date.parse(receipt.submittedAt)).not.toBeNaN();

    const keys = bucket.keys();
    expect(keys).toHaveLength(2);
    for (const key of keys) expect(key.startsWith(`inbox/${receipt.id}/`)).toBe(true);
    expect(keys).toContain(`inbox/${receipt.id}/submission.json`);

    const stored = bucket.json(`inbox/${receipt.id}/submission.json`);
    expect(stored).toMatchObject({
      id: receipt.id,
      kind: "document",
      status: "quarantined",
      submitterName: "Aunt Maren",
      submitterRelation: "Granddaughter",
      title: "Letter from Utrecht",
      notes: "Found in the attic.\nMentions the crossing.",
      associatedPersonIds: ["p_a14", "p_a15"],
      associatedMysteryId: "m_p_a28",
      eventKind: "migration",
      approximateDate: "abt 1954",
      location: "Utrecht, Netherlands",
    });
    const attachments = stored.attachments as { id: string; filename: string; mimeType: string; sizeBytes: number; r2Key: string }[];
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toMatchObject({ mimeType: "image/jpeg", sizeBytes: JPEG.byteLength, filename: "Grandma-s-letter-1954.jpg" });
    expect(attachments[0]!.r2Key).toBe(`inbox/${receipt.id}/attachments/${attachments[0]!.id}-Grandma-s-letter-1954.jpg`);
    expect(bucket.objects.get(attachments[0]!.r2Key)!.bytes).toEqual(JPEG);
    expect(bucket.objects.get(attachments[0]!.r2Key)!.options.httpMetadata?.contentType).toBe("image/jpeg");
  });

  test("accepts every allowed type by magic bytes, including HEIC from iPhones", async () => {
    const cases: [string, string, Uint8Array<ArrayBuffer>, string][] = [
      ["scan.png", "image/png", PNG, "image/png"],
      ["scan.webp", "image/webp", WEBP, "image/webp"],
      ["IMG_0042.HEIC", "image/heic", HEIC, "image/heic"],
      ["IMG_0043.heic", "", HEIF_MIF1, "image/heic"],
      ["deed.pdf", "application/pdf", PDF, "application/pdf"],
      ["photo.jpeg", "application/octet-stream", JPEG, "image/jpeg"],
    ];
    for (const [name, type, data, expected] of cases) {
      const bucket = new MockR2Bucket();
      const response = await call(intakeUpload, postForm("/api/intake/upload", uploadForm({ name, type, data })), { INTAKE_BUCKET: bucket });
      expect(response.status).toBe(201);
      const { id } = (await response.json()) as { id: string };
      const stored = bucket.json<{ attachments: { mimeType: string }[] }>(`inbox/${id}/submission.json`);
      expect(stored.attachments[0]!.mimeType).toBe(expected);
    }
  });

  test("rejects files whose bytes are not an allowed type, whatever they claim to be", async () => {
    const cases: [string, string, Uint8Array<ArrayBuffer>, number, string][] = [
      ["notes.jpg", "image/jpeg", new TextEncoder().encode("just some text pretending"), 415, "unsupported_file_type"],
      ["logo.svg", "image/svg+xml", SVG, 415, "unsupported_file_type"],
      ["page.html", "text/html", new TextEncoder().encode("<!doctype html><script>1</script>"), 415, "unsupported_file_type"],
      ["setup.exe", "application/octet-stream", bytes([0x4d, 0x5a, 0x90, 0x00]), 415, "unsupported_file_type"],
      ["photo.avif", "image/avif", AVIF, 415, "unsupported_file_type"],
      ["photo.png", "image/png", JPEG, 415, "file_type_mismatch"],
      ["empty.jpg", "image/jpeg", new Uint8Array(0), 400, "empty_file"],
    ];
    for (const [name, type, data, status, error] of cases) {
      const bucket = new MockR2Bucket();
      const response = await call(intakeUpload, postForm("/api/intake/upload", uploadForm({ name, type, data })), { INTAKE_BUCKET: bucket });
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ ok: false, error });
      expect(bucket.keys()).toEqual([]);
    }
  });

  test("rejects a file over 15 MiB and writes nothing", async () => {
    const bucket = new MockR2Bucket();
    const oversized = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], MAX_UPLOAD_BYTES + 1);
    const response = await call(intakeUpload, postForm("/api/intake/upload", uploadForm({ name: "huge.png", type: "image/png", data: oversized })), { INTAKE_BUCKET: bucket });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ ok: false, error: "file_too_large" });
    expect(bucket.keys()).toEqual([]);

    // A declared Content-Length beyond the request cap is refused before the body is read.
    const declared = new Request(ORIGIN + "/api/intake/upload", {
      method: "POST",
      headers: { "Content-Type": "multipart/form-data; boundary=x", "Content-Length": String(64 * 1024 * 1024), Origin: ORIGIN },
      body: "--x--\r\n",
    });
    expect((await call(intakeUpload, declared, { INTAKE_BUCKET: bucket })).status).toBe(413);
    expect(bucket.keys()).toEqual([]);
  });

  test("accepts exactly 15 MiB", async () => {
    const bucket = new MockR2Bucket();
    const atLimit = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], MAX_UPLOAD_BYTES);
    const response = await call(intakeUpload, postForm("/api/intake/upload", uploadForm({ name: "max.png", type: "image/png", data: atLimit })), { INTAKE_BUCKET: bucket });
    expect(response.status).toBe(201);
  });

  test("accepts a note-only memory, and rejects an empty submission", async () => {
    const bucket = new MockR2Bucket();
    const noteOnly = await call(intakeUpload, postForm("/api/intake/upload", uploadForm(null, { notes: "Opa always said the family came from Beulake." })), { INTAKE_BUCKET: bucket });
    expect(noteOnly.status).toBe(201);
    const { id } = (await noteOnly.json()) as { id: string };
    expect(bucket.keys()).toEqual([`inbox/${id}/submission.json`]);
    expect(bucket.json(`inbox/${id}/submission.json`)).toMatchObject({ kind: "document", status: "quarantined", attachments: [], title: "Opa always said the family came from Beulake." });

    const empty = await call(intakeUpload, postForm("/api/intake/upload", uploadForm(null)), { INTAKE_BUCKET: bucket });
    expect(empty.status).toBe(400);
    expect(await empty.json()).toMatchObject({ error: "empty_submission" });

    const anonymous = new FormData();
    anonymous.append("notes", "no name given");
    const missingName = await call(intakeUpload, postForm("/api/intake/upload", anonymous), { INTAKE_BUCKET: bucket });
    expect(missingName.status).toBe(400);
    expect(await missingName.json()).toMatchObject({ error: "invalid_submission", fields: [{ field: "submitterName", error: "required" }] });
    expect(bucket.keys()).toHaveLength(1);
  });

  test("validates metadata fields and accepts a JSON metadata part", async () => {
    const bucket = new MockR2Bucket();
    const bad = await call(intakeUpload, postForm("/api/intake/upload", uploadForm(null, { notes: "x", eventKind: "coronation", associatedPersonIds: "../../etc" })), { INTAKE_BUCKET: bucket });
    expect(bad.status).toBe(400);
    const body = (await bad.json()) as { fields: { field: string }[] };
    expect(body.fields.map((field) => field.field).sort()).toEqual(["associatedPersonIds", "eventKind"]);
    expect(bucket.keys()).toEqual([]);

    const form = new FormData();
    form.append("file", new File([PDF], "will.pdf", { type: "application/pdf" }));
    form.append("metadata", JSON.stringify({ submitterName: "Cousin Piet", title: "Will of 1802", associatedPersonIds: ["p_a52"], eventKind: "will" }));
    const ok = await call(intakeUpload, postForm("/api/intake/upload", form), { INTAKE_BUCKET: bucket });
    expect(ok.status).toBe(201);
    const { id } = (await ok.json()) as { id: string };
    expect(bucket.json(`inbox/${id}/submission.json`)).toMatchObject({ submitterName: "Cousin Piet", title: "Will of 1802", associatedPersonIds: ["p_a52"], eventKind: "will" });
  });

  test("never lets a filename steer the storage key", async () => {
    const bucket = new MockR2Bucket();
    for (const name of ["../../../canonical/tree.json", "..\\..\\evil.jpg", ".htaccess", "a/b/c.jpg", "‮gpj.exe", "x".repeat(300) + ".jpg"]) {
      const response = await call(intakeUpload, postForm("/api/intake/upload", uploadForm({ name, type: "image/jpeg", data: JPEG })), { INTAKE_BUCKET: bucket });
      expect(response.status).toBe(201);
    }
    for (const key of bucket.keys()) {
      expect(parseInboxKey(key)).not.toBeNull();
      expect(key).not.toContain("..");
      expect(key).toMatch(/^inbox\/[^/]+\/(submission\.json|attachments\/[A-Za-z0-9._-]+\.jpg)$/);
    }
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("   ")).toBe("file");
    expect(sniffAllowedMime(new Uint8Array(0))).toBeNull();
  });

  test("requires a family session when a passcode is configured", async () => {
    const bucket = new MockR2Bucket();
    const env: Env = { INTAKE_BUCKET: bucket, FAMILY_PASSCODE: PASSCODE };
    const form = () => uploadForm({ name: "a.jpg", type: "image/jpeg", data: JPEG });

    expect((await call(intakeUpload, postForm("/api/intake/upload", form()), env)).status).toBe(401);
    expect((await call(intakeUpload, postForm("/api/intake/upload", form(), { Cookie: "found_session=v1.1.x.y" }), env)).status).toBe(401);
    expect(bucket.keys()).toEqual([]);

    const cookie = await sessionCookieFor(env);
    expect((await call(intakeUpload, postForm("/api/intake/upload", form(), { Cookie: cookie }), env)).status).toBe(201);
    expect(bucket.keys()).toHaveLength(2);
  });

  test("refuses when intake is disabled, cross-origin, wrong method or wrong content type", async () => {
    const bucket = new MockR2Bucket();
    const form = () => uploadForm({ name: "a.jpg", type: "image/jpeg", data: JPEG });
    expect((await call(intakeUpload, postForm("/api/intake/upload", form()), {})).status).toBe(503);
    expect((await call(intakeUpload, postForm("/api/intake/upload", form(), { Origin: "https://evil.example" }), { INTAKE_BUCKET: bucket })).status).toBe(403);
    expect((await call(intakeUpload, get("/api/intake/upload"), { INTAKE_BUCKET: bucket })).status).toBe(405);
    expect((await call(intakeUpload, postJson("/api/intake/upload", { notes: "x" }), { INTAKE_BUCKET: bucket })).status).toBe(415);
    expect(bucket.keys()).toEqual([]);
  });

  test("reports a storage failure instead of claiming success", async () => {
    const bucket = new MockR2Bucket();
    bucket.failPuts = true;
    const response = await call(intakeUpload, postForm("/api/intake/upload", uploadForm({ name: "a.jpg", type: "image/jpeg", data: JPEG })), { INTAKE_BUCKET: bucket });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ ok: false, error: "storage_unavailable" });
  });
});

describe("fact disputes", () => {
  const valid = {
    targetPersonId: "p_a16",
    targetField: "birth",
    currentValue: "June 1874",
    proposedValue: "12 June 1873",
    reason: "The baptism register in Campagna gives 1873.",
    evidenceCitation: "Parish register, vol. 12, f. 44",
    submitterName: "Uncle Rory",
    submitterRelation: "Great-grandson",
  };

  test("quarantines a valid dispute and stores only approved fields", async () => {
    const bucket = new MockR2Bucket();
    const response = await call(intakeDispute, postJson("/api/intake/dispute", { ...valid, status: "merged", id: "x", kind: "document", attachments: [{ r2Key: "canonical/tree.json" }] }), { INTAKE_BUCKET: bucket });
    expect(response.status).toBe(201);
    const receipt = (await response.json()) as { id: string; status: string };
    expect(receipt.status).toBe("quarantined");
    expect(bucket.keys()).toEqual([`inbox/${receipt.id}/submission.json`]);
    const stored = bucket.json(`inbox/${receipt.id}/submission.json`);
    expect(stored).toEqual({ id: receipt.id, kind: "dispute", status: "quarantined", submittedAt: stored.submittedAt, attachments: [], ...valid });
  });

  test("rejects missing or malformed fields", async () => {
    const bucket = new MockR2Bucket();
    const cases: [Record<string, unknown>, string[]][] = [
      [{ ...valid, targetPersonId: undefined }, ["targetPersonId"]],
      [{ ...valid, reason: "   " }, ["reason"]],
      [{ ...valid, submitterName: "" }, ["submitterName"]],
      [{ ...valid, targetPersonId: "../people/p_a1" }, ["targetPersonId"]],
      [{ ...valid, reason: 42 }, ["reason"]],
      [{ ...valid, proposedValue: "x".repeat(2001) }, ["proposedValue"]],
      [{}, ["reason", "submitterName", "targetPersonId"]],
    ];
    for (const [payload, fields] of cases) {
      const response = await call(intakeDispute, postJson("/api/intake/dispute", payload), { INTAKE_BUCKET: bucket });
      expect(response.status).toBe(400);
      const body = (await response.json()) as { error: string; fields: { field: string }[] };
      expect(body.error).toBe("invalid_submission");
      expect(body.fields.map((field) => field.field).sort()).toEqual(fields);
    }
    expect(bucket.keys()).toEqual([]);
  });

  test("rejects non-JSON, oversized, unauthenticated and cross-origin requests", async () => {
    const bucket = new MockR2Bucket();
    const env: Env = { INTAKE_BUCKET: bucket };
    const text = new Request(ORIGIN + "/api/intake/dispute", { method: "POST", headers: { "Content-Type": "text/plain", Origin: ORIGIN }, body: JSON.stringify(valid) });
    expect((await call(intakeDispute, text, env)).status).toBe(415);
    const broken = new Request(ORIGIN + "/api/intake/dispute", { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: "{not json" });
    expect((await call(intakeDispute, broken, env)).status).toBe(400);
    expect((await call(intakeDispute, postJson("/api/intake/dispute", [valid]), env)).status).toBe(400);
    expect((await call(intakeDispute, postJson("/api/intake/dispute", { ...valid, reason: "x".repeat(70_000) }), env)).status).toBe(413);
    expect((await call(intakeDispute, postJson("/api/intake/dispute", valid, { Origin: "https://evil.example" }), env)).status).toBe(403);
    expect((await call(intakeDispute, postJson("/api/intake/dispute", valid), { ...env, FAMILY_PASSCODE: PASSCODE })).status).toBe(401);
    expect((await call(intakeDispute, postJson("/api/intake/dispute", valid), {})).status).toBe(503);
    expect(bucket.keys()).toEqual([]);
  });
});

describe("node suggestions", () => {
  const valid = {
    proposedName: "Josephine Di Novi",
    relationToPersonId: "p_a16",
    relationKind: "spouse",
    birthDate: "June 1872",
    birthPlace: "Campagna, Salerno, Italy",
    notes: "Listed as wife in the 1915 state census.",
    evidenceCitation: "1915 NJ State Census, Winslow Twp",
    submitterName: "Cousin Masey",
  };

  test("quarantines a valid suggestion", async () => {
    const bucket = new MockR2Bucket();
    const response = await call(intakeSuggest, postJson("/api/intake/suggest", { ...valid, status: "merged" }), { INTAKE_BUCKET: bucket });
    expect(response.status).toBe(201);
    const receipt = (await response.json()) as { id: string };
    expect(bucket.keys()).toEqual([`inbox/${receipt.id}/submission.json`]);
    const stored = bucket.json(`inbox/${receipt.id}/submission.json`);
    expect(stored).toEqual({ id: receipt.id, kind: "node_suggestion", status: "quarantined", submittedAt: stored.submittedAt, attachments: [], ...valid });
  });

  test("defaults notes to empty and validates required fields and relationKind", async () => {
    const bucket = new MockR2Bucket();
    const minimal = await call(intakeSuggest, postJson("/api/intake/suggest", { proposedName: "Unknown Visser", relationToPersonId: "p_a14", relationKind: "parent", submitterName: "Mom" }), { INTAKE_BUCKET: bucket });
    expect(minimal.status).toBe(201);
    const { id } = (await minimal.json()) as { id: string };
    expect(bucket.json(`inbox/${id}/submission.json`)).toMatchObject({ notes: "", relationKind: "parent" });

    const cases: [Record<string, unknown>, string[]][] = [
      [{ ...valid, relationKind: "godparent" }, ["relationKind"]],
      [{ ...valid, relationKind: undefined }, ["relationKind"]],
      [{ ...valid, proposedName: "" }, ["proposedName"]],
      [{ ...valid, relationToPersonId: "p a16" }, ["relationToPersonId"]],
      [{ submitterName: "Mom" }, ["proposedName", "relationKind", "relationToPersonId"]],
    ];
    for (const [payload, fields] of cases) {
      const response = await call(intakeSuggest, postJson("/api/intake/suggest", payload), { INTAKE_BUCKET: bucket });
      expect(response.status).toBe(400);
      const body = (await response.json()) as { fields: { field: string }[] };
      expect(body.fields.map((field) => field.field).sort()).toEqual(fields);
    }
    expect(bucket.keys()).toHaveLength(1);
  });
});

describe("owner pull", () => {
  const bearer = { Authorization: `Bearer ${OWNER_TOKEN}` };

  async function seededBucket(): Promise<{ bucket: MockR2Bucket; env: Env; documentId: string; disputeId: string }> {
    const bucket = new MockR2Bucket();
    const env: Env = { INTAKE_BUCKET: bucket, OWNER_PULL_TOKEN: OWNER_TOKEN };
    const upload = await call(intakeUpload, postForm("/api/intake/upload", uploadForm({ name: "obit.jpg", type: "image/jpeg", data: JPEG }, { title: "Obituary clipping" })), env);
    const dispute = await call(intakeDispute, postJson("/api/intake/dispute", { targetPersonId: "p_a8", reason: "Wrong birth year.", submitterName: "Rory" }), env);
    return { bucket, env, documentId: ((await upload.json()) as { id: string }).id, disputeId: ((await dispute.json()) as { id: string }).id };
  }

  test("fails closed with 503 when OWNER_PULL_TOKEN is unset, even with a bearer header", async () => {
    const bucket = new MockR2Bucket();
    for (const token of [undefined, "", "   "]) {
      const response = await call(intakePull, get("/api/intake/pull", bearer), { INTAKE_BUCKET: bucket, OWNER_PULL_TOKEN: token });
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ ok: false, error: "pull_disabled" });
    }
  });

  test("rejects a missing or wrong bearer token on every method", async () => {
    const { env, documentId } = await seededBucket();
    const headerSets: Record<string, string>[] = [
      {},
      { Authorization: "Bearer wrong-token" },
      { Authorization: `Bearer ${OWNER_TOKEN}x` },
      { Authorization: `Bearer ${OWNER_TOKEN.slice(0, -1)}` },
      { Authorization: `Basic ${OWNER_TOKEN}` },
      { Authorization: OWNER_TOKEN },
      { Cookie: await sessionCookieFor({ FAMILY_PASSCODE: PASSCODE }) },
    ];
    for (const headers of headerSets) {
      const list = await call(intakePull, get("/api/intake/pull", headers), env);
      expect(list.status).toBe(401);
      expect(list.headers.get("WWW-Authenticate")).toBe("Bearer");
      expect(JSON.stringify(await list.json())).not.toContain(documentId);
      expect((await call(intakePull, get(`/api/intake/pull?key=inbox/${documentId}/submission.json`, headers), env)).status).toBe(401);
      expect((await call(intakePull, postJson("/api/intake/pull", { ids: [documentId] }, headers), env)).status).toBe(401);
    }
    // A family session is not owner access, and the family passcode is not the owner token.
    expect((await call(intakePull, get("/api/intake/pull", { Authorization: `Bearer ${PASSCODE}` }), { ...env, FAMILY_PASSCODE: PASSCODE })).status).toBe(401);
  });

  test("lists quarantined submissions and serves their attachments with the right token", async () => {
    const { env, documentId, disputeId } = await seededBucket();
    const response = await call(intakePull, get("/api/intake/pull", bearer), env);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; truncated: boolean; submissions: { id: string; kind: string; status: string; attachments: { r2Key: string; sizeBytes: number }[] }[] };
    expect(body.ok).toBe(true);
    expect(body.truncated).toBe(false);
    expect(body.submissions.map((submission) => submission.id).sort()).toEqual([documentId, disputeId].sort());
    expect(body.submissions.every((submission) => submission.status === "quarantined")).toBe(true);

    const document = body.submissions.find((submission) => submission.id === documentId)!;
    const download = await call(intakePull, get(`/api/intake/pull?key=${encodeURIComponent(document.attachments[0]!.r2Key)}`, bearer), env);
    expect(download.status).toBe(200);
    expect(download.headers.get("Content-Type")).toBe("image/jpeg");
    expect(download.headers.get("Content-Disposition")).toContain("attachment");
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(JPEG);
  });

  test("only serves keys inside the inbox layout", async () => {
    const { bucket, env, documentId } = await seededBucket();
    await bucket.put("canonical/private-archive.json", "{}");
    for (const key of ["canonical/private-archive.json", `inbox/${documentId}/../../canonical/private-archive.json`, "inbox/", `inbox/${documentId}/other.txt`, ""]) {
      const response = await call(intakePull, get(`/api/intake/pull?key=${encodeURIComponent(key)}`, bearer), env);
      expect(response.status).toBe(400);
    }
    const missing = await call(intakePull, get(`/api/intake/pull?key=inbox/${documentId}/attachments/nope.jpg`, bearer), env);
    expect(missing.status).toBe(404);
  });

  test("acknowledging marks submissions pulled and removes them from the default listing", async () => {
    const { bucket, env, documentId, disputeId } = await seededBucket();
    const ack = await call(intakePull, postJson("/api/intake/pull", { ids: [documentId, "2026-01-01T00-00-00-000Z-00000000-0000-4000-8000-000000000000"] }, bearer), env);
    expect(ack.status).toBe(200);
    expect(await ack.json()).toMatchObject({ ok: true, acknowledged: [documentId], missing: ["2026-01-01T00-00-00-000Z-00000000-0000-4000-8000-000000000000"] });
    expect(bucket.json(`inbox/${documentId}/submission.json`)).toMatchObject({ status: "pulled", kind: "document", title: "Obituary clipping" });
    expect(bucket.keys().every((key) => key.startsWith("inbox/"))).toBe(true);

    const remaining = (await (await call(intakePull, get("/api/intake/pull", bearer), env)).json()) as { submissions: { id: string }[] };
    expect(remaining.submissions.map((submission) => submission.id)).toEqual([disputeId]);
    const all = (await (await call(intakePull, get("/api/intake/pull?status=all", bearer), env)).json()) as { submissions: { id: string }[] };
    expect(all.submissions).toHaveLength(2);

    for (const ids of [[], ["../x"], "not-a-list", [documentId, 7]]) {
      expect((await call(intakePull, postJson("/api/intake/pull", { ids }, bearer), env)).status).toBe(400);
    }
  });

  test("paginates large inboxes", async () => {
    const bucket = new MockR2Bucket();
    const env: Env = { INTAKE_BUCKET: bucket, OWNER_PULL_TOKEN: OWNER_TOKEN };
    for (let i = 0; i < 32; i++) {
      await call(intakeDispute, postJson("/api/intake/dispute", { targetPersonId: "p_a2", reason: `Reason ${i}`, submitterName: "Rory" }), env);
    }
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
      const response = await call(intakePull, get(`/api/intake/pull${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, bearer), env);
      const body = (await response.json()) as { submissions: { id: string }[]; truncated: boolean; cursor?: string };
      expect(body.submissions.length).toBeLessThanOrEqual(25);
      for (const submission of body.submissions) seen.add(submission.id);
      cursor = body.truncated ? body.cursor : undefined;
      pages++;
    } while (cursor !== undefined);
    expect(pages).toBe(2);
    expect(seen.size).toBe(32);
  });
});

describe("KV fallback inbox", () => {
  test("lists every prefix and object exactly once at any page size", async () => {
    const kv = mockKv(3);
    const bucket = resolveIntakeBucket({ INTAKE_KV: kv })!;
    for (const key of ["in/a-b", "in/a/1", "in/a/2", "in/a/3", "in/a/4", "in/b", "in/b/1", "in/c/1", "in/z", "out/1"]) await bucket.put(key, "x");
    for (const limit of [1, 2, 3, 5, 6, 100]) {
      const prefixes: string[] = [];
      const objects: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await bucket.list({ prefix: "in/", delimiter: "/", limit, cursor });
        expect(page.objects.length + page.delimitedPrefixes.length).toBeLessThanOrEqual(limit);
        prefixes.push(...page.delimitedPrefixes);
        objects.push(...page.objects.map((object) => object.key));
        expect(page.truncated).toBe(page.cursor !== undefined);
        cursor = page.cursor;
      } while (cursor !== undefined && ++pages < 20);
      expect(prefixes).toEqual(["in/a/", "in/b/", "in/c/"]);
      expect(objects).toEqual(["in/a-b", "in/b", "in/z"]);
    }
  });

  // 1,000 is the real KV page: every key arrives at once and only our own limit paginates.
  test.each([7, 1000])("found intake pull --ack retrieves all 30 submissions (KV page of %d)", async (pageSize) => {
    const scratch = mkdtempSync(join(tmpdir(), "found-intake-kv-"));
    try {
      const kv = mockKv(pageSize);
      const env: Env = { INTAKE_KV: kv, OWNER_PULL_TOKEN: OWNER_TOKEN };
      const ids: string[] = [];
      for (let i = 0; i < 30; i++) {
        const form = uploadForm({ name: `scan-${i}.jpg`, type: "image/jpeg", data: JPEG }, { title: `Scan ${i}` });
        ids.push(((await (await call(intakeUpload, postForm("/api/intake/upload", form), env)).json()) as { id: string }).id);
      }
      const viaHandler = (input: string, init?: RequestInit) => call(intakePull, new Request(input, init), env);
      const options = { endpoint: ORIGIN, token: OWNER_TOKEN, outDir: scratch, ack: true, fetch: viaHandler, log: () => {} };

      const first = await pullIntake(options);
      expect(first.failed).toEqual([]);
      expect(first.pulled.sort()).toEqual(ids.sort());
      expect(first.acknowledged.sort()).toEqual(ids);
      for (const id of ids) {
        const stored = JSON.parse(new TextDecoder().decode(kv.values.get(`inbox/${id}/submission.json`))) as { status: string };
        expect(stored.status).toBe("pulled");
      }

      // Submissions sent after 30 acknowledged ones are still reachable.
      const late = await call(intakeDispute, postJson("/api/intake/dispute", { targetPersonId: "p_a2", reason: "Late.", submitterName: "Rory" }), env);
      expect((await pullIntake(options)).pulled).toEqual([((await late.json()) as { id: string }).id]);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

describe("found intake pull (CLI against the real handler)", () => {
  const scratch = mkdtempSync(join(tmpdir(), "found-intake-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  test("downloads submissions and attachments, writes the index, and acknowledges", async () => {
    const bucket = new MockR2Bucket();
    const env: Env = { INTAKE_BUCKET: bucket, OWNER_PULL_TOKEN: OWNER_TOKEN, FAMILY_PASSCODE: PASSCODE };
    const cookie = await sessionCookieFor(env);
    const upload = await call(intakeUpload, postForm("/api/intake/upload", uploadForm({ name: "deed.pdf", type: "application/pdf", data: PDF }, { title: "Shawneetown deed" }), { Cookie: cookie }), env);
    const suggest = await call(intakeSuggest, postJson("/api/intake/suggest", { proposedName: "Ephraim Hubbard Sr.", relationToPersonId: "p_a1018", relationKind: "parent", submitterName: "Mom" }, { Cookie: cookie }), env);
    const documentId = ((await upload.json()) as { id: string }).id;
    const suggestionId = ((await suggest.json()) as { id: string }).id;

    // Route the CLI's fetch through the middleware and the pull handler, as Pages would.
    const viaPages = async (input: string, init?: RequestInit): Promise<Response> => {
      const ctx = context(new Request(input, init), env);
      ctx.next = async () => intakePull(context(new Request(input, init), env));
      return middleware(ctx);
    };
    const lines: string[] = [];
    const options = { endpoint: ORIGIN, outDir: scratch, fetch: viaPages, log: (line: string) => lines.push(line) };

    await expect(pullIntake({ ...options, token: "wrong", ack: false })).rejects.toThrow(/HTTP 401/);

    const first = await pullIntake({ ...options, token: OWNER_TOKEN, ack: false });
    expect(first.failed).toEqual([]);
    expect(first.pulled.sort()).toEqual([documentId, suggestionId].sort());
    expect(first.acknowledged).toEqual([]);

    const index = JSON.parse(readFileSync(join(scratch, "intake-index.json"), "utf8")) as IntakeIndex;
    expect(index.kind).toBe("found-intake-index");
    expect(index.submissions.map((entry) => entry.id).sort()).toEqual([documentId, suggestionId].sort());
    const documentEntry = index.submissions.find((entry) => entry.id === documentId)!;
    expect(documentEntry).toMatchObject({ kind: "document", summary: "Shawneetown deed", acknowledged: false, directory: `intake/${documentId}` });
    expect(documentEntry.attachments).toHaveLength(1);
    expect(new Uint8Array(readFileSync(join(scratch, documentEntry.attachments[0]!.path)))).toEqual(PDF);
    expect(JSON.parse(readFileSync(join(scratch, "intake", documentId, "submission.json"), "utf8"))).toMatchObject({ id: documentId, status: "quarantined" });

    // Without --ack the inbox is untouched; with --ack it is cleared and the index remembers both runs.
    expect(bucket.json(`inbox/${documentId}/submission.json`).status).toBe("quarantined");
    const second = await pullIntake({ ...options, token: OWNER_TOKEN, ack: true });
    expect(second.acknowledged.sort()).toEqual([documentId, suggestionId].sort());
    expect(bucket.json(`inbox/${documentId}/submission.json`).status).toBe("pulled");
    expect(bucket.json(`inbox/${suggestionId}/submission.json`).status).toBe("pulled");

    const third = await pullIntake({ ...options, token: OWNER_TOKEN, ack: true });
    expect(third.pulled).toEqual([]);
    const finalIndex = JSON.parse(readFileSync(join(scratch, "intake-index.json"), "utf8")) as IntakeIndex;
    expect(finalIndex.submissions).toHaveLength(2);
    expect(finalIndex.submissions.every((entry) => entry.acknowledged)).toBe(true);
  });

  test("refuses to send the owner token over plain http or write outside the output directory", async () => {
    const options = { token: OWNER_TOKEN, outDir: join(scratch, "hostile"), ack: false, log: () => {} };
    await expect(pullIntake({ ...options, endpoint: "http://archive.example" })).rejects.toThrow(/https/);

    const hostile = async (): Promise<Response> =>
      Response.json({ ok: true, truncated: false, submissions: [{ id: "../../escape", kind: "dispute", status: "quarantined", attachments: [] }] });
    const result = await pullIntake({ ...options, endpoint: ORIGIN, fetch: hostile });
    expect(result.pulled).toEqual([]);
    expect(result.failed).toHaveLength(1);
  });
});

describe("compiled _worker.js entrypoint", () => {
  test("registers every route file under apps/web/functions/api/**", () => {
    const apiDir = resolve(import.meta.dir, "../../../apps/web/functions/api");
    const files = readdirSync(apiDir, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts"))
      .map((f) => "/api/" + f.replace(/\\/g, "/").replace(/\.ts$/, ""))
      .sort();
    expect(Object.keys(API_ROUTES).sort()).toEqual(files);
  });

  test("fails closed with 503 when requiresGate=true and FAMILY_PASSCODE is unset, including encoded /%66amily paths", async () => {
    const assets = {
      fetch: async () => new Response('{"projectionMode":"family-passcode","people":[{"displayName":"Living"}]}', { status: 200 }),
    };
    const gated = createWorkerHandler(true);
    for (const path of ["/", "/family/published-bundle.json", "/%66amily/published-bundle.json", "/api/auth/status"]) {
      const res = await gated.fetch(get(path), { ASSETS: assets });
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain("Living");
    }

    // With FAMILY_PASSCODE set, unauthenticated bundle requests get 401/gate HTML and /api/auth/status works.
    const statusRes = await gated.fetch(get("/api/auth/status"), { ASSETS: assets, FAMILY_PASSCODE: PASSCODE });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({ authRequired: true, authenticated: false });
    const blockedRes = await gated.fetch(get("/%66amily/published-bundle.json"), { ASSETS: assets, FAMILY_PASSCODE: PASSCODE });
    expect(blockedRes.status).toBe(401);

    // Public static worker (requiresGate=false) passes through when passcode is unset.
    const pub = createWorkerHandler(false);
    const pubRes = await pub.fetch(get("/"), { ASSETS: assets });
    expect(pubRes.status).toBe(200);
  });
});

describe("intake webhook notifications", () => {
  test("validates webhook URLs and signs payloads with HMAC-SHA256", async () => {
    expect(resolveWebhookUrl({})).toBeNull();
    expect(resolveWebhookUrl({ INTAKE_WEBHOOK_URL: "   " })).toBeNull();
    expect(resolveWebhookUrl({ INTAKE_WEBHOOK_URL: "http://example.com/hook" })).toBeNull();
    expect(resolveWebhookUrl({ INTAKE_WEBHOOK_URL: "not-a-url" })).toBeNull();
    expect(resolveWebhookUrl({ INTAKE_WEBHOOK_URL: "https://hooks.example/intake" })).toBe("https://hooks.example/intake");
    expect(resolveWebhookUrl({ INTAKE_WEBHOOK_URL: "http://127.0.0.1:4321/hook" })).toBe("http://127.0.0.1:4321/hook");

    const secret = "test-webhook-secret-9f1a";
    const body = '{"event":"intake.submitted","id":"sub-1"}';
    const expected = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(await signWebhookPayload(secret, body)).toBe(expected);
  });

  test("delivers signed metadata-only webhooks via waitUntil for upload, dispute, and suggest", async () => {
    const received: { headers: Record<string, string>; rawBody: string }[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const rawBody = await req.text();
        received.push({
          headers: {
            event: req.headers.get(WEBHOOK_EVENT_HEADER) ?? "",
            signature: req.headers.get(WEBHOOK_SIGNATURE_HEADER) ?? "",
            contentType: req.headers.get("content-type") ?? "",
          },
          rawBody,
        });
        return new Response("ok", { status: 202 });
      },
    });

    try {
      const secret = "super-secret-hmac-key";
      const bucket = new MockR2Bucket();
      const env: Env = {
        INTAKE_BUCKET: bucket,
        INTAKE_WEBHOOK_URL: `http://127.0.0.1:${server.port}/webhook`,
        INTAKE_WEBHOOK_SECRET: secret,
      };

      const runAndDrain = async (handler: PagesHandler, request: Request) => {
        const pending: Promise<unknown>[] = [];
        const ctx = context(request, env);
        ctx.waitUntil = (promise) => {
          pending.push(promise);
        };
        const response = await handler(ctx);
        await Promise.all(pending);
        return { response, pendingCount: pending.length };
      };

      const upload = await runAndDrain(
        intakeUpload,
        postForm(
          "/api/intake/upload",
          uploadForm(
            { name: "certificate.pdf", type: "application/pdf", data: PDF },
            { submitterName: "Private Relative Name", title: "Private Family Note", notes: "Sensitive story body" },
          ),
        ),
      );
      expect(upload.response.status).toBe(201);
      expect(upload.pendingCount).toBe(1);
      const uploadId = ((await upload.response.json()) as { id: string }).id;

      const dispute = await runAndDrain(
        intakeDispute,
        postJson("/api/intake/dispute", {
          targetPersonId: "p_a4",
          reason: "Sensitive correction details",
          submitterName: "Private Relative Name",
        }),
      );
      expect(dispute.response.status).toBe(201);
      expect(dispute.pendingCount).toBe(1);
      const disputeId = ((await dispute.response.json()) as { id: string }).id;

      const suggest = await runAndDrain(
        intakeSuggest,
        postJson("/api/intake/suggest", {
          proposedName: "Hidden Cousin",
          relationToPersonId: "p_a4",
          relationKind: "sibling",
          submitterName: "Private Relative Name",
        }),
      );
      expect(suggest.response.status).toBe(201);
      expect(suggest.pendingCount).toBe(1);
      const suggestId = ((await suggest.response.json()) as { id: string }).id;

      expect(received).toHaveLength(3);
      for (const delivery of received) {
        expect(delivery.headers.event).toBe(WEBHOOK_EVENT_SUBMITTED);
        expect(delivery.headers.contentType).toContain("application/json");
        const expectedSig = `sha256=${createHmac("sha256", secret).update(delivery.rawBody).digest("hex")}`;
        expect(delivery.headers.signature).toBe(expectedSig);
        // Privacy invariant: no submitter names, titles, notes, or proposed names leak into the webhook payload.
        expect(delivery.rawBody).not.toContain("Private Relative Name");
        expect(delivery.rawBody).not.toContain("Sensitive");
        expect(delivery.rawBody).not.toContain("Hidden Cousin");
      }

      const payloads = received.map((d) => JSON.parse(d.rawBody) as Record<string, unknown>);
      expect(payloads[0]).toMatchObject({ event: WEBHOOK_EVENT_SUBMITTED, id: uploadId, kind: "document", attachmentCount: 1 });
      expect(payloads[1]).toMatchObject({ event: WEBHOOK_EVENT_SUBMITTED, id: disputeId, kind: "dispute", attachmentCount: 0 });
      expect(payloads[2]).toMatchObject({ event: WEBHOOK_EVENT_SUBMITTED, id: suggestId, kind: "node_suggestion", attachmentCount: 0 });
    } finally {
      server.stop(true);
    }
  });

  test("never breaks submission on webhook failure and never fires when storage fails", async () => {
    const ok = await notifyIntakeWebhook(
      { INTAKE_WEBHOOK_URL: "https://hooks.example/fail", INTAKE_WEBHOOK_SECRET: "sec" },
      {
        id: "2026-12-26T12-00-00-000Z-11111111-1111-4111-8111-111111111111",
        kind: "dispute",
        status: "quarantined",
        submittedAt: "2026-12-26T12:00:00.000Z",
        submitterName: "Test",
        targetPersonId: "p_a1",
        reason: "Check",
        attachments: [],
      },
      (async () => {
        throw new Error("connection refused");
      }) as unknown as typeof fetch,
    );
    expect(ok).toBe(false);

    // Storage failure returns 502 and never invokes waitUntil.
    const failingBucket = new MockR2Bucket();
    failingBucket.put = async () => {
      throw new Error("storage offline");
    };
    const pending: Promise<unknown>[] = [];
    const ctx = context(
      postJson("/api/intake/dispute", { targetPersonId: "p_a4", reason: "Fix date", submitterName: "Tester" }),
      { INTAKE_BUCKET: failingBucket, INTAKE_WEBHOOK_URL: "https://hooks.example/never" },
    );
    ctx.waitUntil = (promise) => {
      pending.push(promise);
    };
    const res = await intakeDispute(ctx);
    expect(res.status).toBe(502);
    expect(pending).toHaveLength(0);
  });
});
