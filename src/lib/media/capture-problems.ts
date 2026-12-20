import type { MediaKind } from "./rules";

/**
 * Alles, was vor oder während einer Aufnahme schiefgehen kann, in ruhigem Deutsch: keine sichere
 * Verbindung, Browser kann es nicht, Zugriff verweigert, kein Gerät, Gerät belegt, unterbrochen.
 */
export type CaptureProblemCode = "insecure" | "unsupported" | "denied" | "not-found" | "in-use" | "empty" | "unknown";

export type CaptureProblem = {
  code: CaptureProblemCode;
  title: string;
  message: string;
  /** false, wenn ein neuer Versuch nichts bringt, solange sich außerhalb der Seite nichts ändert */
  canRetry: boolean;
};

/** Prüft, was sich ohne Nachfrage beim Menschen wissen lässt. `null` heißt: es kann losgehen. */
export function checkCaptureSupport(kind: MediaKind): CaptureProblem | null {
  if (typeof window === "undefined") return null;
  if (!window.isSecureContext) {
    return {
      code: "insecure",
      title: "Sichere Verbindung nötig",
      message: "Aufnehmen geht nur über eine sichere Verbindung (https). Du kannst stattdessen eine vorhandene Datei auswählen.",
      canRetry: false,
    };
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    return {
      code: "unsupported",
      title: "Aufnahme hier nicht möglich",
      message:
        kind === "video"
          ? "Dieser Browser kann hier kein Video aufnehmen. Aktualisiere ihn oder wähle eine vorhandene Datei aus."
          : "Dieser Browser kann hier keinen Ton aufnehmen. Aktualisiere ihn oder wähle eine vorhandene Datei aus.",
      canRetry: false,
    };
  }
  return null;
}

/** Übersetzt einen Fehler von getUserMedia oder MediaRecorder in eine Meldung. */
export function describeCaptureError(error: unknown, kind: MediaKind): CaptureProblem {
  const name = error instanceof Error ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return {
        code: "denied",
        title: "Zugriff nicht erlaubt",
        message:
          kind === "video"
            ? "Kamera und Mikrofon sind für diese Seite gesperrt. Erlaube den Zugriff in den Einstellungen deines Browsers und versuch es noch einmal."
            : "Das Mikrofon ist für diese Seite gesperrt. Erlaube den Zugriff in den Einstellungen deines Browsers und versuch es noch einmal.",
        canRetry: true,
      };
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return {
        code: "not-found",
        title: kind === "video" ? "Keine Kamera gefunden" : "Kein Mikrofon gefunden",
        message:
          kind === "video"
            ? "An diesem Gerät wurde keine Kamera oder kein Mikrofon gefunden. Schließ eines an oder wähle eine vorhandene Datei aus."
            : "An diesem Gerät wurde kein Mikrofon gefunden. Schließ eines an oder wähle eine vorhandene Datei aus.",
        canRetry: true,
      };
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return {
        code: "in-use",
        title: "Gerät gerade nicht verfügbar",
        message:
          kind === "video"
            ? "Kamera oder Mikrofon werden gerade von einer anderen App verwendet. Schließ sie und versuch es noch einmal."
            : "Das Mikrofon wird gerade von einer anderen App verwendet. Schließ sie und versuch es noch einmal.",
        canRetry: true,
      };
    default:
      return {
        code: "unknown",
        title: "Aufnahme nicht möglich",
        message: "Die Aufnahme ließ sich nicht starten. Versuch es noch einmal oder wähle eine vorhandene Datei aus.",
        canRetry: true,
      };
  }
}

export const EMPTY_TAKE: CaptureProblem = {
  code: "empty",
  title: "Nichts aufgenommen",
  message: "Es ist nichts angekommen. Versuch es bitte noch einmal.",
  canRetry: true,
};

/** Hinweis, wenn eine Aufnahme von außen beendet wurde (Seite im Hintergrund, Anruf, Gerät weg). */
export const INTERRUPTED_NOTICE =
  "Die Aufnahme wurde beendet, weil die Seite in den Hintergrund ging oder das Gerät nicht mehr verfügbar war. Was bis dahin aufgenommen wurde, ist erhalten.";
