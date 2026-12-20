import "server-only";

/**
 * HTTP-Range (RFC 9110, Abschnitt 14) für genau einen Bereich. Safari und iOS spielen Aufnahmen
 * nur von Servern, die auf eine Bereichsanfrage mit 206 antworten.
 */
export type ByteRange = { start: number; /** einschließlich */ end: number };

export type RangeResult =
  /** kein Range-Kopf oder einer, den ein Server übergehen darf (kaputt, andere Einheit, mehrere Bereiche) */
  | { kind: "full" }
  | { kind: "partial"; range: ByteRange }
  | { kind: "unsatisfiable" };

export function parseRange(header: string | null, size: number): RangeResult {
  if (!header) return { kind: "full" };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return { kind: "full" };
  const rawStart = match[1] ?? "";
  const rawEnd = match[2] ?? "";
  if (rawStart === "" && rawEnd === "") return { kind: "full" };

  if (rawStart === "") {
    // „die letzten N Bytes“
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix)) return { kind: "full" };
    if (suffix === 0 || size === 0) return { kind: "unsatisfiable" };
    return { kind: "partial", range: { start: Math.max(0, size - suffix), end: size - 1 } };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start)) return { kind: "full" };
  if (start >= size) return { kind: "unsatisfiable" };
  if (rawEnd === "") return { kind: "partial", range: { start, end: size - 1 } };

  const end = Number(rawEnd);
  if (!Number.isSafeInteger(end) || end < start) return { kind: "full" };
  return { kind: "partial", range: { start, end: Math.min(end, size - 1) } };
}

/** If-Range: der Bereich gilt nur, wenn die Kennung noch stimmt – sonst geht die ganze Datei hinaus. */
export function ifRangeMatches(ifRange: string | null, etag: string, lastModifiedMs: number): boolean {
  if (!ifRange) return true;
  const value = ifRange.trim();
  if (value.startsWith('"')) return value === etag;
  if (value.startsWith("W/")) return false;
  const date = Date.parse(value);
  if (Number.isNaN(date)) return false;
  return Math.floor(lastModifiedMs / 1000) * 1000 <= date;
}

export function ifNoneMatchMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  if (ifNoneMatch.trim() === "*") return true;
  return ifNoneMatch.split(",").some((candidate) => candidate.trim().replace(/^W\//, "") === etag);
}
