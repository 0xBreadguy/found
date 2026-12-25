/**
 * Evidence files on their way into a publishable directory.
 *
 * Privacy-by-construction for media bytes: a file is only copied after its
 * type is proven from magic bytes and its embedded metadata is removed by an
 * allow-list walk (keep the segments/chunks needed to render, drop the rest).
 * Anything that cannot be proven clean is refused, never copied as-is.
 */

export type EvidenceMime = "image/jpeg" | "image/png" | "application/pdf";

export function sniffEvidenceType(bytes: Uint8Array): EvidenceMime | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) return "image/png";
  if (latin1(bytes, 0, 5) === "%PDF-") return "application/pdf";
  return null;
}

const EXTENSION_TYPES: Record<string, EvidenceMime> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  pdf: "application/pdf",
};

export function typeFromExtension(filename: string): EvidenceMime | null {
  return EXTENSION_TYPES[filename.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

/**
 * Ahnentafel slots named by an evidence filename prefix:
 * `A12-A13-karberg-headstone.jpg` -> [12, 13]; `A4-context-...jpg` -> [4].
 */
export function evidenceSlots(filename: string): number[] {
  const slots: number[] = [];
  let rest = filename;
  for (;;) {
    const match = /^A-?(\d{1,9})(?:[-_.]|$)/.exec(rest);
    if (!match) break;
    const slot = Number(match[1]);
    if (!slots.includes(slot)) slots.push(slot);
    rest = rest.slice(match[0].length);
  }
  return slots;
}

function latin1(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = start; i < start + length && i < bytes.length; i++) out += String.fromCharCode(bytes[i] ?? 0);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// --- JPEG ---

/** Reads the EXIF orientation (1-8) from an APP1 payload, or null. */
function exifOrientation(payload: Uint8Array): number | null {
  if (latin1(payload, 0, 6) !== "Exif\0\0") return null;
  const tiff = payload.subarray(6);
  const order = latin1(tiff, 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const little = order === "II";
  const u16 = (o: number) => (little ? (tiff[o] ?? 0) | ((tiff[o + 1] ?? 0) << 8) : ((tiff[o] ?? 0) << 8) | (tiff[o + 1] ?? 0));
  const u32 = (o: number) => (little ? u16(o) + u16(o + 2) * 65536 : u16(o) * 65536 + u16(o + 2));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const entries = u16(ifd);
  for (let i = 0; i < entries; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) === 0x0112 && u16(entry + 2) === 3) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** A minimal EXIF APP1 segment carrying only the orientation tag, so stripped photos stay upright. */
function orientationSegment(orientation: number): Uint8Array {
  // prettier-ignore
  return new Uint8Array([
    0xff, 0xe1, 0x00, 0x22,
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00,                 // "Exif\0\0"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,     // big-endian TIFF header, IFD0 at 8
    0x00, 0x01,                                         // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,                             // no next IFD
  ]);
}

function keepJpegSegment(marker: number, payload: Uint8Array): boolean {
  if (marker === 0xfe) return false; // COM
  if (marker < 0xe0 || marker > 0xef) return true; // tables, frame and scan headers
  if (marker === 0xe0) return true; // JFIF / JFXX
  if (marker === 0xe2) return latin1(payload, 0, 11) === "ICC_PROFILE"; // colour profile only (not MPF)
  if (marker === 0xee) return latin1(payload, 0, 5) === "Adobe"; // colour transform flag
  return false; // EXIF, XMP, IPTC, C2PA, maker blobs, ...
}

/**
 * Rewrites a JPEG keeping only what is needed to decode it. Returns null if
 * the structure cannot be followed to its end-of-image marker (fail closed).
 * Bytes after EOI (trailers, embedded previews, motion-photo video) are dropped.
 */
export function stripJpegMetadata(input: Uint8Array): Uint8Array | null {
  if (input[0] !== 0xff || input[1] !== 0xd8) return null;
  const kept: Uint8Array[] = [];
  let orientation: number | null = null;
  let offset = 2;

  while (offset + 1 < input.length) {
    if (input[offset] !== 0xff) return null;
    const marker = input[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset++; // fill byte
      continue;
    }
    if (marker === 0xd9) {
      const head: Uint8Array[] = [input.subarray(0, 2)];
      if (orientation !== null && orientation !== 1) head.push(orientationSegment(orientation));
      return concat([...head, ...kept, input.subarray(offset, offset + 2)]);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push(input.subarray(offset, offset + 2)); // standalone marker
      offset += 2;
      continue;
    }
    if (offset + 4 > input.length) return null;
    const length = ((input[offset + 2] ?? 0) << 8) | (input[offset + 3] ?? 0);
    const end = offset + 2 + length;
    if (length < 2 || end > input.length) return null;
    const payload = input.subarray(offset + 4, end);
    if (marker === 0xe1 && orientation === null) orientation = exifOrientation(payload);
    if (keepJpegSegment(marker, payload)) kept.push(input.subarray(offset, end));
    offset = end;

    if (marker === 0xda) {
      // Entropy-coded scan: runs until a marker that is neither stuffing (FF00) nor a restart (FFD0-D7).
      const scanStart = offset;
      while (offset + 1 < input.length) {
        if (input[offset] === 0xff) {
          const next = input[offset + 1] ?? 0;
          if (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) break;
        }
        offset++;
      }
      if (offset + 1 >= input.length) return null;
      kept.push(input.subarray(scanStart, offset));
    }
  }
  return null;
}

// --- PNG ---

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const PNG_KEEP = new Set([
  "IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "bKGD", "pHYs", "hIST", "sPLT",
  "acTL", "fcTL", "fdAT",
]);

/** Keeps only rendering chunks (drops tEXt/zTXt/iTXt/eXIf/tIME and anything unknown); null if malformed. */
export function stripPngMetadata(input: Uint8Array): Uint8Array | null {
  if (!PNG_SIGNATURE.every((byte, i) => input[i] === byte)) return null;
  const kept: Uint8Array[] = [input.subarray(0, 8)];
  let offset = 8;
  while (offset + 12 <= input.length) {
    const length =
      (input[offset] ?? 0) * 16777216 + ((input[offset + 1] ?? 0) << 16) + ((input[offset + 2] ?? 0) << 8) + (input[offset + 3] ?? 0);
    const type = latin1(input, offset + 4, 4);
    const end = offset + 12 + length;
    if (end > input.length) return null;
    if (PNG_KEEP.has(type)) kept.push(input.subarray(offset, end));
    if (type === "IEND") return concat(kept);
    offset = end;
  }
  return null;
}

// --- PDF ---

/** PDFs cannot be rewritten here; one with an embedded EXIF block (a photo printed to PDF) is refused. */
export function pdfHasEmbeddedExif(input: Uint8Array): boolean {
  const needle = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
  outer: for (let i = 0; i + needle.length <= input.length; i++) {
    for (let j = 0; j < needle.length; j++) if (input[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

export type PreparedEvidence =
  | { ok: true; mimeType: EvidenceMime; bytes: Uint8Array }
  | { ok: false; reason: "unrecognized_type" | "extension_mismatch" | "malformed" | "pdf_embedded_exif" };

/** Verifies a file's type and returns metadata-free bytes that are safe to place in a published directory. */
export function prepareEvidence(filename: string, input: Uint8Array): PreparedEvidence {
  const mimeType = sniffEvidenceType(input);
  if (mimeType === null) return { ok: false, reason: "unrecognized_type" };
  if (typeFromExtension(filename) !== mimeType) return { ok: false, reason: "extension_mismatch" };
  if (mimeType === "application/pdf") {
    return pdfHasEmbeddedExif(input) ? { ok: false, reason: "pdf_embedded_exif" } : { ok: true, mimeType, bytes: input };
  }
  const bytes = mimeType === "image/jpeg" ? stripJpegMetadata(input) : stripPngMetadata(input);
  return bytes === null ? { ok: false, reason: "malformed" } : { ok: true, mimeType, bytes };
}
