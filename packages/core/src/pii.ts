import type { PrivatePerson } from "./schema";

export type ProtectedNamePerson = Pick<
  PrivatePerson,
  "id" | "displayName" | "givenName" | "surname" | "maidenName" | "nameVariants"
>;

export function collectProtectedLivingNames(
  people: readonly ProtectedNamePerson[],
  hiddenIds: Set<string>,
): string[] {
  const names = new Set<string>();
  function add(value: string) {
    const name = value.normalize("NFKC").trim().replace(/\s+/g, " ");
    if (!name || /^(?:unknown|unnamed|living relative|unnamed relative|\[unknown\])$/i.test(name)) return;
    names.add(name);
    const words = name.split(" ");
    if (words.length >= 3) add(words[0] + " " + words.at(-1));
  }
  for (const p of people) {
    if (!hiddenIds.has(p.id)) continue;
    add(p.displayName);
    for (const variant of p.nameVariants ?? []) add(variant);
    if (p.givenName && p.surname) add(p.givenName + " " + p.surname);
    if (p.givenName && p.maidenName) add(p.givenName + " " + p.maidenName);
  }
  return [...names];
}

const prose = "at|in|on|of|to|by|for|and|or|from|with|near|around|about|until|before|after";
const suffix =
  "street|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|way|circle|cir|terrace|ter|place|pl|parkway|pkwy|highway|hwy|trail|trl";
// Matches case-insensitive street addresses (e.g. "123 main street", "123 Oak St. Chicago", "123 Main St. Apt 4")
// while excluding year/preposition prose ("1842 at St. Mary's", "1842 in the town of St. Louis", "1861 and fought all the way")
// and bare year + saint/city pairs ("1842 St. Louis").
export const streetAddressPattern = new RegExp(
  "\\b(?!(?:1[5-9]|20)\\d{2}\\s+st\\.?\\s+\\p{L})\\d{1,6}[a-z]?\\s+(?!(?:" +
    prose +
    ")\\b)(?:[\\p{L}\\d.'’-]+\\s+){1,6}(?:" +
    suffix +
    "|st(?!\\.?\\s+(?:louis|mary'?s?|paul|peter|john|joseph|charles|clair|francis|james|jude|luke|mark|michael|patrick|stephen|thomas)\\b))\\b\\.?",
  "giu",
);

const patterns: [string, RegExp][] = [
  ["ssn", /\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g],
  ["ssn", /\b(?:ssn|social\s+security(?:\s*(?:no\.?|number|#))?)\s*[:#-]?\s*\d{9}\b/gi],
  ["email", /[\w.+%-]+@[\w.-]+\.[a-z]{2,}/gi],
  [
    "phone",
    /(?<!\d)(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}(?!\d)|\+\d{1,3}(?:[ .()-]*\d){7,14}\b/g,
  ],
  ["address", new RegExp(streetAddressPattern.source, streetAddressPattern.flags)],
];
const piiReplacements: Record<string, string> = {
  ssn: "[redacted-id]",
  email: "[redacted-contact]",
  phone: "[redacted-phone]",
  address: "[street address omitted]",
  living_name: "[living relative]",
};
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
}
function piiRules(livingNames: string[]) {
  const names = [...new Set(livingNames.map((n) => n.trim().normalize("NFKC")).filter(Boolean))];
  const rules = [...patterns];
  if (names.length) {
    const alternatives: string[] = [];
    for (const n of names) {
      const parts = n.split(/\s+/).filter(Boolean).map(escapeRegex);
      if (!parts.length) continue;
      // Match space, hyphen, underscore, or dot-separated forms (catches Mary-Quill, mary_quill, media/mary-quill-1980.jpg)
      alternatives.push(parts.join("[\\s._-]+"));
      // Also match reversed "Surname, Given" for multi-word names
      if (parts.length >= 2) {
        const last = parts[parts.length - 1]!;
        const first = parts.slice(0, -1).join("[\\s._-]+");
        alternatives.push(`${last},\\s*${first}`);
      }
    }
    if (alternatives.length) {
      rules.push([
        "living_name",
        new RegExp("(?<![\\p{L}\\p{N}])(?:" + alternatives.join("|") + ")(?![\\p{L}\\p{N}])", "giu"),
      ]);
    }
  }
  return rules;
}

export function redactor(livingNames: string[]) {
  const rules = piiRules(livingNames);
  return (text: string): string => {
    let out = text.normalize("NFKC");
    for (const [kind, pattern] of rules) {
      pattern.lastIndex = 0;
      out = out.replace(pattern, piiReplacements[kind]!);
    }
    return out;
  };
}

export function redactPii(text: string, livingNames: string[]): string {
  return redactor(livingNames)(text);
}

export function scanner(livingNames: string[]) {
  const rules = piiRules(livingNames);
  return (text: string) => {
    const findings: { kind: string; match: string }[] = [];
    const raw = text.normalize("NFKC");
    let normalized = raw;
    // URL paths can hide protected names in percent escapes or plus-separated words.
    if (/^https?:\/\//i.test(normalized)) {
      try {
        for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(normalized); i++)
          normalized = decodeURIComponent(normalized).normalize("NFKC");
      } catch {
        return { clean: false, findings: [{ kind: "invalid_url", match: text }] };
      }
      if (/%[0-9a-f]{2}/i.test(normalized))
        return { clean: false, findings: [{ kind: "invalid_url", match: text }] };
      normalized = normalized.replace(/[+/]/g, " ");
    }
    for (const [kind, pattern] of rules) {
      const before = findings.length;
      pattern.lastIndex = 0;
      for (const match of raw.matchAll(pattern)) findings.push({ kind, match: match[0] });
      if (normalized !== raw && findings.length === before) {
        pattern.lastIndex = 0;
        for (const match of normalized.matchAll(pattern)) findings.push({ kind, match: match[0] });
      }
    }
    return { clean: !findings.length, findings };
  };
}
export function scanTextForPii(text: string, livingNames: string[] = []) {
  return scanner(livingNames)(text);
}

export function isPublicMediaPath(path: string): boolean {
  return (
    !/(?:^|\/)\.\.?(?:\/|$)|^\/\/|[\\?#%]|^\/(?:home|Users|tmp|private|etc)\//i.test(path) &&
    /^(?:https:\/\/|\/?)[\w./ -]+$/i.test(path)
  );
}
