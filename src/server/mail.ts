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

/**
 * Liest die Adresse eines Mailservers (`smtp://benutzer:passwort@rechner:587`). Gibt `null` zurück,
 * wenn sie sich nicht eindeutig lesen lässt – fast immer, weil im Passwort ein Sonderzeichen nicht
 * kodiert ist: Mit „#“, „/“ oder „?“ endet für jeden Leser der Teil mit Rechnername und Anschluss,
 * und ein Rest mit „@“ dahinter ist dann der abgeschnittene Schluss der Zugangsdaten.
 *
 * Eine solche Adresse geht nie an nodemailer: Node schriebe sie sonst samt Passwort ins Protokoll
 * (Warnung DEP0170), oder die Nachricht ginge an einen Rechner, der nach dem Benutzernamen heißt.
 */
export function parseSmtpUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "smtp:" && url.protocol !== "smtps:") return null;
  if (!url.hostname || url.hash || url.pathname.includes("@") || url.search.includes("@")) return null;
  return url;
}

/** Der eingetragene Mailserver – nur, wenn sich SMTP_URL lesen lässt (sonst gilt er als nicht eingerichtet). */
function smtpServer(): URL | null {
  return env.SMTP_URL ? parseSmtpUrl(env.SMTP_URL) : null;
}

export function mailIsConfigured(): boolean {
  return smtpServer() !== null;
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
  return Boolean(env.APP_ORIGIN) && (mailIsConfigured() || env.MAIL_LOG_LINKS === "1");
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
  return isProduction && !mailIsConfigured() && Boolean(env.APP_ORIGIN) && env.MAIL_LOG_LINKS !== "1" && env.ADMIN_EMAILS.length > 0;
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

/**
 * Merkt und protokolliert, woran der Versand gescheitert ist – ohne E-Mail-Adressen: Lehnt der
 * Mailserver einen Empfänger ab, nennt er ihn in seiner Antwort („550 <jana@example.org>: User
 * unknown“). Die Adresse eines Mitglieds gehört weder ins Protokoll noch auf die Seite /admin.
 */
function noteFailure(error: unknown): void {
  const message = (error instanceof Error ? error.message : String(error)).replace(/<?[^\s<>@]+@[^\s<>@]+>?/g, "<Adresse>").slice(0, 300);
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
  const server = smtpServer();
  if (!server) {
    const complete = !isProduction || env.MAIL_LOG_LINKS === "1" || env.ADMIN_EMAILS.includes(mail.to.toLowerCase());
    if (!complete) return skipMail(env.SMTP_URL ? "SMTP_URL lässt sich nicht lesen" : "SMTP_URL fehlt", "warn");
    console.info(`\n[E-Mail nicht versendet – kein SMTP eingerichtet]\nAn: ${mail.to}\nBetreff: ${mail.subject}\n\n${mail.text}\n`);
    return "logged";
  }
  try {
    store.transport ??= createTransport({
      url: server.href,
      // Zeitlimits: ohne sie wartet nodemailer bis zu zehn Minuten auf einen stummen Mailserver.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      // Anschluss 587 heißt „erst verbinden, dann verschlüsseln“ (STARTTLS). Im Betrieb besteht die Plattform
      // dort darauf: Sonst gingen Zugangsdaten und Links offen hinaus, sobald jemand dem Server das Angebot
      // unterschlägt. Andere Anschlüsse (ein Mailfänger auf dem eigenen Rechner) bleiben, wie sie sind.
      requireTLS: isProduction && server.protocol === "smtp:" && (server.port === "587" || server.port === "") ? true : undefined,
    });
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
