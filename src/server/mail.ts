import "server-only";

import { createTransport, type Transporter } from "nodemailer";

import { site } from "@/config/site";
import { env, isProduction } from "@/lib/env";

export type Mail = { to: string; subject: string; text: string };

type Store = { transport?: Transporter; lastByRecipient: Map<string, Mail> };
const globalStore = globalThis as typeof globalThis & { __thinkleMail?: Store };
const store: Store = (globalStore.__thinkleMail ??= { lastByRecipient: new Map<string, Mail>() });

export function mailIsConfigured(): boolean {
  return Boolean(env.SMTP_URL);
}

/**
 * Verschickt eine E-Mail über SMTP (SMTP_URL, MAIL_FROM). Ist kein Versand eingerichtet, wird die
 * Nachricht in die Server-Konsole geschrieben, damit Links beim Ausprobieren erreichbar bleiben.
 * Fehler beim Versand brechen den Vorgang nicht ab: sie werden protokolliert.
 */
export async function sendMail(mail: Mail): Promise<void> {
  if (!isProduction) store.lastByRecipient.set(mail.to, mail);
  if (!env.SMTP_URL) {
    console.info(`\n[E-Mail nicht versendet – kein SMTP eingerichtet]\nAn: ${mail.to}\nBetreff: ${mail.subject}\n\n${mail.text}\n`);
    return;
  }
  try {
    store.transport ??= createTransport(env.SMTP_URL);
    await store.transport.sendMail({
      from: env.MAIL_FROM ?? `${site.name} <no-reply@localhost>`,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
    });
  } catch (error) {
    console.error(JSON.stringify({ level: "error", msg: "mail.failed", message: error instanceof Error ? error.message : String(error) }));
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
