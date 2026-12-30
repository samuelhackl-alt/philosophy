"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";

import { isProduction } from "@/lib/env";
import { type FormState, fieldErrors, formText } from "@/lib/form-state";
import {
  loginSchema,
  registerSchema,
  requestResetSchema,
  resetPasswordSchema,
  usernameSchema,
} from "@/lib/validation/auth";
import {
  isUsernameAvailable,
  registerAccount,
  requestPasswordReset,
  resetPassword,
  sendVerificationMail,
  signIn,
  suggestUsername,
  verifyEmail,
} from "@/server/auth/accounts";
import { endSession, startSession } from "@/server/auth/session";
import { getViewer } from "@/server/auth/viewer";
import { MAIL_LOGGED_FOR_MODERATION, MAIL_NOT_SET_UP, firstLinkIn, lastMailFor, mailCanBeSent, mailIsConfigured, mailIsLoggedForModeration } from "@/server/mail";
import { getOwnProfile } from "@/server/people";
import { clearPresence } from "@/server/presence";
import { RATE, rateLimit, retryText } from "@/server/rate-limit";
import { clientKey, mailOrigin, safeNextPath, userAgent } from "@/server/request";

/** Antwort auf Formulare, die eine E-Mail auslösen. `devLink` gibt es nur ohne Mailversand und nie im Betrieb. */
export type MailFormState<Field extends string = string> = FormState<Field> & { devLink?: string };

/**
 * Solange kein Mailversand eingerichtet ist (lokales Ausprobieren), zeigt die Oberfläche den Link
 * direkt an. Im Betrieb gibt es das nie.
 */
function devLinkFor(email: string): string | undefined {
  if (isProduction || mailIsConfigured()) return undefined;
  const mail = lastMailFor(email);
  return mail ? firstLinkIn(mail.text) : undefined;
}

function tooMany(seconds: number): string {
  return `Zu viele Versuche. Bitte versuch es ${retryText(seconds)} noch einmal.`;
}

/**
 * Die Antwort, wenn im Betrieb keine E-Mail verschickt werden kann: nichts behaupten, was nicht
 * stimmt. Sie ist für alle gleich, egal um welches Konto es geht.
 */
function mailNotSetUp(): string {
  return mailIsLoggedForModeration() ? `${MAIL_NOT_SET_UP} ${MAIL_LOGGED_FOR_MODERATION}` : MAIL_NOT_SET_UP;
}

/* ─────────────────────────────── Anmelden und Abmelden ─────────────────────────────── */

/** Felder: `identifier` (E-Mail-Adresse oder Benutzername), `password`, `weiter` (Ziel nach dem Anmelden). */
export async function loginAction(
  _previous: FormState<"identifier" | "password">,
  formData: FormData,
): Promise<FormState<"identifier" | "password">> {
  const values = { identifier: formText(formData, "identifier").slice(0, 254) };
  const parsed = loginSchema.safeParse({ identifier: values.identifier, password: formText(formData, "password") });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), values };

  // Die Grenzen für Fehlversuche (je Gerät, je Konto und Gerät, je Konto) stehen in `signIn`.
  const result = await signIn(parsed.data.identifier, parsed.data.password, await clientKey());
  if (!result.ok) {
    const message =
      result.reason === "client-limit"
        ? tooMany(result.retryAfterSeconds)
        : result.reason === "account-limit"
          ? // Dieselbe Meldung, ob es das Konto gibt oder nicht. Das Zurücksetzen meldet gleich an.
            `Zu viele Versuche mit diesen Zugangsdaten. Bitte versuch es ${retryText(result.retryAfterSeconds)} noch einmal – oder leg über „Passwort vergessen“ ein neues Passwort fest, danach bist du angemeldet.`
          : result.reason === "suspended"
            ? "Dieses Konto ist gesperrt. Wenn du das für einen Irrtum hältst, wende dich an die Moderation."
            : "Die Zugangsdaten stimmen nicht. Bitte prüf E-Mail-Adresse oder Benutzername und Passwort.";
    return { ok: false, message, values };
  }

  await startSession(result.userId, await userAgent());
  redirect(safeNextPath(formText(formData, "weiter"), "/"));
}

export async function logoutAction(): Promise<void> {
  const viewer = await getViewer();
  await endSession();
  // Wer sich abmeldet, zählt sofort nicht mehr als „online“.
  if (viewer) clearPresence(viewer.id);
  redirect("/");
}

/* ─────────────────────────────── Konto erstellen ─────────────────────────────── */

type RegisterField = "displayName" | "username" | "email" | "password" | "consent";

