import "server-only";

import { createHash } from "node:crypto";

import { and, eq, gt, lt, ne } from "drizzle-orm";
import { cookies } from "next/headers";

import { db, schema } from "@/db";
import { env, isProduction } from "@/lib/env";
import { newId, newSecret } from "@/lib/ids";

const DAY = 24 * 60 * 60 * 1000;

/** Eine Sitzung endet 30 Tage nach der letzten Benutzung. */
export const SESSION_TTL_MS = 30 * DAY;
/** So oft wird „zuletzt benutzt“ höchstens fortgeschrieben (spart Schreibzugriffe). */
const TOUCH_INTERVAL_MS = 6 * 60 * 60 * 1000;

// `__Host-` bindet das Cookie fest an diese Seite; Browser verlangen dafür HTTPS.
const secureCookie = isProduction && env.SESSION_COOKIE_INSECURE !== "1";
export const SESSION_COOKIE = secureCookie ? "__Host-sid" : "sid";

function cookieOptions() {
  return {
    httpOnly: true,
    secure: secureCookie,
    sameSite: "lax" as const,
    path: "/",
    // Das Cookie lebt länger als die Sitzung; gültig ist, was in der Datenbank steht.
    maxAge: 180 * 24 * 60 * 60,
  };
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** Legt eine Sitzung an und setzt das Cookie. Nur in Server Actions und Route Handlern aufrufbar. */
export async function startSession(userId: string, userAgent: string): Promise<void> {
  const secret = newSecret();
  const now = Date.now();
  db.insert(schema.sessions)
    .values({
      id: newId(),
      tokenHash: hashSecret(secret),
      userId,
      userAgent: userAgent.slice(0, 300),
      createdAt: now,
      lastUsedAt: now,
      expiresAt: now + SESSION_TTL_MS,
    })
    .run();
  (await cookies()).set(SESSION_COOKIE, secret, cookieOptions());
}

export type ActiveSession = { sessionId: string; userId: string };

/** Liest das Cookie und sucht die gültige Sitzung dazu. Schreibt kein Cookie (in jedem Kontext erlaubt). */
export async function readSession(): Promise<ActiveSession | null> {
  const secret = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!secret || secret.length > 200) return null;
  const now = Date.now();
  const row = db
    .select({
      id: schema.sessions.id,
      userId: schema.sessions.userId,
      lastUsedAt: schema.sessions.lastUsedAt,
      expiresAt: schema.sessions.expiresAt,
    })
    .from(schema.sessions)
    .where(eq(schema.sessions.tokenHash, hashSecret(secret)))
    .get();
  if (!row) return null;
  if (row.expiresAt <= now) {
    db.delete(schema.sessions).where(eq(schema.sessions.id, row.id)).run();
    return null;
  }
  if (now - row.lastUsedAt > TOUCH_INTERVAL_MS) {
    db.update(schema.sessions)
      .set({ lastUsedAt: now, expiresAt: now + SESSION_TTL_MS })
      .where(eq(schema.sessions.id, row.id))
      .run();
  }
  return { sessionId: row.id, userId: row.userId };
}

/** Beendet die aktuelle Sitzung und löscht das Cookie. */
export async function endSession(): Promise<void> {
  const store = await cookies();
  const secret = store.get(SESSION_COOKIE)?.value;
  if (secret) db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hashSecret(secret))).run();
  // Nicht `store.delete()`: das löschende Cookie braucht dieselben Angaben wie das gesetzte.
  // Ein Cookie mit dem Vorsatz `__Host-` nimmt der Browser nur mit `Secure` und `Path=/` an –
  // auch zum Löschen. Sonst bliebe es nach dem Abmelden bis zu 180 Tage im Browser liegen.
  store.set(SESSION_COOKIE, "", { ...cookieOptions(), maxAge: 0, expires: new Date(0) });
}

export function revokeSession(userId: string, sessionId: string): void {
  db.delete(schema.sessions)
    .where(and(eq(schema.sessions.id, sessionId), eq(schema.sessions.userId, userId)))
    .run();
}

