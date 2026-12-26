import "server-only";

import { createHash } from "node:crypto";

import { and, count, eq, gt, lt } from "drizzle-orm";

import { db, schema } from "@/db";
import { maintainSoon } from "@/server/maintenance";
import { unreadNotificationCount } from "@/server/notifications";
import { rateLimit, refundRateLimit } from "@/server/rate-limit";

const { presence } = schema;

/**
 * Anwesenheit: wer gerade da ist und wer denselben Beitrag offen hat. Der Browser meldet sich
 * alle 30 Sekunden (POST /api/pulse). Mitglieder zählen über ihr Konto, Gäste über einen
 * Zufallswert, den der Browser nur im Arbeitsspeicher hält und von dem hier nur ein Hash
 * gespeichert wird. Es wird weder eine IP-Adresse noch ein Cookie verwendet.
 */

/** „Gerade da“ heißt: in den letzten 75 Sekunden gemeldet (zwei Herzschläge plus Spielraum). */
export const ONLINE_WINDOW_MS = 75_000;
/** Ältere Zeilen werden gelöscht. */
const KEEP_MS = 10 * 60_000;
const PRUNE_EVERY_MS = 60_000;

/**
 * Grenzen für den Herzschlag: pro Anwesenheit und pro anfragendem Gerät bzw. Anschluss.
 * `newGuestsPerClient`: so viele neue Gastwerte zählen von einem Anschluss in einer Minute mit.
 * Ein Gastwert ist frei gewählt – ohne diese Grenze könnte ein einzelnes Skript Hunderte Besucher
 * erfinden. Was darüber liegt, bekommt die übliche Antwort, wird aber (noch) nicht gezählt; es
 * wird nie abgelehnt, denn hinter einem Anschluss können mehrere echte Gäste sitzen. Wer nicht
 * gezählt wurde, meldet sich mit dem nächsten Herzschlag wieder und zählt, sobald Platz ist.
 */
export const PULSE_RATE = {
  perPresence: { limit: 30, windowMs: 60_000 },
  perClient: { limit: 240, windowMs: 60_000 },
  newGuestsPerClient: { limit: 5, windowMs: 60_000 },
} as const;

const GUEST_PATTERN = /^[a-z0-9]{16,40}$/;
const POST_ID_PATTERN = /^[a-z0-9]{6,40}$/;

export function isGuestId(value: unknown): value is string {
  return typeof value === "string" && GUEST_PATTERN.test(value);
}

export function isPresencePostId(value: unknown): value is string {
  return typeof value === "string" && POST_ID_PATTERN.test(value);
}

/** Schlüssel der Anwesenheit: „u:<Konto>“ oder „g:<Hash des Zufallswerts>“. */
export function presenceKey(who: { userId?: string | null; guest?: string | null }): string | null {
  if (who.userId) return `u:${who.userId}`;
  if (isGuestId(who.guest)) return `g:${createHash("sha256").update(who.guest).digest("hex").slice(0, 32)}`;
  return null;
}

const globalStore = globalThis as typeof globalThis & { __thinklePresencePruned?: number };

/** Entfernt alte Zeilen – höchstens einmal pro Minute, nebenbei beim Herzschlag. */
export function prunePresence(now = Date.now(), force = false): void {
  if (!force && now - (globalStore.__thinklePresencePruned ?? 0) < PRUNE_EVERY_MS) return;
  globalStore.__thinklePresencePruned = now;
  db.delete(presence).where(lt(presence.lastSeen, now - KEEP_MS)).run();
}

/** Wie viele Menschen gerade da sind (für die erste Anzeige vom Server). */
export function countOnline(now = Date.now()): number {
  const row = db.select({ total: count() }).from(presence).where(gt(presence.lastSeen, now - ONLINE_WINDOW_MS)).get();
  return row?.total ?? 0;
}

