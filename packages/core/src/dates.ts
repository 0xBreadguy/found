import type { FuzzyDate } from "./schema";

const months = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");

/** Missing bounds are open. Never use the display year as proof of an upper bound. */
export function parseFuzzyDate(raw: string): FuzzyDate {
  const unknown: FuzzyDate = { raw, qualifier: "unknown" };
  const value = raw.trim().replace(/\s+/g, " ").toUpperCase();
  const range =
    /^(?:BET(?:WEEN)?|FROM) (.+?) (?:AND|TO) (.+)$/.exec(value) ??
    /^(\d{4})\s*[-–—]\s*(\d{4})$/.exec(value);
  if (range) {
    const lo = parseFuzzyDate(range[1]!).earliestYear;
    const hi = parseFuzzyDate(range[2]!).latestYear;
    if (lo == null || hi == null || lo > hi) return unknown;
    return {
      raw,
      qualifier: "between",
      earliestYear: lo,
      latestYear: hi,
      sortYear: Math.floor((lo + hi) / 2),
    };
  }
  const prefix =
    /^(ABT|ABOUT|CIRCA|CA|C|BEFORE|BEF|AFTER|AFT|CAL|EST)\.?\s*(\d.*|[A-Z]{3,9} \d.*)$/.exec(value);
  if (prefix) {
    const date = parseFuzzyDate(prefix[2]!);
    if (date.earliestYear == null || date.latestYear == null) return unknown;
    if (prefix[1]!.startsWith("BEF")) {
      const latestYear = date.latestYear - (date.month ? 0 : 1);
      return { raw, qualifier: "before", latestYear, sortYear: latestYear };
    }
    if (prefix[1]!.startsWith("AFT")) {
      const earliestYear = date.earliestYear + (date.month ? 0 : 1);
      return { raw, qualifier: "after", earliestYear, sortYear: earliestYear };
    }
    return {
      raw,
      qualifier: prefix[1] === "CAL" ? "calculated" : "about",
      earliestYear: date.earliestYear - 2,
      latestYear: date.latestYear + 2,
      sortYear: date.sortYear,
    };
  }

  const iso = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value);
  const named = /^(?:(?:(\d{1,2}) )?([A-Z]{3,9})\.? )?(\d{4})(?:\/(\d{1,4}))?$/.exec(value);
  if (!iso && !named) return unknown;
  const year = Number(iso?.[1] ?? named?.[3]);
  const month = iso?.[2]
    ? Number(iso[2])
    : named?.[2]
      ? months.indexOf(named[2].slice(0, 3)) + 1
      : undefined;
  const day = Number(iso?.[3] ?? named?.[1] ?? -1);
  const suffix = named?.[4];
  const latestYear = year + (suffix ? 1 : 0);
  if (!year || (suffix && !String(latestYear).endsWith(suffix))) return unknown;
  if (
    month !== undefined &&
    (month < 1 || month > 12 || day === 0 || day > new Date(Date.UTC(year, month, 0)).getUTCDate())
  )
    return unknown;
  return {
    raw,
    qualifier: "exact",
    calendar: suffix ? "dual_dated" : "gregorian",
    earliestYear: year,
    latestYear,
    sortYear: year,
    month,
    day: day < 0 ? undefined : day,
  };
}