/** Beendet alle Sitzungen eines Kontos, auf Wunsch bis auf eine (z. B. die aktuelle). */
export function revokeAllSessions(userId: string, exceptSessionId?: string): void {
  db.delete(schema.sessions)
    .where(
      exceptSessionId
        ? and(eq(schema.sessions.userId, userId), ne(schema.sessions.id, exceptSessionId))
        : eq(schema.sessions.userId, userId),
    )
    .run();
}

/* ─────────────────────────────── Abgemeldet durch eine Sperre ─────────────────────────────── */

/**
 * Wird ein Konto gesperrt, enden seine Sitzungen sofort. Der Browser des Mitglieds merkt davon
 * nur, dass er abgemeldet ist. Damit die Anmeldeseite sagen kann, warum, bleibt je Sitzung ein
 * Vermerk: der Hash ihres Cookies (nie der Wert selbst) in `auth_tokens`, Art "suspended_session".
 * Der Vermerk gewährt nichts; die Hausarbeit löscht ihn, wenn er abgelaufen ist.
 */
const SUSPENSION_MARK = "suspended_session" as const;

/** Beendet alle Sitzungen eines Kontos, das gesperrt wird, und vermerkt, welche Browser das betrifft. */
export function endSessionsBySuspension(userId: string, now = Date.now()): void {
  db.transaction((tx) => {
    const open = tx.select({ tokenHash: schema.sessions.tokenHash }).from(schema.sessions).where(eq(schema.sessions.userId, userId)).all();
    for (const { tokenHash } of open) {
      tx.insert(schema.authTokens)
        .values({ id: newId(), userId, type: SUSPENSION_MARK, tokenHash, createdAt: now, expiresAt: now + SESSION_TTL_MS })
        .onConflictDoNothing()
        .run();
    }
    tx.delete(schema.sessions).where(eq(schema.sessions.userId, userId)).run();
  });
}

/** Die Sperre ist aufgehoben: die Vermerke dazu gehen. */
export function forgetSuspensionMarks(userId: string): void {
  db.delete(schema.authTokens)
    .where(and(eq(schema.authTokens.userId, userId), eq(schema.authTokens.type, SUSPENSION_MARK)))
    .run();
}

/**
 * Gehörte dieser Cookie-Wert zu einer Sitzung, die eine Sperre beendet hat – und gilt die Sperre
 * noch? Das erfährt nur, wer den geheimen Wert der Sitzung besitzt, also der Browser des Mitglieds.
 */
export function wasEndedBySuspension(secret: string, now = Date.now()): boolean {
  if (!secret || secret.length > 200) return false;
  const row = db
    .select({ status: schema.users.status })
    .from(schema.authTokens)
    .innerJoin(schema.users, eq(schema.users.id, schema.authTokens.userId))
    .where(and(eq(schema.authTokens.tokenHash, hashSecret(secret)), eq(schema.authTokens.type, SUSPENSION_MARK), gt(schema.authTokens.expiresAt, now)))
    .get();
  return row?.status === "suspended";
}

/** Dasselbe für die laufende Anfrage: liest das Cookie, schreibt nichts. */
export async function signedOutBySuspension(): Promise<boolean> {
  const secret = (await cookies()).get(SESSION_COOKIE)?.value;
  return secret ? wasEndedBySuspension(secret) : false;
}

/** Die laufenden Sitzungen eines Kontos, zuletzt benutzte zuerst. Abgelaufene gehören nicht dazu. */
export function listSessions(userId: string, now = Date.now()) {
  return db
    .select({
      id: schema.sessions.id,
      userAgent: schema.sessions.userAgent,
      createdAt: schema.sessions.createdAt,
      lastUsedAt: schema.sessions.lastUsedAt,
    })
    .from(schema.sessions)
    .where(and(eq(schema.sessions.userId, userId), gt(schema.sessions.expiresAt, now)))
    .orderBy(schema.sessions.lastUsedAt)
    .all()
    .reverse();
}

export function deleteExpiredSessions(now = Date.now()): void {
  db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, now)).run();
}
