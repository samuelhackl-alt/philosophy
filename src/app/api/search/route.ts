import { getViewer } from "@/server/auth/viewer";
import { RATE, rateLimit } from "@/server/rate-limit";
import { clientKey } from "@/server/request";
import { suggest } from "@/server/search/query";

export const dynamic = "force-dynamic";

const baseHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/** Vorschläge für die Schnellsuche: Themen, Köpfe und Beiträge zu `?q=`. */
export async function GET(request: Request): Promise<Response> {
  const limited = rateLimit(`search:${await clientKey()}`, RATE.searchPerClient.limit, RATE.searchPerClient.windowMs);
  if (!limited.ok) {
    return Response.json(
      { error: "Zu viele Suchanfragen in kurzer Zeit. Warte einen Moment und versuch es dann noch einmal." },
      { status: 429, headers: { ...baseHeaders, "Retry-After": String(limited.retryAfterSeconds) } },
    );
  }

  const q = new URL(request.url).searchParams.get("q") ?? "";
  const viewer = await getViewer();
  const result = suggest(q, viewer ? { id: viewer.id, isAdmin: viewer.isAdmin } : null);
  return Response.json(result, { headers: baseHeaders });
}
