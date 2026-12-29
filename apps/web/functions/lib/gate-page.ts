/**
 * The passcode gate: one self-contained HTML document with no scripts, no
 * external requests and a plain same-origin form POST to /api/auth/unlock.
 */

import { resolveLocale, translate, type LocaleCode, type MessageKey } from "../../src/lib/i18n";

export type GateNotice = "invalid_passcode" | "invalid_invite" | "rate_limited" | "misconfigured" | null;

const GATE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** Resolves the gate page locale from `?lang=` query parameter or `Accept-Language` header. */
export function detectGateLocale(request?: Request): LocaleCode {
  if (!request) return "en";
  try {
    const param = new URL(request.url).searchParams.get("lang");
    if (param) return resolveLocale(param);
  } catch {
    // Ignore malformed URLs
  }
  return resolveLocale(request.headers.get("Accept-Language"));
}

const STYLES = `
:root{color-scheme:light dark;--paper:#f6f4ee;--ink:#14130f;--muted:#6f6a5e;--rule:#d9d4c7;--accent:#1f5a43;--alert:#9a2f1c}
@media (prefers-color-scheme:dark){:root{--paper:#0f100e;--ink:#eceadf;--muted:#98937f;--rule:#2b2c27;--accent:#8fd0ae;--alert:#f0957f}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:2rem 1.5rem;background:var(--paper);color:var(--ink);font:400 1rem/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent}
main{width:100%;max-width:25rem;animation:rise .6s cubic-bezier(.2,.7,.2,1) both}
.rule{height:1px;background:var(--ink);transform-origin:left;animation:draw .8s cubic-bezier(.2,.7,.2,1) both}
.eyebrow{margin:1.1rem 0 2.75rem;display:flex;justify-content:space-between;font:500 .6875rem/1 ui-monospace,"SF Mono",Menlo,Consolas,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
h1{margin:0 0 .9rem;font:400 clamp(2rem,8vw,2.6rem)/1.08 "Iowan Old Style","Palatino Linotype",Palatino,ui-serif,Georgia,serif;letter-spacing:-.015em;text-wrap:balance}
p{margin:0;color:var(--muted);text-wrap:pretty}
form{margin-top:2.5rem}
label{display:block;margin-bottom:.5rem;font:500 .6875rem/1 ui-monospace,"SF Mono",Menlo,Consolas,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
.field{display:flex;align-items:stretch;border-bottom:1px solid var(--ink);transition:border-color .2s ease}
.field:focus-within{border-color:var(--accent)}
input{flex:1;min-width:0;padding:.7rem 0;border:0;border-radius:0;background:transparent;color:var(--ink);font-family:inherit;font-size:1.125rem;line-height:1.4;letter-spacing:.04em;outline:none;appearance:none}
input::placeholder{color:var(--rule)}
button{flex:none;display:inline-flex;align-items:center;gap:.5rem;padding:.7rem 0 .7rem 1rem;border:0;background:transparent;color:var(--ink);font-family:inherit;font-size:.9375rem;font-weight:500;line-height:1.4;cursor:pointer;touch-action:manipulation}
button span{display:inline-block;transition:transform .25s cubic-bezier(.2,.7,.2,1)}
button:focus-visible{outline:2px solid var(--accent);outline-offset:4px;border-radius:2px}
button:active span{transform:translateX(2px)}
@media (hover:hover) and (pointer:fine){button:hover{color:var(--accent)}button:hover span{transform:translateX(4px)}}
.notice{margin-top:.9rem;font-size:.875rem;color:var(--alert)}
footer{margin-top:3.5rem;padding-top:1rem;border-top:1px solid var(--rule);font-size:.8125rem;color:var(--muted)}
@keyframes rise{from{opacity:0;transform:translateY(10px)}}
@keyframes draw{from{transform:scaleX(0)}}
@media (prefers-reduced-motion:reduce){main,.rule{animation:none}button span{transition:none}}
`.trim();

export function renderGatePage(
  options: {
    next?: string;
    notice?: GateNotice;
    status?: number;
    headers?: Record<string, string>;
    lang?: string | null;
  } = {},
): Response {
  const locale = resolveLocale(options.lang);
  const tr = (key: MessageKey) => translate(locale, key);
  const notice = options.notice ?? null;
  const locked = notice === "misconfigured";
  const noticeHtml = notice
    ? `<p class="notice" id="notice" role="alert">${escapeHtml(tr(`gate.notice.${notice}` as MessageKey))}</p>`
    : "";
  const form = locked
    ? noticeHtml
    : `<form method="post" action="/api/auth/unlock" autocomplete="off">
<input type="hidden" name="next" value="${escapeHtml(options.next ?? "/")}">
<label for="passcode">${escapeHtml(tr("gate.passcodeLabel"))}</label>
<div class="field">
<input id="passcode" name="passcode" type="password" required autofocus autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="256"${notice ? ' aria-invalid="true" aria-describedby="notice"' : ""}>
<button type="submit">${escapeHtml(tr("gate.unlock"))} <span aria-hidden="true">&rarr;</span></button>
</div>
${noticeHtml}
</form>`;

  const html = `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="same-origin">
<title>${escapeHtml(tr("gate.title"))}</title>
<link rel="icon" href="/favicon.svg">
<style>${STYLES}</style>
</head>
<body>
<main>
<div class="rule"></div>
<div class="eyebrow"><span>Found</span><span>${escapeHtml(tr("gate.eyebrow"))}</span></div>
<h1>${escapeHtml(locked ? tr("gate.headingLocked") : tr("gate.heading"))}</h1>
<p>${escapeHtml(locked ? tr("gate.bodyLocked") : tr("gate.body"))}</p>
${form}
<footer>${escapeHtml(tr("gate.footer"))}</footer>
</main>
</body>
</html>`;

  return new Response(html, {
    status: options.status ?? (locked ? 503 : 401),
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": GATE_CSP,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "X-Robots-Tag": "noindex, nofollow",
      // Not no-referrer: that makes browsers post the form with `Origin: null`, which unlock rejects.
      "Referrer-Policy": "same-origin",
      ...options.headers,
    },
  });
}
