import "server-only";

import { type Env, env } from "@/lib/env";

/**
 * Was an der Einrichtung der Plattform fehlt – in ganzen Sätzen für den Betreiber. Die Sätze
 * stehen beim Start des Servers im Protokoll (`src/instrumentation.ts`) und oben im Bereich der
 * Moderation (/admin). Nichts davon gehört in öffentliche Antworten wie /api/health.
 *
 * Neue Prüfungen kommen als weitere Zeile dazu. `config` gibt es für die Tests.
 */
export function configurationWarnings(config: Env = env): string[] {
  const production = config.NODE_ENV === "production";
  const warnings: string[] = [];
  if (production && !config.APP_ORIGIN) {
    warnings.push("APP_ORIGIN fehlt: Ohne die öffentliche Adresse der Plattform entstehen keine Links, deshalb werden keine E-Mails versendet (Adresse bestätigen, Passwort zurücksetzen).");
  }
  if (production && !config.SMTP_URL) {
    warnings.push(
      config.MAIL_LOG_LINKS === "1"
        ? "SMTP_URL fehlt und MAIL_LOG_LINKS ist eingeschaltet: E-Mails werden nicht versendet, sondern samt Adresse und Link in das Protokoll des Servers geschrieben. Das ist nur für Tests gedacht."
        : "SMTP_URL fehlt: E-Mails werden nicht versendet. Mitglieder können ihre Adresse nicht bestätigen und ihr Passwort nicht zurücksetzen; nur Nachrichten an Adressen aus ADMIN_EMAILS stehen im Protokoll des Servers.",
    );
  }
  if (config.SMTP_URL && !config.MAIL_FROM) {
    warnings.push("MAIL_FROM fehlt: E-Mails gehen mit dem Absender „no-reply@localhost“ hinaus, den die meisten Mailserver ablehnen.");
  }
  if (production && config.ADMIN_EMAILS.length === 0) {
    warnings.push("ADMIN_EMAILS ist leer: Niemand hat Moderationsrechte, Meldungen bleiben unbearbeitet.");
  }
  return warnings;
}
