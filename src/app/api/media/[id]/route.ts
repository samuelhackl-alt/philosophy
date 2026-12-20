import type { MediaErrorCode, MediaErrorResponse } from "@/lib/media/api";
import { isMediaId } from "@/lib/media/rules";
import { getViewer } from "@/server/auth/viewer";
import { ensureMediaWorker } from "@/server/media/queue";
import { discardOwnMedia, getOwnMedia, toMediaStatus } from "@/server/media/store";
import { verifyOrigin } from "@/server/request";

export const dynamic = "force-dynamic";

const baseHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function refuse(status: number, code: MediaErrorCode, error: string): Response {
  const body: MediaErrorResponse = { error, code };
  return Response.json(body, { status, headers: baseHeaders });
}

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Stand einer eigenen Aufnahme – wird abgefragt, solange sie verarbeitet wird. Fremde Aufnahmen
 * und unbekannte Kennungen sehen gleich aus (404).
 */
export async function GET(_request: Request, { params }: RouteContext): Promise<Response> {
  const viewer = await getViewer();
  if (!viewer) return refuse(401, "unauthorized", "Melde dich an, um deine Aufnahme zu sehen.");

  const { id } = await params;
  ensureMediaWorker();
  const row = isMediaId(id) ? getOwnMedia(id, viewer.id) : null;
  if (!row) return refuse(404, "not-found", "Diese Aufnahme gibt es nicht.");
  return Response.json(toMediaStatus(row), { headers: baseHeaders });
}

/** Verwirft eine eigene Aufnahme, die noch zu keinem Beitrag gehört (z. B. vor „Neu aufnehmen“). */
export async function DELETE(request: Request, { params }: RouteContext): Promise<Response> {
  if (!verifyOrigin(request)) return refuse(403, "forbidden", "Diese Anfrage kam nicht von dieser Seite.");

  const viewer = await getViewer();
  if (!viewer) return refuse(401, "unauthorized", "Melde dich an, um deine Aufnahme zu verwerfen.");

  const { id } = await params;
  if (!isMediaId(id)) return refuse(404, "not-found", "Diese Aufnahme gibt es nicht.");
  const outcome = await discardOwnMedia(id, viewer.id);
  if (!outcome.ok) return refuse(outcome.status, outcome.code, outcome.error);
  return new Response(null, { status: 204, headers: baseHeaders });
}
