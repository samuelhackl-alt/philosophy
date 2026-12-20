import "server-only";

import { getViewer } from "@/server/auth/viewer";

import { findPlayableMedia } from "./access";
import { mediaPath } from "./files";
import { ensureMediaWorker } from "./queue";
import { notFoundResponse, serveFile } from "./serve";

/**
 * Öffentliche Aufnahmen sind nach `ready` unveränderlich: der Browser darf sie eine Stunde ohne
 * Rückfrage behalten (nicht länger, weil ein Beitrag ausgeblendet oder gelöscht werden kann).
 * Alles, was nur die Besitzerin oder die Moderation sieht, wird jedes Mal neu geprüft.
 * `no-transform`: niemand unterwegs darf die Datei umkodieren – das bräche Bereichsanfragen.
 */
const CACHE_PUBLIC = "private, max-age=3600, no-transform";
const CACHE_RESTRICTED = "private, no-cache, no-transform";

/** GET/HEAD /media/[id] und /media/[id]/poster – mit Zugriffsprüfung. */
export async function servePlayback(request: Request, id: string, part: "file" | "poster"): Promise<Response> {
  ensureMediaWorker();
  const viewer = await getViewer();
  const found = findPlayableMedia(id, viewer ? { id: viewer.id, isAdmin: viewer.isAdmin } : null);
  if (!found) return notFoundResponse();

  const { media, isPublic } = found;
  const cacheControl = isPublic ? CACHE_PUBLIC : CACHE_RESTRICTED;

  if (part === "poster") {
    if (!media.posterKey) return notFoundResponse();
    return serveFile(request, {
      file: mediaPath(media.posterKey),
      contentType: "image/jpeg",
      filename: `${media.id}.jpg`,
      cacheControl,
      etagSeed: `${media.id}p`,
    });
  }

  return serveFile(request, {
    file: mediaPath(media.storageKey),
    contentType: media.kind === "video" ? "video/mp4" : "audio/mp4",
    filename: `${media.id}.${media.kind === "video" ? "mp4" : "m4a"}`,
    cacheControl,
    etagSeed: media.id,
  });
}
