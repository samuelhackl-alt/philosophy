import "server-only";

import type { MediaKind } from "@/lib/media/rules";

import type { MediaContainer } from "./sniff";

/**
 * Dateinamen der Aufnahmen unter DATA_DIR/media. Alle entstehen aus der zufälligen Kennung der
 * Aufnahme – nie aus etwas, das ein Mensch eingegeben hat (siehe `mediaPath()` in files.ts).
 */

/** Die hochgeladene Datei, bis sie umgewandelt ist. */
export function originalKey(id: string, container: MediaContainer): string {
  return `${id}raw.${container}`;
}

/** Die abspielbare Datei. */
export function playableKey(id: string, kind: MediaKind): string {
  return `${id}.${kind === "audio" ? "m4a" : "mp4"}`;
}

/** Das Standbild eines Videos. */
export function posterKey(id: string): string {
  return `${id}p.jpg`;
}

/** Unfertige Datei (Upload oder Umwandlung). Wird nach einer Stunde weggeräumt, falls sie liegen bleibt. */
export function partKey(id: string, label: "up" | "out" | "pic"): string {
  return `${id}${label}.part`;
}

/**
 * Umkehrung der Namen oben: zu welcher Aufnahme könnte eine fertige Datei im Ordner gehören? Mehrere
 * Antworten sind möglich (eine Kennung darf selbst auf „raw“ oder „p“ enden) – wer aufräumt, behält
 * die Datei, sobald es eine davon gibt. Leer heißt: kein Name, den wir vergeben (oder eine `.part`-Datei).
 */
export function recordingIdsOf(fileName: string): string[] {
  const match = /^([a-z0-9]{8,40})\.([a-z0-9]{1,5})$/.exec(fileName);
  if (!match || match[2] === "part") return [];
  const base = match[1]!;
  const ids = [base];
  if (base.endsWith("raw")) ids.push(base.slice(0, -3));
  if (match[2] === "jpg" && base.endsWith("p")) ids.push(base.slice(0, -1));
  return ids;
}
