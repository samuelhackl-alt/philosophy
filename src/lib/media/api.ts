import type { MediaView } from "@/server/posts/types";

/**
 * Antworten der Schnittstellen für Aufnahmen (`POST /api/media`, `GET /api/media/[id]`), wie sie
 * Server und Browser gemeinsam kennen.
 */
export type MediaStatusResponse = MediaView & {
  /** nur bei `status: "failed"`: was schiefging und was man tun kann */
  error: string | null;
};

export type MediaErrorCode =
  | "forbidden"
  | "unauthorized"
  | "bad-kind"
  | "rate-limited"
  | "too-large"
  | "empty"
  | "incomplete"
  | "unsupported-type"
  | "storage"
  | "unavailable"
  | "not-found"
  | "in-use"
  | "failed";

export type MediaErrorResponse = { error: string; code: MediaErrorCode };

export function isMediaStatusResponse(value: unknown): value is MediaStatusResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    (candidate.kind === "audio" || candidate.kind === "video") &&
    (candidate.status === "uploaded" || candidate.status === "processing" || candidate.status === "ready" || candidate.status === "failed")
  );
}

/** Die Felder, die Player brauchen – ohne die Fehlermeldung. */
export function toMediaView(response: MediaStatusResponse): MediaView {
  return {
    id: response.id,
    kind: response.kind,
    durationMs: response.durationMs,
    width: response.width,
    height: response.height,
    peaks: response.peaks,
    hasPoster: response.hasPoster,
    status: response.status,
  };
}
