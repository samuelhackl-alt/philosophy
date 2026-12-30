import "server-only";

import path from "node:path";
import { z } from "zod";

/**
 * Einstellungen der Plattform aus Umgebungsvariablen (.env.local bzw. Server-Umgebung).
 * Immer `env` importieren statt `process.env` zu lesen. Geheimnisse stehen nie im Code.
 * Alle Variablen sind in .env.example beschrieben.
 */
const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? undefined : value))
  .optional();

/** Leere Angaben („AI_PROVIDER=“ in einer kopierten .env.example) zählen als nicht gesetzt. */
const emptyToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  /**
   * Nur im Docker-Paket: der Name, für den Caddy das Zertifikat holt und aus dem compose.yaml die
   * APP_ORIGIN bildet – so, wie er in .env steht. Die Plattform rechnet nicht damit; sie prüft nur,
   * ob er richtig geschrieben ist (`configurationWarnings()`).
   */
  DOMAIN: optionalText,
  /** Öffentliche Adresse, z. B. "https://thinkle.example". Für Links in E-Mails und die Herkunftsprüfung. */
  APP_ORIGIN: optionalText.transform((value, ctx) => {
    if (!value) return undefined;
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("protocol");
      return url.origin;
    } catch {
      ctx.addIssue({ code: "custom", message: "APP_ORIGIN muss eine http(s)-Adresse sein." });
      return z.NEVER;
    }
  }),
  /** Ordner für Datenbank und Aufnahmen. */
  DATA_DIR: optionalText.transform((value) => path.resolve(/* turbopackIgnore: true */ value ?? "./data")),
  /** Kommagetrennte E-Mail-Adressen, die Moderationsrechte bekommen. */
  ADMIN_EMAILS: optionalText.transform((value) =>
    (value ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  ),
  SMTP_URL: optionalText,
  MAIL_FROM: optionalText,
  /** "1" schreibt im Betrieb ohne SMTP jede E-Mail samt Link ins Protokoll (nur für Tests). */
  MAIL_LOG_LINKS: z.preprocess(emptyToUndefined, z.enum(["0", "1"]).optional()),
  ANTHROPIC_API_KEY: optionalText,
  AI_MODEL: optionalText,
  /** "mock" schaltet die KI-Agenten mit festen Beispielantworten ein (Tests, lokale Vorführung). */
  AI_PROVIDER: z.preprocess(emptyToUndefined, z.enum(["anthropic", "mock"]).optional()),
  LEGAL_NAME: optionalText,
  LEGAL_ADDRESS: optionalText,
  LEGAL_EMAIL: optionalText,
  /** "1" erlaubt das Sitzungs-Cookie ohne HTTPS im Produktionsmodus (nur für lokale Tests). */
  SESSION_COOKIE_INSECURE: z.preprocess(emptyToUndefined, z.enum(["0", "1"]).optional()),
});

export type Env = z.infer<typeof EnvSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Ungültige Umgebungsvariablen:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export const env: Env = parseEnv(process.env);

export const isProduction = env.NODE_ENV === "production";
