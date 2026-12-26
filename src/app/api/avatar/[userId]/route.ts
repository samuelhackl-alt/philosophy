import { getViewer } from "@/server/auth/viewer";
import { getAvatar } from "@/server/people";

export const dynamic = "force-dynamic";

/** Nur diese Bildtypen werden je gespeichert (siehe sniffAvatarType); alles andere wird nicht ausgeliefert. */
const SERVED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function notFound(): Response {
  return new Response(null, { status: 404, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

/**
 * Das hochgeladene Profilbild. Mit `?v=<Änderungszeit>` darf der Browser es dauerhaft behalten:
 * nach einem neuen Bild ändert sich die Adresse. Das Bild eines gesperrten Kontos gibt es öffentlich
 * nicht mehr (404, wie bei einem unbekannten Konto); nur die Moderation sieht es noch, ungespeichert.
 */
export async function GET(request: Request, { params }: { params: Promise<{ userId: string }> }): Promise<Response> {
  const { userId } = await params;
  if (!/^[a-z0-9]{6,40}$/.test(userId)) return notFound();

  const avatar = getAvatar(userId);
  if (!avatar || !SERVED_TYPES.has(avatar.mime)) return notFound();
  if (!avatar.active && !(await getViewer())?.isAdmin) return notFound();

  const versioned = new URL(request.url).searchParams.has("v");
  const etag = `"${avatar.updatedAt}"`;
  const headers = {
    "Content-Type": avatar.mime,
    "Cache-Control": !avatar.active ? "private, no-store" : versioned ? "public, max-age=31536000, immutable" : "public, max-age=60, must-revalidate",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });

  return new Response(new Uint8Array(avatar.bytes), { headers: { ...headers, "Content-Length": String(avatar.bytes.byteLength) } });
}
