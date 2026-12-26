import { limits } from "@/config/site";
import { formatDuration } from "@/lib/format";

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

/**
 * Ist die Datei sicher zu lang? Nur eine endliche Länge über Grenze und Spielraum zählt: nennt der
 * Browser keine (`null`, `NaN`, `Infinity` – etwa bei frischen WebM-Dateien), entscheidet der Server.
 */
export function exceedsMaxDuration(kind: MediaKind, seconds: number | null): boolean {
  if (seconds === null || !Number.isFinite(seconds)) return false;
  return seconds > maxSeconds(kind) + DURATION_TOLERANCE_MS / 1000;
}

/**
 * Meldung zu einer zu langen Aufnahme – immer mit der Grenze. Mit `durationMs` (im Browser vor dem
 * Hochladen gelesen) nennt sie auch die Länge der gewählten Datei.
 */
export function tooLongMessage(kind: MediaKind, durationMs?: number | null): string {
  const limit = maxDurationText(kind);
  if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
    return kind === "video"
      ? `Das Video ist ${formatDuration(durationMs)} lang. Erlaubt sind höchstens ${limit} – wähle ein kürzeres.`
      : `Die Aufnahme ist ${formatDuration(durationMs)} lang. Erlaubt sind höchstens ${limit} – wähle eine kürzere.`;
  }
  return kind === "video"
    ? `Das Video ist länger als erlaubt – höchstens ${limit}. Nimm es bitte kürzer auf oder wähle ein kürzeres.`
    : `Die Aufnahme ist länger als erlaubt – höchstens ${limit}. Nimm sie bitte kürzer auf oder wähle eine kürzere.`;
}

/** „20 MB“ */
export function maxBytesText(kind: MediaKind): string {
  return `${Math.round(maxBytes(kind) / (1024 * 1024))}\u00a0MB`;
}

/** Kennungen von Aufnahmen: wie `newId()` – Kleinbuchstaben und Ziffern, 14 Zeichen. */
export function isMediaId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9]{10,24}$/.test(value);
}

/** Die Phasen einer Aufnahme (wie `CapturePhase` in use-capture.ts – hier ohne Abhängigkeit zur Oberfläche). */
type CapturePhaseName = "idle" | "requesting" | "ready" | "recording" | "finishing";

/**
 * Läuft in diesem Augenblick eine Aufnahme – auch noch im Stoppen? Solange bleibt die Form (Text,
 * Audio, Video), wie sie ist: Ein Wechsel nähme dem Rekorder die Aufnahme weg oder ließe sie
 * verborgen weiterlaufen.
 */
export function isCapturing(capturePhase: CapturePhaseName): boolean {
  return capturePhase === "recording" || capturePhase === "finishing";
}

/**
 * Hält ein Rekorder gerade etwas, das beim Schließen verloren ginge? Ja, solange aufgenommen wird,
 * und sobald mit einer fertigen Aufnahme etwas geschieht oder geschah (hochladen, vorbereiten,
 * bereit, gescheitert). Die Frage nach der Erlaubnis und die eingeschaltete Kamera allein zählen nicht.
 */
export function holdsRecording(capturePhase: CapturePhaseName, uploadStatus: "idle" | "uploading" | "processing" | "ready" | "failed"): boolean {
  return isCapturing(capturePhase) || uploadStatus !== "idle";
}
