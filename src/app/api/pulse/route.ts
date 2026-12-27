import { z } from "zod";

import { getViewer } from "@/server/auth/viewer";
import { isGuestId, isPresencePostId, leavePresence, presenceKey, PULSE_RATE, recordPulse } from "@/server/presence";
import { rateLimit } from "@/server/rate-limit";
import { clientKey, verifyOrigin } from "@/server/request";

export const dynamic = "force-dynamic";

/** Der Herzschlag ist winzig; alles Größere ist kein Herzschlag. */
const MAX_BODY_BYTES = 512;

const baseHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

const bodySchema = z.object({
  guest: z.string().refine(isGuestId).optional(),
  postId: z.string().refine(isPresencePostId).optional(),
  /** Abschied: die Seite mit diesem Gastwert wird geschlossen oder neu geladen */
  leave: z.literal(true).optional(),
});

function refuse(status: number, error: string, extra: Record<string, string> = {}): Response {
  return Response.json({ error }, { status, headers: { ...baseHeaders, ...extra } });
}

/** Die Seite ging, bevor ihr Herzschlag ganz ankam. */
const ABORTED = Symbol("aborted");

/**
 * Liest den Körper der Anfrage und bricht ab, sobald er die Grenze überschreitet (`null`).
 * Reißt die Verbindung mittendrin ab – die Seite wird geschlossen, neu geladen oder verlassen, während ihr
 * Herzschlag unterwegs ist –, kommt `ABORTED` zurück statt eines Fehlers: Das ist Alltag und gehört nicht
 * als „Error: aborted“ ins Protokoll des Servers.
 */
async function readSmallBody(request: Request): Promise<string | null | typeof ABORTED> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let step: Awaited<ReturnType<typeof reader.read>>;
    try {
      step = await reader.read();
    } catch {
      return ABORTED;
    }
    const { done, value } = step;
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
 *
 * Mit `{ guest, leave: true }` verabschiedet sich die Seite eines Gastes (navigator.sendBeacon
 * bei `pagehide`): die Zeile zu genau diesem Gastwert wird entfernt, die Antwort ist leer (204).
 * Der Abschied geht durch dieselbe Herkunftsprüfung und dieselbe Grenze je Anschluss.
 */
export async function POST(request: Request): Promise<Response> {
  if (!verifyOrigin(request)) return refuse(403, "Diese Anfrage kam nicht von dieser Seite.");

  const client = await clientKey();
  const perClient = rateLimit(`pulse:c:${client}`, PULSE_RATE.perClient.limit, PULSE_RATE.perClient.windowMs);
  if (!perClient.ok) return refuse(429, "Zu viele Anfragen. Bitte später erneut.", { "Retry-After": String(perClient.retryAfterSeconds) });

  const raw = await readSmallBody(request);
  // Niemand wartet mehr auf diese Antwort; ein halber Herzschlag zählt nicht.
  if (raw === ABORTED) return refuse(400, "Die Anfrage wurde abgebrochen.");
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

  if (parsed.data.leave) {
    // Gilt dem Gastwert, nicht der Sitzung: die Zeile eines Kontos bleibt unberührt.
    leavePresence({ guest: parsed.data.guest ?? null, client });
    return new Response(null, { status: 204, headers: baseHeaders });
  }

  const viewer = await getViewer();
  const who = { userId: viewer?.id ?? null, guest: viewer ? null : (parsed.data.guest ?? null) };
  const key = presenceKey(who);
  if (key) {
    const perPresence = rateLimit(`pulse:p:${key}`, PULSE_RATE.perPresence.limit, PULSE_RATE.perPresence.windowMs);
    if (!perPresence.ok) return refuse(429, "Zu viele Anfragen. Bitte später erneut.", { "Retry-After": String(perPresence.retryAfterSeconds) });
  }

  const answer = recordPulse({ ...who, postId: parsed.data.postId ?? null, client });
  return Response.json(answer, { headers: baseHeaders });
}
