import type { MediaKind } from "./rules";

/**
 * Welches Format der Browser aufnimmt – per Abfrage, nie per Vermutung über den Browsernamen.
 *
 * Ziel ist AAC (+ H.264) in MP4, wo der Browser das kann (Safari kann nichts anderes, Chrome
 * auf dem Mac ebenfalls). Sonst WebM mit Opus (Chromium unter Linux, Firefox). Der Server wandelt
 * ohnehin alles in ein Format um, das überall spielt.
 *
 * Die Codecs stehen ausdrücklich dabei: ein bloßes „audio/mp4“ verspricht kein AAC – Chromium
 * unter Linux antwortet darauf mit „ja“ und würde Opus in MP4 schreiben. Die bloßen Typen stehen
 * deshalb am Ende, als Netz für ältere Safari-Versionen.
 */
export type RecordingFormat = {
  /** genau das, was an `new MediaRecorder(stream, { mimeType })` geht; leer = Wahl des Browsers */
  mimeType: string;
  container: "mp4" | "webm" | "ogg" | "unknown";
};

const CANDIDATES: Record<MediaKind, readonly RecordingFormat[]> = {
  audio: [
    { mimeType: "audio/mp4;codecs=mp4a.40.2", container: "mp4" },
    { mimeType: "audio/webm;codecs=opus", container: "webm" },
    { mimeType: "audio/ogg;codecs=opus", container: "ogg" },
    { mimeType: "audio/webm", container: "webm" },
    { mimeType: "audio/mp4", container: "mp4" },
  ],
  video: [
    { mimeType: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", container: "mp4" },
    { mimeType: "video/webm;codecs=vp9,opus", container: "webm" },
    { mimeType: "video/webm;codecs=vp8,opus", container: "webm" },
    { mimeType: "video/webm", container: "webm" },
    { mimeType: "video/mp4", container: "mp4" },
  ],
};

export type TypeSupportCheck = (mimeType: string) => boolean;

function browserSupports(mimeType: string): boolean {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return false;
  try {
    return MediaRecorder.isTypeSupported(mimeType);
  } catch {
    return false;
  }
}

/**
 * Das beste unterstützte Format. Meldet der Browser keines als unterstützt, entscheidet er selbst
 * (`mimeType: ""`).
 */
export function pickRecordingFormat(kind: MediaKind, isSupported: TypeSupportCheck = browserSupports): RecordingFormat {
  for (const candidate of CANDIDATES[kind]) {
    if (isSupported(candidate.mimeType)) return candidate;
  }
  return { mimeType: "", container: "unknown" };
}

/** „video/webm;codecs=vp9,opus“ → „video/webm“ */
export function baseMimeType(mimeType: string): string {
  return (mimeType.split(";")[0] ?? "").trim().toLowerCase();
}

/**
 * Typ für den fertigen Blob: was der Rekorder meldet, sonst was verlangt war. Der Server verlässt
 * sich nie darauf – dort entscheidet der Dateianfang.
 */
export function blobTypeFor(kind: MediaKind, recorderMimeType: string, requested: string): string {
  return baseMimeType(recorderMimeType) || baseMimeType(requested) || (kind === "video" ? "video/mp4" : "audio/mp4");
}

/** Bitraten für Sprache und ein Gesicht in 720p. Safaris Vorgaben für Video wären um ein Mehrfaches größer. */
export const RECORDING_BITRATES: Record<MediaKind, MediaRecorderOptions> = {
  audio: { audioBitsPerSecond: 96_000 },
  video: { videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 96_000 },
};
