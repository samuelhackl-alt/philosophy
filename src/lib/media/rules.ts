import { limits } from "@/config/site";

/**
 * Regeln für Aufnahmen, die Browser und Server gleich anwenden. Die Zahlen selbst stehen in
 * `limits` (src/config/site.ts).
 */
export type MediaKind = "audio" | "video";

export function isMediaKind(value: unknown): value is MediaKind {
  return value === "audio" || value === "video";
}

/** Längste Aufnahme in Sekunden. */
export function maxSeconds(kind: MediaKind): number {
  return kind === "audio" ? limits.audioSeconds : limits.videoSeconds;
}

/** Größte Datei in Bytes, die der Server annimmt. */
export function maxBytes(kind: MediaKind): number {
  return kind === "audio" ? limits.audioBytes : limits.videoBytes;
}

/**
 * Spielraum über der erlaubten Länge: die Aufnahme im Browser endet per Zeitgeber, und der
 * letzte Abschnitt kommt einen Moment später. Wer deutlich darüber liegt, wird abgelehnt.
 */
export const DURATION_TOLERANCE_MS = 3000;

/** „3 Minuten“ / „2 Minuten“ / „90 Sekunden“ für Hinweise. */
export function maxDurationText(kind: MediaKind): string {
  const seconds = maxSeconds(kind);
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return minutes === 1 ? "1\u00a0Minute" : `${minutes}\u00a0Minuten`;
  }
  return `${seconds}\u00a0Sekunden`;
}

/** „20 MB“ */
export function maxBytesText(kind: MediaKind): string {
  return `${Math.round(maxBytes(kind) / (1024 * 1024))}\u00a0MB`;
}

/** Kennungen von Aufnahmen: wie `newId()` – Kleinbuchstaben und Ziffern, 14 Zeichen. */
export function isMediaId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9]{10,24}$/.test(value);
}
