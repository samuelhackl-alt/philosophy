import "server-only";

import { eq, inArray, or } from "drizzle-orm";

import { site } from "@/config/site";
import { db, getSqlite, schema } from "@/db";
import { env } from "@/lib/env";
import { newId } from "@/lib/ids";
import { usernameFromName, usernameSchema } from "@/lib/validation/auth";
import { sendMail } from "@/server/mail";
import { removeMediaFiles } from "@/server/media/files";

import { hashPassword, needsRehash, verifyAgainstNothing, verifyPassword } from "./password";
import { revokeAllSessions } from "./session";
import { consumeAuthToken, createAuthToken } from "./tokens";

const { users } = schema;

/* ─────────────────────────────── Registrieren ─────────────────────────────── */

export type RegisterInput = { displayName: string; username: string; email: string; password: string };
export type RegisterResult =
  | { ok: true; userId: string }
  | { ok: false; field: "email" | "username"; message: string };

export async function registerAccount(input: RegisterInput, origin: string): Promise<RegisterResult> {
  const passwordHash = await hashPassword(input.password);
  const now = Date.now();
  const id = newId(16);

  const conflict = db.transaction((tx) => {
    const existing = tx
      .select({ email: users.email, username: users.username })
      .from(users)
      .where(or(eq(users.email, input.email), eq(users.username, input.username)))
      .all();
    if (existing.some((row) => row.email === input.email)) return "email" as const;
    if (existing.length > 0) return "username" as const;
    tx.insert(users)
      .values({
        id,
        email: input.email,
        username: input.username,
        displayName: input.displayName,
        passwordHash,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    return null;
  });

  if (conflict === "email") {
    return { ok: false, field: "email", message: "Mit dieser E-Mail-Adresse gibt es schon ein Konto. Du kannst dich anmelden oder das Passwort zurücksetzen." };
  }
  if (conflict === "username") {
    return { ok: false, field: "username", message: "Dieser Benutzername ist schon vergeben." };
  }

  await sendVerificationMail(id, origin);
  return { ok: true, userId: id };
}

export function isUsernameAvailable(username: string): boolean {
  if (!usernameSchema.safeParse(username).success) return false;
  return !db.select({ id: users.id }).from(users).where(eq(users.username, username)).get();
}

/** Freier Benutzername auf Grundlage des Anzeigenamens, z. B. „helene_brandt“ oder „helene_brandt2“. */
export function suggestUsername(displayName: string): string {
  const base = usernameFromName(displayName);
  if (!base) return "";
  if (isUsernameAvailable(base)) return base;
  for (let suffix = 2; suffix < 50; suffix++) {
    const candidate = `${base.slice(0, 21)}${suffix}`;
    if (isUsernameAvailable(candidate)) return candidate;
  }
  return "";
}

/* ─────────────────────────────── Anmelden ─────────────────────────────── */

export type AuthResult = { ok: true; userId: string } | { ok: false; reason: "invalid" | "suspended" };

/**
 * Prüft E-Mail-Adresse oder Benutzername und Passwort. Bei Fehlern gibt es keinen Hinweis darauf,
 * ob es das Konto gibt; auch die Antwortzeit ist in beiden Fällen gleich.
 */
export async function authenticate(identifier: string, password: string): Promise<AuthResult> {
  const key = identifier.trim().toLowerCase().replace(/^@/, "");
  const user = db
    .select()
    .from(users)
    .where(key.includes("@") ? eq(users.email, key) : eq(users.username, key))
    .get();

  if (!user || user.passwordHash === "!") {
    await verifyAgainstNothing(password);
    return { ok: false, reason: "invalid" };
  }
  if (!(await verifyPassword(user.passwordHash, password))) return { ok: false, reason: "invalid" };
  if (user.status !== "active") return { ok: false, reason: "suspended" };

  if (needsRehash(user.passwordHash)) {
    db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, user.id)).run();
  }
  syncRole(user.id);
  return { ok: true, userId: user.id };
}

/**
 * Moderationsrechte folgen der Einstellung ADMIN_EMAILS – aber nur für bestätigte Adressen, damit
 * sich niemand mit einer fremden Adresse registrieren und Rechte erhalten kann.
 */