/**
 * Felder: `displayName`, `username`, `email`, `password`, `consent` (Kästchen). Das unsichtbare
 * Feld `homepage` füllen nur automatische Programme aus; dann wird nichts angelegt.
 * Jede Ablehnung trägt in `values`, was im Formular stand – auch das Häkchen („on“ oder leer), nie das Passwort.
 */
export async function registerAction(_previous: FormState<RegisterField>, formData: FormData): Promise<FormState<RegisterField>> {
  const values = {
    displayName: formText(formData, "displayName").slice(0, 80),
    username: formText(formData, "username").trim().toLowerCase().replace(/^@/, "").slice(0, 40),
    email: formText(formData, "email").slice(0, 254),
    consent: formText(formData, "consent") === "on" ? "on" : "",
  };
  if (formText(formData, "homepage") !== "") {
    return { ok: false, message: "Das Konto konnte nicht erstellt werden. Bitte versuch es noch einmal.", values };
  }

  const parsed = registerSchema.safeParse({ ...values, password: formText(formData, "password") });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), values };

  const limit = rateLimit(`registrieren:${await clientKey()}`, RATE.registerPerClient.limit, RATE.registerPerClient.windowMs);
  if (!limit.ok) return { ok: false, message: tooMany(limit.retryAfterSeconds), values };

  const { displayName, username, email, password } = parsed.data;
  const result = await registerAccount({ displayName, username, email, password }, await mailOrigin());
  if (!result.ok) return { ok: false, errors: { [result.field]: result.message }, values };

  await startSession(result.userId, await userAgent());
  redirect("/willkommen");
}

/** Prüft live, ob ein Benutzername frei ist. */
export async function checkUsernameAction(username: string): Promise<{ available: boolean; message: string }> {
  const limit = rateLimit(`benutzername:${await clientKey()}`, RATE.usernameCheckPerClient.limit, RATE.usernameCheckPerClient.windowMs);
  if (!limit.ok) return { available: false, message: "" };
  const parsed = usernameSchema.safeParse(typeof username === "string" ? username.trim().toLowerCase() : "");
  if (!parsed.success) return { available: false, message: parsed.error.issues[0]?.message ?? "Dieser Benutzername geht leider nicht." };
  return isUsernameAvailable(parsed.data)
    ? { available: true, message: "Dieser Benutzername ist frei." }
    : { available: false, message: "Dieser Benutzername ist schon vergeben." };
}

/** Schlägt zu einem Anzeigenamen einen freien Benutzernamen vor („Helene Brandt“ → „helene_brandt“). */
export async function suggestUsernameAction(displayName: string): Promise<string> {
  const limit = rateLimit(`benutzername:${await clientKey()}`, RATE.usernameCheckPerClient.limit, RATE.usernameCheckPerClient.windowMs);
  if (!limit.ok || typeof displayName !== "string") return "";
  return suggestUsername(displayName.slice(0, 80));
}

/* ─────────────────────────────── E-Mail-Adresse bestätigen ─────────────────────────────── */

/**
 * Feld: `token` (aus dem Link in der E-Mail). Bestätigt wird nur aus einer Sitzung genau des
 * Kontos, zu dem der Link gehört. Sonst steht unter `errors.account`, was fehlt – „login“ (nicht
 * angemeldet) oder „switch“ (mit einem anderen Konto angemeldet) – und der Link bleibt gültig.
 */
export async function verifyEmailAction(_previous: FormState<"account">, formData: FormData): Promise<FormState<"account">> {
  const token = formText(formData, "token");
  const viewer = await getViewer();
  const result = token.length < 20 || token.length > 200 ? "invalid" : verifyEmail(token, viewer ? { userId: viewer.id, sessionId: viewer.sessionId } : null);
  if (result === "wrong-account") return { ok: false, errors: { account: viewer ? "switch" : "login" } };
  if (result === "invalid") {
    return { ok: false, message: "Dieser Link ist abgelaufen oder wurde schon benutzt. Du kannst dir in den Einstellungen einen neuen schicken lassen." };
  }
  return { ok: true, message: "Deine E-Mail-Adresse ist bestätigt." };
}

/** Schickt den Bestätigungslink noch einmal an das angemeldete Mitglied. */
export async function resendVerificationAction(): Promise<MailFormState> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, message: "Bitte melde dich zuerst an." };
  if (viewer.emailVerified) return { ok: true, message: "Deine E-Mail-Adresse ist schon bestätigt." };
  const limit = rateLimit(`bestaetigen:${viewer.id}`, RATE.verifyMailPerAccount.limit, RATE.verifyMailPerAccount.windowMs);
  if (!limit.ok) return { ok: false, message: tooMany(limit.retryAfterSeconds) };
  const outcome = await sendVerificationMail(viewer.id, await mailOrigin());
  // Im Betrieb ohne Mailversand nichts behaupten, was nicht stimmt – für alle dieselbe Auskunft.
  if (!mailCanBeSent()) return { ok: false, message: mailNotSetUp() };
  if (outcome === "skipped") return { ok: false, message: "Die E-Mail konnte gerade nicht verschickt werden. Bitte versuch es später noch einmal." };
  const email = getOwnProfile(viewer.id)?.email;
  return { ok: true, message: "Die E-Mail mit dem Bestätigungslink ist unterwegs.", devLink: email ? devLinkFor(email) : undefined };
}

