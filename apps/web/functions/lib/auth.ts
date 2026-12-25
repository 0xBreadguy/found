/**
 * Family passcode gate: secret comparison, signed session cookies, invite
 * links and the owner bearer token. Web Crypto only — no dependencies.
 *
 * Session cookie: `found_session=v1.<expiresAtSeconds>.<nonce>.<hmac>` where
 * the HMAC-SHA256 key is derived from SESSION_SECRET *and* FAMILY_PASSCODE, so
 * rotating either one signs every relative out.
 */

import type { Env } from "../types";

export const SESSION_COOKIE = "found_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const MAX_SECRET_LENGTH = 512;

const encoder = new TextEncoder();

/**
 * Constant-time secret comparison. Both sides are hashed first so the XOR loop
 * always covers exactly 32 bytes and leaks neither length nor prefix matches.
 */
export async function verifySecret(candidate: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < left.length; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

function configuredPasscode(env: Env): string | null {
  const passcode = env.FAMILY_PASSCODE?.trim();
  return passcode ? passcode : null;
}

export function isAuthRequired(env: Env): boolean {
  return configuredPasscode(env) !== null;
}

/**
 * A deployment that declares a family-passcode bundle (which may name living,
 * consenting relatives) but has no passcode must not serve it publicly.
 */
export function isMisconfigured(env: Env): boolean {
  return env.ARCHIVE_MODE?.trim().toLowerCase() === "family-passcode" && !isAuthRequired(env);
}

export async function checkPasscode(env: Env, candidate: unknown): Promise<boolean> {
  const expected = configuredPasscode(env);
  if (expected === null || typeof candidate !== "string") return false;
  const trimmed = candidate.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SECRET_LENGTH) return false;
  return verifySecret(trimmed, expected);
}

/** Invite links carry the family passcode as `?invite=<token>`. */
export async function verifyInviteToken(env: Env, token: string | null): Promise<boolean> {
  return checkPasscode(env, token);
}

// --- Signed session cookie ---

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function sessionKey(env: Env): Promise<CryptoKey | null> {
  const passcode = configuredPasscode(env);
  if (passcode === null) return null;
  const material = `found-session-v1\u0000${env.SESSION_SECRET ?? ""}\u0000${passcode}`;
  return crypto.subtle.importKey("raw", encoder.encode(material), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

export async function createSessionToken(env: Env, nowMs: number = Date.now()): Promise<string> {
  const key = await sessionKey(env);
  if (key === null) throw new Error("Cannot create a session: FAMILY_PASSCODE is not configured.");
  const expiresAt = Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS;
  const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(12)));
  const payload = `v1.${expiresAt}.${nonce}`;
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifySessionToken(env: Env, token: string, nowMs: number = Date.now()): Promise<boolean> {
  if (token.length > 256) return false;
  const parts = token.split(".");
  if (parts.length !== 4) return false;
  const [version, expiresRaw, nonce, signatureRaw] = parts as [string, string, string, string];
  if (version !== "v1" || !/^\d{1,12}$/.test(expiresRaw)) return false;
  const signature = fromBase64Url(signatureRaw);
  const key = await sessionKey(env);
  if (signature === null || key === null) return false;
  // subtle.verify compares MACs in constant time.
  const valid = await crypto.subtle.verify("HMAC", key, signature, encoder.encode(`v1.${expiresRaw}.${nonce}`));
  return valid && Number(expiresRaw) * 1000 > nowMs;
}

export function readSessionCookie(request: Request): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === SESSION_COOKIE) return part.slice(eq + 1).trim();
  }
  return null;
}

export async function hasValidSession(request: Request, env: Env, nowMs: number = Date.now()): Promise<boolean> {
  const token = readSessionCookie(request);
  return token !== null && (await verifySessionToken(env, token, nowMs));
}

/** True when the caller may see family content: no gate configured, or a valid session. */
export async function hasFamilyAccess(request: Request, env: Env): Promise<boolean> {
  if (isMisconfigured(env)) return false;
  if (!isAuthRequired(env)) return true;
  return hasValidSession(request, env);
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

// --- Owner bearer token (`found intake pull`) ---

export type OwnerAuthResult = "ok" | "unconfigured" | "denied";

export async function verifyOwnerBearer(request: Request, env: Env): Promise<OwnerAuthResult> {
  const expected = env.OWNER_PULL_TOKEN?.trim();
  if (!expected) return "unconfigured";
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") ?? "");
  const presented = match?.[1];
  if (!presented || presented.length > MAX_SECRET_LENGTH) return "denied";
  return (await verifySecret(presented, expected)) ? "ok" : "denied";
}

/**
 * Post-unlock redirect target. Only same-origin absolute paths survive;
 * anything that could leave the site (`//host`, `/\host`, schemes) becomes `/`.
 */
export function safeNextPath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 2048) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || /[\\\u0000-\u001f]/.test(raw)) return "/";
  return raw;
}
