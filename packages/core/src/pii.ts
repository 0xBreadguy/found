const patterns: [string, RegExp][] = [
  ["ssn", /\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g],
  ["ssn", /\b(?:ssn|social\s+security(?:\s*(?:no\.?|number|#))?)\s*[:#-]?\s*\d{9}\b/gi],
  ["email", /[\w.+%-]+@[\w.-]+\.[a-z]{2,}/gi],
  [
    "phone",
    /(?<!\d)(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}(?!\d)|\+\d{1,3}(?:[ .()-]*\d){7,14}\b/g,
  ],
  [
    "address",
    /\b\d{1,6}[a-z]?\s+(?:[\p{L}\d.'’\-]+\s+){1,6}(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|way|circle|cir|terrace|ter|place|pl|parkway|pkwy|highway|hwy|trail|trl)\b\.?/giu,
  ],
];
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
}
export function scanner(livingNames: string[]) {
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
    rules.push([
      "living_name",
      new RegExp("(?<![\\p{L}\\p{N}])(?:" + alternatives.join("|") + ")(?![\\p{L}\\p{N}])", "giu"),
    ]);
  }
  return (text: string) => {
    const findings: { kind: string; match: string }[] = [];
    const normalized = text.normalize("NFKC");
    for (const [kind, pattern] of rules)
      for (const match of normalized.matchAll(pattern)) findings.push({ kind, match: match[0] });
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
