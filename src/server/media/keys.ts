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
