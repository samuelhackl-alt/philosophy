import { z } from "zod";

import { getViewer } from "@/server/auth/viewer";
import { isGuestId, isPresencePostId, presenceKey, PULSE_RATE, recordPulse } from "@/server/presence";
import { rateLimit } from "@/server/rate-limit";
import { clientKey, verifyOrigin } from "@/server/request";

export const dynamic = "force-dynamic";

/** Der Herzschlag ist winzig; alles Größere ist kein Herzschlag. */
const MAX_BODY_BYTES = 512;

const baseHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

const bodySchema = z.object({
  guest: z.string().refine(isGuestId).optional(),
  postId: z.string().refine(isPresencePostId).optional(),
});

function refuse(status: number, error: string, extra: Record<string, string> = {}): Response {
  return Response.json({ error }, { status, headers: { ...baseHeaders, ...extra } });
}

/** Liest den Körper der Anfrage und bricht ab, sobald er die Grenze überschreitet. */
async function readSmallBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Herzschlag der Anwesenheit. Antwort: `{ online, here, unread }` – `here` nur mit `postId`,
 * `unread` (ungelesene Mitteilungen) nur für Mitglieder.
 */
export async function POST(request: Request): Promise<Response> {
  if (!verifyOrigin(request)) return refuse(403, "Diese Anfrage kam nicht von dieser Seite.");

  const client = await clientKey();
  const perClient = rateLimit(`pulse:c:${client}`, PULSE_RATE.perClient.limit, PULSE_RATE.perClient.windowMs);
  if (!perClient.ok) return refuse(429, "Zu viele Anfragen. Bitte später erneut.", { "Retry-After": String(perClient.retryAfterSeconds) });

  const raw = await readSmallBody(request);
  if (raw === null) return refuse(413, "Die Anfrage ist zu groß.");

  let json: unknown = {};
  if (raw.trim() !== "") {
    try {
      json = JSON.parse(raw);
    } catch {
      return refuse(400, "Die Anfrage ist kein gültiges JSON.");
    }
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return refuse(400, "Die Anfrage hat nicht die erwartete Form.");

  const viewer = await getViewer();
  const who = { userId: viewer?.id ?? null, guest: viewer ? null : (parsed.data.guest ?? null) };
  const key = presenceKey(who);
  if (key) {
    const perPresence = rateLimit(`pulse:p:${key}`, PULSE_RATE.perPresence.limit, PULSE_RATE.perPresence.windowMs);
    if (!perPresence.ok) return refuse(429, "Zu viele Anfragen. Bitte später erneut.", { "Retry-After": String(perPresence.retryAfterSeconds) });
  }

  const answer = recordPulse({ ...who, postId: parsed.data.postId ?? null });
  return Response.json(answer, { headers: baseHeaders });
}
