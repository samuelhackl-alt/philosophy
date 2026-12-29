import "server-only";

import { eq, inArray, or } from "drizzle-orm";

import { site } from "@/config/site";
import { db, schema } from "@/db";
import { env, isProduction } from "@/lib/env";
import { newId } from "@/lib/ids";
import { usernameFromName, usernameSchema } from "@/lib/validation/auth";
import { type MailOutcome, sendMail, skipMail } from "@/server/mail";
import { removeMediaFiles } from "@/server/media/files";
import { RATE, clearRateLimit, rateLimit, refundRateLimit } from "@/server/rate-limit";
import { unindexPostsOfAuthor } from "@/server/search/indexer";

import { hashPassword, needsRehash, verifyAgainstNothing, verifyPassword } from "./password";
import { revokeAllSessions } from "./session";
import { consumeAuthToken, createAuthToken, peekAuthToken, revokeAuthTokens } from "./tokens";

const { users } = schema;

/* ─────────────────────────────── Registrieren ─────────────────────────────── */

export type RegisterInput = { displayName: string; username: string; email: string; password: string };
export type RegisterResult =
  | { ok: true; userId: string }
  | { ok: false; field: "email" | "username"; message: string };

/** `origin`: Adresse für den Link in der Bestätigungs-E-Mail (`mailOrigin()`); ohne sie wird keine verschickt. */
export async function registerAccount(input: RegisterInput, origin: string | undefined): Promise<RegisterResult> {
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

/** „@Jana“, „jana“ und „Jana@Example.org“ meinen dasselbe wie die gespeicherte Schreibweise. */
function normalizeIdentifier(identifier: string): string {
  return identifier.trim().toLowerCase().replace(/^@/, "");
}

function findByIdentifier(identifier: string) {
  const key = normalizeIdentifier(identifier);
  return db
    .select()
    .from(users)
    .where(key.includes("@") ? eq(users.email, key) : eq(users.username, key))
    .get();
}

/**
 * Prüft E-Mail-Adresse oder Benutzername und Passwort. Bei Fehlern gibt es keinen Hinweis darauf,
 * ob es das Konto gibt; auch die Antwortzeit ist in beiden Fällen gleich.
 */
export async function authenticate(identifier: string, password: string): Promise<AuthResult> {
  const user = findByIdentifier(identifier);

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

export type SignInResult =
  | AuthResult
  /** `client-limit`: dieses Gerät muss warten; `account-limit`: für diese Kennung gab es insgesamt zu viele Fehlversuche. */
  | { ok: false; reason: "client-limit" | "account-limit"; retryAfterSeconds: number };

/**
 * Anmeldung mit den Grenzen gegen das Erraten von Passwörtern. `client` ist die Kennung des
 * anfragenden Geräts (`clientKey()`).
 *
 *  (a) Fehlversuche je Konto und Gerät: ist die Grenze erreicht, wird für dieses Gerät gar nicht
 *      mehr geprüft – auch nicht das richtige Passwort. Andere Geräte berührt das nicht: niemand
 *      kann ein Mitglied aussperren, indem er falsche Passwörter für dessen Namen eingibt.
 *  (b) Fehlversuche je Konto über alle Geräte: eine hohe Obergrenze gegen verteiltes Raten. Wer
 *      davon betroffen ist, kommt über „Passwort vergessen“ wieder hinein.
 *  (c) Versuche je Gerät über alle Konten.
 *
 * (a) und (b) werden zweimal gezählt – und nur eine der beiden Zählungen darf man sehen:
 *
 *  - Unter dem EINGETIPPTEN Text, gleich ob es dazu ein Konto gibt. Nur aus diesen Zählern (und
 *    aus (c)) entsteht die Meldung „Zu viele Versuche“. Sie hängt damit allein an dem, was die
 *    anfragende Person selbst eingegeben hat.
 *  - Unter dem KONTO: Benutzername und E-Mail-Adresse zählen dort zusammen, damit niemand über
 *    beide Schreibweisen doppelt so oft raten kann. Diese Zähler wirken still: Sind sie voll, wird
 *    das Passwort nicht geprüft, der Server rechnet so lange wie bei einer Prüfung und antwortet
 *    wie bei einem falschen Passwort. Eine sichtbare Meldung verriete sonst, welche
 *    E-Mail-Adresse zu einem öffentlichen Benutzernamen gehört (acht Fehlversuche über den Namen,
 *    dann antwortete nur die zugehörige Adresse mit „Zu viele Versuche“).
 *
 * Gezählt wird vor der Prüfung und nach einer gelungenen Anmeldung zurückgenommen: so zählen am
 * Ende nur Fehlversuche, und viele gleichzeitige Anfragen kommen trotzdem nicht an der Grenze vorbei.
 */
export async function signIn(identifier: string, password: string, client: string): Promise<SignInResult> {
  const perClient = rateLimit(`login:geraet:${client}`, RATE.loginPerClient.limit, RATE.loginPerClient.windowMs);
  if (!perClient.ok) return { ok: false, reason: "client-limit", retryAfterSeconds: perClient.retryAfterSeconds };

  // Sichtbar: die Zähler der eingetippten Kennung – für jede Eingabe gleich geführt, mit oder ohne Konto.
  const typed = loginCounters(`text:${normalizeIdentifier(identifier)}`, client);
  const typedPair = rateLimit(typed.pair, RATE.loginPerAccountAndClient.limit, RATE.loginPerAccountAndClient.windowMs);
  if (!typedPair.ok) return { ok: false, reason: "client-limit", retryAfterSeconds: typedPair.retryAfterSeconds };
  const typedAccount = rateLimit(typed.account, RATE.loginPerAccount.limit, RATE.loginPerAccount.windowMs);
  if (!typedAccount.ok) {
    // Dieser Versuch wurde nicht geprüft: er soll dem Gerät nicht als Fehlversuch angerechnet werden.
    refundRateLimit(typed.pair);
    return { ok: false, reason: "account-limit", retryAfterSeconds: typedAccount.retryAfterSeconds };
  }

  // Still: die Zähler des Kontos, zu dem die Kennung gehört.
  const user = findByIdentifier(identifier);
  const own = user ? loginCounters(`id:${user.id}`, client) : null;
  if (own) {
    const ownPair = rateLimit(own.pair, RATE.loginPerAccountAndClient.limit, RATE.loginPerAccountAndClient.windowMs);
    const ownAccount = ownPair.ok ? rateLimit(own.account, RATE.loginPerAccount.limit, RATE.loginPerAccount.windowMs) : ownPair;
    if (!ownAccount.ok) {
      // Die Obergrenze des Kontos soll dem Gerät nicht als eigener Fehlversuch für dieses Konto zählen.
      if (ownPair.ok) refundRateLimit(own.pair);
      await verifyAgainstNothing(password);
      return { ok: false, reason: "invalid" };
    }
  }

  const result = await authenticate(identifier, password);
  if (result.ok && user && own) {
    // Für dieses Gerät beginnt das Konto wieder bei null – unter beiden Schreibweisen.
    clearRateLimit(own.pair);
    clearRateLimit(loginCounters(`text:${user.username}`, client).pair);
    clearRateLimit(loginCounters(`text:${user.email}`, client).pair);
    refundRateLimit(own.account);
    refundRateLimit(typed.account);
  }
  return result;
}

function loginCounters(subject: string, client: string): { pair: string; account: string } {
  return { pair: `login:konto-geraet:${JSON.stringify([subject, client])}`, account: `login:konto:${subject}` };
}

/**
 * Moderationsrechte folgen der Einstellung ADMIN_EMAILS – aber nur für bestätigte Adressen, damit
 * sich niemand mit einer fremden Adresse registrieren und Rechte erhalten kann.
 *
 * Bekommt ein Konto dabei Moderationsrechte, enden alle seine anderen Sitzungen (`keepSessionId`
 * bleibt): Rechte gelten nur für Sitzungen, die danach begonnen haben oder die Bestätigung selbst
 * ausgelöst haben.
 */
export function syncRole(userId: string, keepSessionId?: string): void {
  const user = db
    .select({ email: users.email, emailVerifiedAt: users.emailVerifiedAt, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!user) return;
  const shouldBeAdmin = user.emailVerifiedAt !== null && env.ADMIN_EMAILS.includes(user.email);
  const role = shouldBeAdmin ? "admin" : "member";
  if (role === user.role) return;
  db.update(users).set({ role }).where(eq(users.id, userId)).run();
  if (role === "admin") revokeAllSessions(userId, keepSessionId);
}

/**
 * Gleicht einmal beim Start des Servers alle Konten mit ADMIN_EMAILS ab (die Einstellung ändert
 * sich nur mit einem Neustart). `users.role` bleibt die Quelle für jede einzelne Anfrage.
 *
 * - Im Betrieb verliert jedes Konto die Moderationsrechte, dessen Adresse nicht mehr eingetragen
 *   oder nicht bestätigt ist; seine Sitzungen enden. So entzieht der Betreiber Rechte: Adresse
 *   aus ADMIN_EMAILS entfernen, Server neu starten.
 * - Konten mit eingetragener, bestätigter Adresse bekommen die Rechte (und melden sich neu an).
 * - Außerhalb des Betriebs wird nur hochgestuft: ein mit `scripts/dev-session.ts --admin`
 *   angelegtes Konto der Moderation übersteht so den Neustart des Entwicklungsservers.
 *
 * Die Transaktion beginnt sofort schreibend (`immediate`): Schreibt gerade ein anderer Prozess,
 * wartet SQLite dann die eingestellte Frist ab (`busy_timeout`). Eine Transaktion, die lesend
 * beginnt und erst danach schreiben will, scheitert an derselben Sperre ohne zu warten.
 */
export function syncAllRoles(options: { demote: boolean } = { demote: isProduction }): { promoted: number; demoted: number } {
  const listed = env.ADMIN_EMAILS;
  return db.transaction((tx) => {
    const candidates = tx
      .select({ id: users.id, email: users.email, emailVerifiedAt: users.emailVerifiedAt, role: users.role })
      .from(users)
      .where(listed.length > 0 ? or(eq(users.role, "admin"), inArray(users.email, listed)) : eq(users.role, "admin"))
      .all();
    let promoted = 0;
    let demoted = 0;
    for (const user of candidates) {
      const shouldBeAdmin = user.emailVerifiedAt !== null && listed.includes(user.email);
      if (shouldBeAdmin === (user.role === "admin")) continue;
      if (!shouldBeAdmin && !options.demote) continue;
      tx.update(users).set({ role: shouldBeAdmin ? "admin" : "member" }).where(eq(users.id, user.id)).run();
      tx.delete(schema.sessions).where(eq(schema.sessions.userId, user.id)).run();
      if (shouldBeAdmin) promoted += 1;
      else demoted += 1;
    }
    return { promoted, demoted };
  }, { behavior: "immediate" });
}

/* ─────────────────────────────── E-Mail bestätigen ─────────────────────────────── */

/**
 * Schickt den Bestätigungslink. Die Adresse ist noch nicht bestätigt – sie kann einem Fremden
 * gehören. Deshalb steht in dieser Nachricht nichts, was das Mitglied frei wählen kann (kein
 * Anzeigename): nur der Benutzername, der aus a–z, 0–9 und _ besteht und keinen Link ergibt.
 *
 * `origin` kommt aus `mailOrigin()`. Fehlt es (Betrieb ohne APP_ORIGIN), wird nichts verschickt.
 */
export async function sendVerificationMail(userId: string, origin: string | undefined): Promise<MailOutcome> {
  const user = db
    .select({ email: users.email, username: users.username, emailVerifiedAt: users.emailVerifiedAt, isDemo: users.isDemo })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!user || user.emailVerifiedAt !== null || user.isDemo) return "skipped";
  if (!origin) return skipMail("APP_ORIGIN fehlt");
  const secret = createAuthToken(userId, "verify_email");
  return sendMail({
    to: user.email,
    subject: `Bitte bestätige deine E-Mail-Adresse – ${site.name}`,
    text: [
      "Hallo,",
      "",
      `mit dieser E-Mail-Adresse wurde bei ${site.name} das Konto @${user.username} erstellt. Bitte bestätige die Adresse über diesen Link:`,
      "",
      `${origin}/email-bestaetigen/${secret}`,
      "",
      "Der Link gilt drei Tage. Zum Bestätigen musst du mit diesem Konto angemeldet sein. Wenn du dich nicht registriert hast, kannst du diese Nachricht ignorieren.",
    ].join("\n"),
  });
}

export type VerifyEmailResult = "confirmed" | "wrong-account" | "invalid";

/**
 * Bestätigt die E-Mail-Adresse – aber nur, wenn die Anfrage aus einer Sitzung genau des Kontos
 * kommt, zu dem der Link gehört (`session`: wer gerade angemeldet ist, sonst null).
 *
 * Der Link allein genügt nicht: Sonst könnte sich jemand mit einer fremden Adresse registrieren
 * und der Inhaber des Postfachs bestätigte mit einem Klick ein Konto, dessen Passwort und laufende
 * Sitzung ein anderer hat – bei einer Adresse aus ADMIN_EMAILS samt Moderationsrechten. Bei
 * `wrong-account` bleibt der Link gültig. Wem das Postfach gehört, der aber das Passwort nicht
 * kennt, nimmt „Passwort vergessen“: das bestätigt die Adresse und beendet alle Sitzungen.
 */
export function verifyEmail(secret: string, session: { userId: string; sessionId?: string } | null): VerifyEmailResult {
  const pending = peekAuthToken(secret, "verify_email");
  if (!pending) return "invalid";
  if (!session || session.userId !== pending.userId) return "wrong-account";
  const token = consumeAuthToken(secret, "verify_email");
  if (!token) return "invalid";
  db.update(users).set({ emailVerifiedAt: Date.now(), updatedAt: Date.now() }).where(eq(users.id, token.userId)).run();
  syncRole(token.userId, session.sessionId);
  return "confirmed";
}

/* ─────────────────────────────── Passwort ─────────────────────────────── */

/**
 * Verschickt einen Link zum Zurücksetzen, wenn es zu der Adresse ein Konto gibt. Der Aufrufer
 * antwortet in jedem Fall gleich – auch gleich schnell: auf den Mailserver wird nicht gewartet
 * (siehe `sendMail`).
 *
 * `origin` kommt aus `mailOrigin()`. Fehlt es (Betrieb ohne APP_ORIGIN), wird nichts verschickt.
 */
export async function requestPasswordReset(email: string, origin: string | undefined): Promise<void> {
  const user = db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      emailVerifiedAt: users.emailVerifiedAt,
      status: users.status,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(eq(users.email, email))
    .get();
  if (!user || user.status !== "active" || user.passwordHash === "!") return;
  if (!origin) {
    skipMail("APP_ORIGIN fehlt");
    return;
  }
  const secret = createAuthToken(user.id, "reset_password");
  await sendMail({
    to: user.email,
    subject: `Passwort zurücksetzen – ${site.name}`,
    text: [
      // Der Anzeigename ist frei gewählt. An eine unbestätigte Adresse geht er nicht hinaus.
      user.emailVerifiedAt !== null ? `Hallo ${user.displayName},` : "Hallo,",
      "",
      "über diesen Link kannst du ein neues Passwort festlegen:",
      "",
      `${origin}/passwort-zuruecksetzen/${secret}`,
      "",
      "Der Link gilt 60 Minuten und nur einmal. Wenn du das nicht angefordert hast, musst du nichts tun: Dein Passwort bleibt unverändert.",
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
  // Kein anderer Link zum Zurücksetzen bleibt gültig, und jedes Gerät muss sich neu anmelden.
  revokeAuthTokens(token.userId, "reset_password");
  revokeAllSessions(token.userId);
  syncRole(token.userId);
  return { ok: true, userId: token.userId };
}

export async function changePassword(userId: string, keepSessionId: string, current: string, next: string): Promise<boolean> {
  const user = db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).get();
  if (!user || !(await verifyPassword(user.passwordHash, current))) return false;
  db.update(users).set({ passwordHash: await hashPassword(next), updatedAt: Date.now() }).where(eq(users.id, userId)).run();
  // Ein früher angeforderter Link zum Zurücksetzen wäre sonst noch bis zu 60 Minuten ein Weg ins Konto.
  revokeAuthTokens(userId, "reset_password");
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

  db.transaction((tx) => {
    const ownPosts = tx.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.authorId, userId));
    // Zuerst der Suchindex: Nach dem Löschen wüsste niemand mehr, welche Zeilen dem Konto gehörten.
    unindexPostsOfAuthor(userId);
    // Meldungen ÜBER dieses Konto oder seine Beiträge haben kein Ziel mehr.
    tx.delete(schema.reports).where(or(eq(schema.reports.targetId, userId), inArray(schema.reports.targetId, ownPosts))).run();
    tx.delete(users).where(eq(users.id, userId)).run();
  });

  await removeMediaFiles(files.flatMap((file) => [file.storageKey, file.posterKey]));
}
