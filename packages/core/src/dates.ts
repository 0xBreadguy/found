import type { CalendarSystem, FuzzyDate } from "./schema";

const MONTHS: Record<string, number> = {
  JAN: 1, JANUARY: 1,
  FEB: 2, FEBRUARY: 2,
  MAR: 3, MARCH: 3,
  APR: 4, APRIL: 4,
  MAY: 5,
  JUN: 6, JUNE: 6,
  JUL: 7, JULY: 7,
  AUG: 8, AUGUST: 8,
  SEP: 9, SEPT: 9, SEPTEMBER: 9,
  OCT: 10, OCTOBER: 10,
  NOV: 11, NOVEMBER: 11,
  DEC: 12, DECEMBER: 12,
};

function validDate(year: number, month?: number, day?: number): boolean {
  if (!year) return false;
  if (month === undefined) return day === undefined;
  if (month < 1 || month > 12) return false;
  if (day === undefined) return true;
  return day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Missing bounds are open. Never use the display year as proof of an upper bound. */
export function parseFuzzyDate(raw: string): FuzzyDate {
  const unknown: FuzzyDate = { raw, qualifier: "unknown" };
  let value = raw.trim().replace(/\s+/g, " ").toUpperCase();
  if (!value) return unknown;

  let calendar: CalendarSystem = "gregorian";
  const cal = /^@#D([^@]+)@\s*(.+)$/.exec(value);
  if (cal) {
    const kind = cal[1]!.trim();
    if (kind === "GREGORIAN") calendar = "gregorian";
    else if (kind === "JULIAN") calendar = "julian";
    else return unknown;
    value = cal[2]!.trim();
  } else if (/^INT\s+(.+?)\s*\([^)]*\)$/.test(value)) {
    const inner = /^INT\s+(.+?)\s*\([^)]*\)$/.exec(value)!;
    const parsed = parseFuzzyDate(inner[1]!);
    return parsed.qualifier === "unknown" ? unknown : { ...parsed, raw };
  }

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

  const period = /^(FROM|TO)\s+(.+)$/.exec(value);
  if (period) {
    const inner = parseFuzzyDate(period[2]!);
    if (period[1] === "TO") {
      if (inner.latestYear == null) return unknown;
      return { raw, qualifier: "before", latestYear: inner.latestYear, sortYear: inner.latestYear };
    }
    if (inner.earliestYear == null) return unknown;
    return { raw, qualifier: "after", earliestYear: inner.earliestYear, sortYear: inner.earliestYear };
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

  const decade = /^(\d{3}0)S$/.exec(value);
  if (decade) {
    const lo = Number(decade[1]);
    return { raw, qualifier: "between", earliestYear: lo, latestYear: lo + 9, sortYear: lo + 4 };
  }

  const cjk = /^(\d{4})年(?:(\d{1,2})月(?:(\d{1,2})日?)?)?$/.exec(value);
  if (cjk) {
    const year = Number(cjk[1]);
    const month = cjk[2] ? Number(cjk[2]) : undefined;
    const day = cjk[3] ? Number(cjk[3]) : undefined;
    if (!validDate(year, month, day)) return unknown;
    return { raw, qualifier: "exact", calendar, earliestYear: year, latestYear: year, sortYear: year, month, day };
  }

  const iso =
    /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value) ??
    /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/.exec(value);
  const commaNamed = /^([A-Z]{3,9})\.?\s+(\d{1,2}),\s*(\d{4})$/.exec(value);
  const named = /^(?:(?:(\d{1,2}) )?([A-Z]{3,9})\.? )?(\d{4})(?:\/(\d{1,4}))?$/.exec(value);
  if (!iso && !commaNamed && !named) return unknown;

  const year = Number(iso?.[1] ?? commaNamed?.[3] ?? named?.[3]);
  const monthToken = commaNamed?.[1] ?? named?.[2];
  const month = iso?.[2] ? Number(iso[2]) : monthToken ? MONTHS[monthToken] : undefined;
  if (monthToken && month === undefined) return unknown;
  const dayStr = iso?.[3] ?? commaNamed?.[2] ?? named?.[1];
  const day = dayStr ? Number(dayStr) : undefined;
  const suffix = named?.[4];
  const latestYear = year + (suffix ? 1 : 0);
  if (suffix && !String(latestYear).endsWith(suffix)) return unknown;
  if (!validDate(year, month, day)) return unknown;
  return {
    raw,
    qualifier: "exact",
    calendar: suffix ? "dual_dated" : calendar,
    earliestYear: year,
    latestYear,
    sortYear: year,
    month,
    day,
  };
}
