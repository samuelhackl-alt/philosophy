import type { MediaErrorCode, MediaErrorResponse } from "@/lib/media/api";
import { isMediaKind, maxBytes } from "@/lib/media/rules";
import { getViewer } from "@/server/auth/viewer";
import { ffmpegAvailable } from "@/server/media/ffmpeg";
import { ensureMediaWorker, sweepAbandonedMediaSoon } from "@/server/media/queue";
import { receiveUpload, tooLarge } from "@/server/media/store";
import { RATE, rateLimit, retryText } from "@/server/rate-limit";
import { verifyOrigin } from "@/server/request";

export const dynamic = "force-dynamic";

const baseHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function refuse(status: number, code: MediaErrorCode, error: string, extra: Record<string, string> = {}): Response {
  const body: MediaErrorResponse = { error, code };
  // Der Rest des Körpers wird nicht mehr gelesen; „close“ hält den Browser davon ab, ihn weiter zu senden.
  return Response.json(body, { status, headers: { ...baseHeaders, Connection: "close", ...extra } });
}

/** Länge laut Kopfzeile: `null`, wenn nicht genannt; `NaN`, wenn unlesbar. */
function headerLength(request: Request, name: string): number | null {
  const raw = request.headers.get(name);
  if (raw === null) return null;
  return /^\d{1,15}$/.test(raw.trim()) ? Number(raw.trim()) : Number.NaN;
}

/**
 * Nimmt eine Aufnahme an.
 *
 *   POST /api/media?kind=audio|video      Körper: die rohe Datei (kein Formular)
 *   Kopf X-Upload-Length: genaue Länge in Bytes (empfohlen – so fällt ein abgeschnittener Upload auf)
 *
 * 201 → `MediaStatusResponse` mit `status: "uploaded"`; danach `GET /api/media/<id>` abfragen,
 * bis `ready` oder `failed`. Fehler → `{ error, code }` mit einer Meldung auf Deutsch; 503, wenn
 * auf dem Server ffmpeg fehlt (dann wird der Körper gar nicht erst gelesen).
 */
export async function POST(request: Request): Promise<Response> {
  if (!verifyOrigin(request)) return refuse(403, "forbidden", "Diese Anfrage kam nicht von dieser Seite.");

  const viewer = await getViewer();
  if (!viewer) return refuse(401, "unauthorized", "Melde dich an, um eine Aufnahme zu teilen.");

  const kind = new URL(request.url).searchParams.get("kind");
  if (!isMediaKind(kind)) return refuse(400, "bad-kind", "Unbekannte Form der Aufnahme.");

  // Ohne ffmpeg ließe sich nichts verarbeiten: das gleich sagen, statt erst alles hochladen zu
  // lassen. Kein „später“ in der Meldung – daran ändert nur der Betreiber etwas.
  if (!(await ffmpegAvailable())) return refuse(503, "unavailable", "Aufnahmen sind auf diesem Server noch nicht eingerichtet.");

  // Schon die angekündigte Größe ist zu viel: ablehnen, bevor ein Byte gelesen wird.
  const announced = headerLength(request, "x-upload-length");
  const contentLength = headerLength(request, "content-length");
  if (Number.isNaN(announced)) return refuse(400, "incomplete", "Die Größe der Aufnahme ist nicht lesbar. Versuch es bitte noch einmal.");
  const limit = maxBytes(kind);
  if ((announced !== null && announced > limit) || (contentLength !== null && contentLength > limit)) {
    const failure = tooLarge(kind);
    return refuse(failure.status, failure.code, failure.error);
  }

  const allowed = rateLimit(`upload:u:${viewer.id}`, RATE.uploadPerUser.limit, RATE.uploadPerUser.windowMs);
  if (!allowed.ok) {
    return refuse(429, "rate-limited", `Das waren viele Aufnahmen in kurzer Zeit. Versuch es ${retryText(allowed.retryAfterSeconds)} noch einmal.`, {
      "Retry-After": String(allowed.retryAfterSeconds),
    });
  }

  ensureMediaWorker();
  const outcome = await receiveUpload({
    ownerId: viewer.id,
    kind,
    body: request.body,
    declaredLength: announced ?? (Number.isNaN(contentLength) ? null : contentLength),
    signal: request.signal,
  });
  if (!outcome.ok) {
    // Kein Platz mehr: gleich aufräumen, damit sich ein volles Laufwerk von selbst wieder erholt.
    if (outcome.status === 507) sweepAbandonedMediaSoon();
    return refuse(outcome.status, outcome.code, outcome.error);
  }

  // Bei Gelegenheit: nie geteilte Aufnahmen, die älter als 24 Stunden sind, wegräumen.
  sweepAbandonedMediaSoon();
  return Response.json(outcome.media, { status: 201, headers: baseHeaders });
}
