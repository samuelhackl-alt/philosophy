import "server-only";

import { createTransport, type Transporter } from "nodemailer";

import { site } from "@/config/site";
import { env, isProduction } from "@/lib/env";

export type Mail = { to: string; subject: string; text: string };

/**
 * Was mit einer Nachricht geschehen ist: dem Mailserver übergeben ("queued" – ob sie ankommt,
 * zeigt sich erst danach), vollständig in die Konsole geschrieben ("logged") oder gar nicht
 * zugestellt ("skipped").
 */
export type MailOutcome = "queued" | "logged" | "skipped";

export type MailFailure = { at: number; message: string };

type Store = { transport?: Transporter; lastByRecipient: Map<string, Mail>; lastFailure?: MailFailure };
const globalStore = globalThis as typeof globalThis & { __thinkleMail?: Store };
const store: Store = (globalStore.__thinkleMail ??= { lastByRecipient: new Map<string, Mail>() });

export function mailIsConfigured(): boolean {
  return Boolean(env.SMTP_URL);
}

/**
 * Kann die Plattform gerade E-Mails zustellen? Im Betrieb braucht es dafür SMTP_URL und APP_ORIGIN
 * (ohne die öffentliche Adresse entsteht kein Link, siehe `mailOrigin`). Beim Entwickeln zählt
 * auch die Konsole: dort zeigt die Oberfläche den Link direkt an. Dasselbe gilt für Tests gegen
 * das fertige Paket (MAIL_LOG_LINKS=1): sie lesen jede Nachricht aus dem Protokoll.
 *
 * Danach richtet sich, was die Oberfläche über E-Mails sagt – sie behauptet nie, eine Nachricht
 * sei unterwegs, wenn keine verschickt werden kann.
 */
export function mailCanBeSent(): boolean {
  if (!isProduction) return true;
  return Boolean(env.APP_ORIGIN) && (Boolean(env.SMTP_URL) || env.MAIL_LOG_LINKS === "1");
}

/** Der Satz für Mitglieder, wenn im Betrieb keine E-Mail verschickt werden kann. */
export const MAIL_NOT_SET_UP = "Der E-Mail-Versand ist auf dieser Plattform noch nicht eingerichtet.";

/**
 * Im Betrieb ohne SMTP stehen nur Nachrichten an die Adressen aus ADMIN_EMAILS im Protokoll (siehe
 * `sendMail`). Auf diesem Weg richtet der Betreiber die Plattform ein, bevor der Versand läuft:
 * das eigene Konto bestätigen, notfalls das Passwort zurücksetzen. Die Oberfläche lässt die
 * Formulare dafür stehen und sagt allen dasselbe.
 */
export function mailIsLoggedForModeration(): boolean {
  return isProduction && !env.SMTP_URL && Boolean(env.APP_ORIGIN) && env.MAIL_LOG_LINKS !== "1" && env.ADMIN_EMAILS.length > 0;
}

/** Der Satz dazu – er hängt nicht vom Konto ab und verrät deshalb nichts darüber, wen es gibt. */
export const MAIL_LOGGED_FOR_MODERATION = "Gehört die Adresse zur Moderation, schreibt der Server den Link in sein Protokoll.";

/** Hält fest, dass eine Nachricht nicht verschickt wird – eine Zeile ohne Adresse und ohne Link. */
export function skipMail(reason: string, level: "error" | "warn" = "error"): "skipped" {
  const line = JSON.stringify({ level, msg: "mail.skipped", reason });
  if (level === "error") console.error(line);
  else console.warn(line);
  return "skipped";
}

function noteFailure(error: unknown): void {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
  store.lastFailure = { at: Date.now(), message };
  console.error(JSON.stringify({ level: "error", msg: "mail.failed", message }));
}

/** Wann der Versand zuletzt gescheitert ist – oder null, wenn die letzte Nachricht durchging. */
export function lastMailFailure(): MailFailure | null {
  return store.lastFailure ?? null;
}

/**
 * Verschickt eine E-Mail über SMTP (SMTP_URL, MAIL_FROM) und sagt, was damit geschehen ist.
 *
 * Auf den Mailserver wird nicht gewartet: Die Nachricht wird ihm übergeben, die Antwort an das
 * Mitglied geht sofort hinaus. So dauert „Passwort vergessen“ mit und ohne Konto gleich lang, und
 * ein Mailserver, der nicht antwortet, hält keine Registrierung auf. Ein Fehler beim Versand wird
 * protokolliert und gemerkt (`lastMailFailure`).
 *
 * Ohne SMTP steht die Nachricht beim Entwickeln in der Konsole, damit Links erreichbar bleiben.
 * Im Betrieb gehört ein solcher Link nicht ins Protokoll – außer für Adressen aus ADMIN_EMAILS
 * (das erste Konto der Moderation muss sich bestätigen lassen, bevor SMTP eingerichtet ist) und
 * mit MAIL_LOG_LINKS=1 (nur für Tests).
 */
export async function sendMail(mail: Mail): Promise<MailOutcome> {
  if (!isProduction) store.lastByRecipient.set(mail.to, mail);
  if (!env.SMTP_URL) {
    const complete = !isProduction || env.MAIL_LOG_LINKS === "1" || env.ADMIN_EMAILS.includes(mail.to.toLowerCase());
    if (!complete) return skipMail("SMTP_URL fehlt", "warn");
    console.info(`\n[E-Mail nicht versendet – kein SMTP eingerichtet]\nAn: ${mail.to}\nBetreff: ${mail.subject}\n\n${mail.text}\n`);
    return "logged";
  }
  try {
    // Zeitlimits: ohne sie wartet nodemailer bis zu zehn Minuten auf einen stummen Mailserver.
    store.transport ??= createTransport({ url: env.SMTP_URL, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000 });
    void store.transport
      .sendMail({
        from: env.MAIL_FROM ?? `${site.name} <no-reply@localhost>`,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
      })
      .then(() => {
        store.lastFailure = undefined;
      }, noteFailure);
    return "queued";
  } catch (error) {
    // Schon die Einstellung ist unbrauchbar (z. B. eine verschriebene SMTP_URL).
    noteFailure(error);
    return "skipped";
  }
}

/**
 * Nur außerhalb des Produktionsbetriebs: die zuletzt „verschickte“ Nachricht an eine Adresse.
 * Damit kann die Bestätigungsseite den Link direkt anzeigen, solange kein Versand eingerichtet ist.
 */
export function lastMailFor(recipient: string): Mail | undefined {
  if (isProduction || mailIsConfigured()) return undefined;
  return store.lastByRecipient.get(recipient);
}

export function firstLinkIn(text: string): string | undefined {
  return text.match(/https?:\/\/\S+/)?.[0];
}