/** Wie viele gerade diesen Beitrag offen haben. */
export function countHere(postId: string, now = Date.now()): number {
  const row = db
    .select({ total: count() })
    .from(presence)
    .where(and(eq(presence.postId, postId), gt(presence.lastSeen, now - ONLINE_WINDOW_MS)))
    .get();
  return row?.total ?? 0;
}

export type PulseInput = {
  userId?: string | null;
  guest?: string | null;
  postId?: string | null;
  /**
   * Kennung des Anschlusses (`clientKey()`), nur für die Grenze neuer Gastwerte. Sie bleibt im
   * Arbeitsspeicher (rate-limit.ts) und kommt nie in die Datenbank. Ohne Angabe gilt keine Grenze.
   */
  client?: string | null;
};
export type PulseAnswer = { online: number; here: number | null; unread: number | null };

function newGuestBucket(client: string): string {
  return `pulse:neu:${client}`;
}

/** Darf dieser Gastwert mitzählen? Bekannte Werte immer, neue nur im Rahmen der Grenze je Anschluss. */
function admitGuest(key: string, client: string | null | undefined, now: number): boolean {
  if (!client) return true;
  const known = db.select({ key: presence.key }).from(presence).where(eq(presence.key, key)).get();
  if (known) return true;
  return rateLimit(newGuestBucket(client), PULSE_RATE.newGuestsPerClient.limit, PULSE_RATE.newGuestsPerClient.windowMs, now).ok;
}

/**
 * Ein Herzschlag: merkt sich, dass jemand da ist (und wo), und antwortet mit den aktuellen
 * Zahlen. Ohne Konto und ohne gültigen Gastwert wird nichts gespeichert, nur gezählt – ebenso
 * bei einem neuen Gastwert jenseits der Grenze je Anschluss (`PULSE_RATE.newGuestsPerClient`).
 */
export function recordPulse(input: PulseInput, now = Date.now()): PulseAnswer {
  const userId = input.userId ?? null;
  const postId = isPresencePostId(input.postId) ? input.postId : null;
  const key = presenceKey({ userId, guest: input.guest });

  if (key && (userId || admitGuest(key, input.client, now))) {
    db.insert(presence)
      .values({ key, userId, postId, lastSeen: now })
      .onConflictDoUpdate({ target: presence.key, set: { userId, postId, lastSeen: now } })
      .run();
  }
  prunePresence(now);
  // Ebenfalls nebenbei, höchstens einmal je Stunde: die übrige Hausarbeit (nie geteilte Aufnahmen,
  // abgelaufene Sitzungen und Links). Hält die Antwort nicht auf.
  maintainSoon(now);

  return {
    online: countOnline(now),
    here: postId ? countHere(postId, now) : null,
    unread: userId ? unreadNotificationCount(userId) : null,
  };
}

/**
 * Abschied eines Gastes: die Seite wird geschlossen oder neu geladen (presence.tsx meldet das bei
 * `pagehide`). Entfernt genau die Zeile zu diesem Gastwert – sonst zählte jedes Neuladen 75 Sekunden
 * lang als weiterer Mensch. Wer den Zufallswert nicht kennt, kann niemanden entfernen; Zeilen von
 * Mitgliedern sind über diesen Weg nicht zu erreichen. Die Rückgabe sagt, ob eine Zeile entfernt wurde.
 */
export function leavePresence(input: { guest?: string | null; client?: string | null }): boolean {
  const key = presenceKey({ guest: input.guest });
  if (!key) return false;
  const removed = db.delete(presence).where(eq(presence.key, key)).run().changes > 0;
  // Der Platz in der Grenze neuer Gastwerte wird wieder frei: Neuladen soll niemanden aussperren.
  // Mehr erfundene Besucher ergibt das nicht – für jeden zurückgegebenen Platz ist eine Zeile weg.
  if (removed && input.client) refundRateLimit(newGuestBucket(input.client));
  return removed;
}

/** Beim Abmelden oder Sperren: die Anwesenheit eines Kontos sofort beenden. */
export function clearPresence(userId: string): void {
  db.delete(presence).where(eq(presence.key, `u:${userId}`)).run();
}
