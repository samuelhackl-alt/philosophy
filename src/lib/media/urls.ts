/**
 * Adressen der Aufnahmen. Überall diese Funktionen benutzen, nie die Pfade von Hand bauen.
 * Die Kennung einer Aufnahme ist zufällig und enthält nur Kleinbuchstaben und Ziffern.
 */

/** Adresse, an die eine neue Aufnahme hochgeladen wird (POST, roher Körper). */
export function uploadUrl(kind: "audio" | "video"): string {
  return `/api/media?kind=${kind}`;
}

/** Stand einer eigenen Aufnahme (GET) und Verwerfen (DELETE). */
export function mediaStatusUrl(mediaId: string): string {
  return `/api/media/${encodeURIComponent(mediaId)}`;
}

/** Die abspielbare Datei: Audio als M4A (AAC), Video als MP4 (H.264 + AAC). */
export function mediaUrl(mediaId: string): string {
  return `/media/${encodeURIComponent(mediaId)}`;
}

/** Das Standbild eines Videos (JPEG). Nur benutzen, wenn `MediaView.hasPoster` gesetzt ist. */
export function posterUrl(mediaId: string): string {
  return `/media/${encodeURIComponent(mediaId)}/poster`;
}