/* ─────────────────────────────── Passwort vergessen ─────────────────────────────── */

/**
 * Feld: `email`. Die Antwort ist immer dieselbe, egal ob es das Konto gibt. Kann die Plattform im
 * Betrieb keine E-Mails verschicken, sagt sie das allen gleich (die Seite zeigt es schon vorher).
 */
export async function requestPasswordResetAction(_previous: MailFormState<"email">, formData: FormData): Promise<MailFormState<"email">> {
  const values = { email: formText(formData, "email").slice(0, 254) };
  const parsed = requestResetSchema.safeParse(values);
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), values };

  const perClient = rateLimit(`zuruecksetzen:geraet:${await clientKey()}`, RATE.passwordResetPerClient.limit, RATE.passwordResetPerClient.windowMs);
  if (!perClient.ok) return { ok: false, message: tooMany(perClient.retryAfterSeconds), values };
  const perAccount = rateLimit(`zuruecksetzen:konto:${parsed.data.email}`, RATE.passwordResetPerAccount.limit, RATE.passwordResetPerAccount.windowMs);
  // Auch bei erreichter Grenze dieselbe Antwort – sonst ließe sich ablesen, ob es das Konto gibt.
  if (perAccount.ok) {
    const { email } = parsed.data;
    const origin = await mailOrigin();
    // Im Betrieb entsteht der Link erst, nachdem die Antwort hinaus ist (`after`): Nur für ein vorhandenes
    // Konto wird ein Einmal-Wert gespeichert und eine Nachricht gebaut – rund eine Millisekunde, an der sich
    // sonst ablesen ließe, ob es das Konto gibt. Außerhalb des Betriebs bleibt es beim Warten: Die Oberfläche
    // zeigt den Link dort gleich an (`devLinkFor`).
    if (isProduction) after(() => requestPasswordReset(email, origin));
    else await requestPasswordReset(email, origin);
  }

  // Ohne Mailversand im Betrieb ist nichts unterwegs – das hängt nicht vom Konto ab und verrät nichts.
  if (!mailCanBeSent()) {
    // Steht der Link für die Moderation im Protokoll, sagt das die Seite schon über dem Formular: hier nur, was geschehen ist.
    return { ok: false, message: mailIsLoggedForModeration() ? "Es wurde keine E-Mail verschickt." : MAIL_NOT_SET_UP, values };
  }
  return {
    ok: true,
    message: "Wenn es zu dieser Adresse ein Konto gibt, ist eine E-Mail mit einem Link unterwegs. Er gilt 60 Minuten.",
    devLink: devLinkFor(parsed.data.email),
  };
}

/**
 * Felder: `token` (aus dem Link), `password`. Danach ist man angemeldet.
 * Geht es mit diesem Link nicht weiter (ungültig, abgelaufen, schon benutzt), steht die Meldung
 * zusätzlich unter `errors.token` – daran erkennt die Oberfläche, dass ein neuer Link nötig ist.
 */
export async function resetPasswordAction(_previous: FormState<"password" | "token">, formData: FormData): Promise<FormState<"password" | "token">> {
  const parsed = resetPasswordSchema.safeParse({ token: formText(formData, "token"), password: formText(formData, "password") });
  if (!parsed.success) {
    const errors = fieldErrors<"password" | "token">(parsed.error);
    if (errors.token) {
      const message = "Dieser Link ist ungültig. Fordere bitte einen neuen an.";
      return { ok: false, message, errors: { token: message } };
    }
    return { ok: false, errors: { password: errors.password } };
  }
  const limit = rateLimit(`zuruecksetzen:geraet:${await clientKey()}`, RATE.passwordResetPerClient.limit, RATE.passwordResetPerClient.windowMs);
  if (!limit.ok) return { ok: false, message: tooMany(limit.retryAfterSeconds) };

  const result = await resetPassword(parsed.data.token, parsed.data.password);
  if (!result.ok) {
    const message = "Dieser Link ist abgelaufen oder wurde schon benutzt. Fordere bitte einen neuen an.";
    return { ok: false, message, errors: { token: message } };
  }

  await startSession(result.userId, await userAgent());
  redirect("/");
}
