import "server-only";

import { addressLines } from "@/components/text/operator";
import { type Env, env } from "@/lib/env";
import { parseSmtpUrl } from "@/server/mail";
import { ffmpegKnown } from "@/server/media/ffmpeg";

/** Stand der Programme, die der Server braucht: `false` = fehlt, `null` = noch nicht geprüft. */
export type ToolState = { ffmpeg: boolean | null };

/**
 * Welche Programme auf dem Server fehlen – das steht nicht in der Datei .env, sondern ist eine
 * Frage der Installation. Geprüft wird mit `ffmpegAvailable()`; hier steht nur das Ergebnis.
 */
export function toolWarnings(tools: ToolState = { ffmpeg: ffmpegKnown() }): string[] {
  const warnings: string[] = [];
  if (tools.ffmpeg === false) {
    warnings.push(
      "ffmpeg fehlt oder ist unvollständig: Audio- und Videoaufnahmen werden nicht angenommen. Auf dem Server müssen die Programme ffmpeg und ffprobe installiert sein (im Docker-Paket sind sie enthalten); ein Neustart ist danach nicht nötig.",
    );
  }
  return warnings;
}

/**
 * Was an der Einrichtung der Plattform fehlt – in ganzen Sätzen für den Betreiber. Die Sätze
 * stehen beim Start des Servers im Protokoll (`src/instrumentation.ts`) und oben im Bereich der
 * Moderation (/admin). Nichts davon gehört in öffentliche Antworten wie /api/health.
 *
 * Neue Prüfungen kommen als weitere Zeile dazu. `config` und `tools` gibt es für die Tests.
 */
export function configurationWarnings(config: Env = env, tools?: ToolState): string[] {
  const production = config.NODE_ENV === "production";
  const warnings: string[] = [];
  if (production && !config.APP_ORIGIN) {
    warnings.push("APP_ORIGIN fehlt: Ohne die öffentliche Adresse der Plattform entstehen keine Links, deshalb werden keine E-Mails versendet (Adresse bestätigen, Passwort zurücksetzen).");
  }
  if (config.DOMAIN && !/^[\p{L}\p{N}.-]+$/u.test(config.DOMAIN)) {
    // Caddy liest DOMAIN als Adresse seiner Seite. Mit einem Schrägstrich am Ende liefert es nur noch „/“
    // aus – alles andere bleibt leer, und auf Deutsch sagt es sonst niemand. Mit „https://“ davor entsteht
    // eine APP_ORIGIN, die nicht zur Adresse im Browser passt.
    warnings.push(
      `DOMAIN lautet „${config.DOMAIN}“: Dort gehört nur der Name hin, ohne „https://“ und ohne Schrägstrich, zum Beispiel thinkle.example. So bleiben Seiten leer oder ungestaltet, die Plattform nimmt keine Aufnahmen an, oder Links in E-Mails führen ins Leere.`,
    );
  } else if (config.APP_ORIGIN && /^https?:\/\/https?(:\d+)?$/.test(config.APP_ORIGIN)) {
    // Ohne DOMAIN in der Umgebung (ein älteres compose.yaml): compose.yaml bildet die Adresse aus „https://“
    // und DOMAIN. Steht in DOMAIN schon ein „https://“, liest sich das Ergebnis als Adresse eines Rechners
    // namens „https“.
    warnings.push(
      `APP_ORIGIN lautet „${config.APP_ORIGIN}“: Vermutlich steht in DOMAIN die ganze Adresse. DOMAIN ist nur der Name ohne „https://“, zum Beispiel thinkle.example. So nimmt die Plattform keine Aufnahmen an, und Links in E-Mails führen ins Leere.`,
    );
  }
  if (production && !config.SMTP_URL) {
    warnings.push(
      config.MAIL_LOG_LINKS === "1"
        ? "SMTP_URL fehlt und MAIL_LOG_LINKS ist eingeschaltet: E-Mails werden nicht versendet, sondern samt Adresse und Link in das Protokoll des Servers geschrieben. Das ist nur für Tests gedacht."
        : "SMTP_URL fehlt: E-Mails werden nicht versendet. Mitglieder können ihre Adresse nicht bestätigen und ihr Passwort nicht zurücksetzen; nur Nachrichten an Adressen aus ADMIN_EMAILS stehen im Protokoll des Servers.",
    );
  }
  if (config.SMTP_URL && !parseSmtpUrl(config.SMTP_URL)) {
    // Die Adresse selbst steht hier nicht: sie enthält das Passwort.
    warnings.push(
      "SMTP_URL lässt sich nicht lesen: E-Mails werden nicht versendet. Die Adresse beginnt mit smtp:// oder smtps:// und nennt den Mailserver; Sonderzeichen in Benutzername und Passwort müssen kodiert sein (# als %23, / als %2F, ? als %3F, @ als %40).",
    );
  }
  if (config.SMTP_URL && !config.MAIL_FROM) {
    warnings.push("MAIL_FROM fehlt: E-Mails gehen mit dem Absender „no-reply@localhost“ hinaus, den die meisten Mailserver ablehnen.");
  }
  if (production && config.ADMIN_EMAILS.length === 0) {
    warnings.push("ADMIN_EMAILS ist leer: Niemand hat Moderationsrechte, Meldungen bleiben unbearbeitet.");
  }
  if (production) {
    // Dieselbe Prüfung wie auf den Seiten selbst (`getOperator()`).
    const missing = [
      ...(config.LEGAL_NAME ? [] : ["LEGAL_NAME"]),
      ...(addressLines(config.LEGAL_ADDRESS).length > 0 ? [] : ["LEGAL_ADDRESS"]),
      ...(config.LEGAL_EMAIL ? [] : ["LEGAL_EMAIL"]),
    ];
    if (missing.length > 0) {
      const names = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} und ${missing.at(-1)}`;
      warnings.push(
        `${names} ${missing.length === 1 ? "fehlt" : "fehlen"}: Unter /impressum und /datenschutz steht, dass der Betreiber seine Angaben noch nicht vollständig eingetragen hat. Eine öffentliche Plattform braucht dort Name, Anschrift und E-Mail-Adresse.`,
      );
    }
  }
  warnings.push(...toolWarnings(tools));
  return warnings;
}

/**
 * Beendet den Serverprozess, wenn im Betrieb eine Arbeit beim Start endgültig gescheitert ist
 * (`register()` in `src/instrumentation.ts`). Beim Entwickeln und in Tests geschieht nichts: dort
 * steht der Fehler in der Konsole. Steht hier und nicht in `instrumentation.ts`, weil Next.js jene
 * Datei auch für die Edge-Laufzeit übersetzt, die `process.exit` nicht kennt.
 */
export function stopAfterFailedStart(): void {
  if (env.NODE_ENV === "production") process.exit(1);
}