export function syncRole(userId: string): void {
  const user = db
    .select({ email: users.email, emailVerifiedAt: users.emailVerifiedAt, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!user) return;
  const shouldBeAdmin = user.emailVerifiedAt !== null && env.ADMIN_EMAILS.includes(user.email);
  const role = shouldBeAdmin ? "admin" : "member";
  if (role !== user.role) db.update(users).set({ role }).where(eq(users.id, userId)).run();
}

/* ─────────────────────────────── E-Mail bestätigen ─────────────────────────────── */

export async function sendVerificationMail(userId: string, origin: string): Promise<void> {
  const user = db
    .select({ email: users.email, displayName: users.displayName, emailVerifiedAt: users.emailVerifiedAt, isDemo: users.isDemo })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!user || user.emailVerifiedAt !== null || user.isDemo) return;
  const secret = createAuthToken(userId, "verify_email");
  await sendMail({
    to: user.email,
    subject: `Bitte bestätige deine E-Mail-Adresse – ${site.name}`,
    text: [
      `Hallo ${user.displayName},`,
      "",
      `willkommen bei ${site.name}. Bitte bestätige deine E-Mail-Adresse über diesen Link:`,
      "",
      `${origin}/email-bestaetigen/${secret}`,
      "",
      "Der Link gilt drei Tage. Wenn du dich nicht registriert hast, kannst du diese Nachricht ignorieren.",
    ].join("\n"),
  });
}

export function verifyEmail(secret: string): boolean {
  const token = consumeAuthToken(secret, "verify_email");
  if (!token) return false;
  db.update(users).set({ emailVerifiedAt: Date.now(), updatedAt: Date.now() }).where(eq(users.id, token.userId)).run();
  syncRole(token.userId);
  return true;
}

/* ─────────────────────────────── Passwort ─────────────────────────────── */

/**
 * Verschickt einen Link zum Zurücksetzen, wenn es zu der Adresse ein Konto gibt. Der Aufrufer
 * antwortet in jedem Fall gleich.
 */
export async function requestPasswordReset(email: string, origin: string): Promise<void> {
  const user = db
    .select({ id: users.id, email: users.email, displayName: users.displayName, status: users.status, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email))
    .get();
  if (!user || user.status !== "active" || user.passwordHash === "!") return;
  const secret = createAuthToken(user.id, "reset_password");
  await sendMail({
    to: user.email,
    subject: `Passwort zurücksetzen – ${site.name}`,
    text: [
      `Hallo ${user.displayName},`,
      "",
      "über diesen Link kannst du ein neues Passwort festlegen:",
      "",
      `${origin}/passwort-zuruecksetzen/${secret}`,
      "",
      "Der Link gilt 60 Minuten und nur einmal. Wenn du das nicht angefordert hast, musst du nichts tun: dein Passwort bleibt unverändert.",
    ].join("\n"),
  });
}

/** Setzt mit einem gültigen Link ein neues Passwort und beendet alle Sitzungen des Kontos. */
export async function resetPassword(secret: string, password: string): Promise<{ ok: true; userId: string } | { ok: false }> {
  const passwordHash = await hashPassword(password);
  const token = consumeAuthToken(secret, "reset_password");
  if (!token) return { ok: false };
  const now = Date.now();
  const user = db.select({ emailVerifiedAt: users.emailVerifiedAt }).from(users).where(eq(users.id, token.userId)).get();
  db.update(users)
    // Wer den Link aus der E-Mail öffnet, hat damit auch die Adresse bestätigt.
    .set({ passwordHash, updatedAt: now, emailVerifiedAt: user?.emailVerifiedAt ?? now })
    .where(eq(users.id, token.userId))
    .run();
  revokeAllSessions(token.userId);
  syncRole(token.userId);
  return { ok: true, userId: token.userId };
}

export async function changePassword(userId: string, keepSessionId: string, current: string, next: string): Promise<boolean> {
  const user = db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).get();
  if (!user || !(await verifyPassword(user.passwordHash, current))) return false;
  db.update(users).set({ passwordHash: await hashPassword(next), updatedAt: Date.now() }).where(eq(users.id, userId)).run();
  revokeAllSessions(userId, keepSessionId);
  return true;
}

export async function passwordMatches(userId: string, password: string): Promise<boolean> {
  const user = db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).get();
  return Boolean(user) && (await verifyPassword(user!.passwordHash, password));
}

/* ─────────────────────────────── Konto löschen ─────────────────────────────── */

/**
 * Entfernt ein Konto mit allem, was es erstellt hat: Beiträge, Aufnahmen (auch die Dateien),
 * Resonanz, Folgen, Mitteilungen. Antworten anderer auf diese Beiträge bleiben bestehen.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const files = db
    .select({ storageKey: schema.media.storageKey, posterKey: schema.media.posterKey })
    .from(schema.media)
    .where(eq(schema.media.ownerId, userId))
    .all();

  const sqlite = getSqlite();
  db.transaction((tx) => {
    const ownPosts = tx.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.authorId, userId));
    sqlite.prepare("DELETE FROM posts_fts WHERE post_id IN (SELECT id FROM posts WHERE author_id = ?)").run(userId);
    // Meldungen ÜBER dieses Konto oder seine Beiträge haben kein Ziel mehr.
    tx.delete(schema.reports).where(or(eq(schema.reports.targetId, userId), inArray(schema.reports.targetId, ownPosts))).run();
    tx.delete(users).where(eq(users.id, userId)).run();
  });

  await removeMediaFiles(files.flatMap((file) => [file.storageKey, file.posterKey]));
}
