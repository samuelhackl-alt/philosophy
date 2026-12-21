import { z } from "zod";

import "@/lib/zod-config";

import { limits } from "@/config/site";

/** Namen, die als Benutzername nicht vergeben werden (Routen, Rollen, Verwechslungsgefahr). */
const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "moderation", "moderator", "team", "support", "hilfe", "system", "root",
  "ki", "agent", "kiagent", "thinkle", "api", "media", "essay", "essays", "themen", "thema", "koepfe",
  "suche", "neu", "schreiben", "entwuerfe", "bibliothek", "mitteilungen", "einstellungen", "anmelden",
  "registrieren", "abmelden", "impressum", "datenschutz", "richtlinien", "ueber", "willkommen", "null",
  "undefined", "me", "ich", "du",
]);

export const usernamePattern = /^[a-z0-9_]+$/;

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(limits.usernameMin, `Mindestens ${limits.usernameMin} Zeichen.`)
  .max(limits.usernameMax, `Höchstens ${limits.usernameMax} Zeichen.`)
  .regex(usernamePattern, "Nur Kleinbuchstaben, Ziffern und Unterstrich.")
  .refine((value) => !RESERVED_USERNAMES.has(value), "Dieser Benutzername ist nicht verfügbar.");

export const displayNameSchema = z
  .string()
  .trim()
  .min(2, "Mindestens 2 Zeichen.")
  .max(limits.displayNameChars, `Höchstens ${limits.displayNameChars} Zeichen.`)
  .refine((value) => !/[\u0000-\u001f\u007f<>]/.test(value), "Bitte ohne Sonderzeichen wie < und >.");

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Bitte gib deine E-Mail-Adresse ein.")
  .max(254, "Diese E-Mail-Adresse ist zu lang.")
  .pipe(z.email("Das sieht nicht nach einer E-Mail-Adresse aus."));

/** Häufige Passwörter mit mindestens zehn Zeichen. Kürzere scheitern schon an der Länge. */
const COMMON_PASSWORDS = new Set([
  "1234567890", "12345678910", "123456789a", "0123456789", "0987654321", "1q2w3e4r5t", "1qaz2wsx3edc",
  "qwertyuiop", "qwertzuiop", "qwerty12345", "qwertz12345", "qwerty123456", "password123", "password1234",
  "passwort123", "passwort1234", "passwort12345", "iloveyou123", "ichliebedich", "hallohallo", "hallo12345",
  "willkommen1", "willkommen123", "administrator", "basketball", "superman123", "sonnenschein", "schatzi1234",
  "abcdefghij", "abcdefghijk", "abcd123456", "1111111111", "0000000000", "aaaaaaaaaa", "letmein12345",
  "welcome12345", "password12", "passw0rd123", "thinkle12345", "changeme123", "geheim12345", "fussball123",
]);

function looksTrivial(password: string): boolean {
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return true;
  if (/^(.)\1+$/.test(lower)) return true; // ein einziges Zeichen, wiederholt
  if (/^(..?.?)\1+$/.test(lower)) return true; // kurzes Muster, wiederholt ("abcabcabcabc")
  return false;
}

export const passwordSchema = z
  .string()
  .min(limits.passwordMin, `Mindestens ${limits.passwordMin} Zeichen.`)
  .max(limits.passwordMax, `Höchstens ${limits.passwordMax} Zeichen.`)
  .refine((value) => !looksTrivial(value), "Dieses Passwort ist zu leicht zu erraten.");

export const registerSchema = z
  .object({
    displayName: displayNameSchema,
    username: usernameSchema,
    email: emailSchema,
    password: passwordSchema,
    consent: z.literal("on", "Bitte stimme den Richtlinien und der Datenschutzerklärung zu."),
  })
  .superRefine((value, ctx) => {
    const password = value.password.toLowerCase();
    const forbidden = [value.email, value.email.split("@")[0] ?? "", value.username, value.displayName.toLowerCase()];
    if (forbidden.some((entry) => entry.length >= 3 && password === entry)) {
      ctx.addIssue({ code: "custom", path: ["password"], message: "Das Passwort darf nicht dein Name oder deine E-Mail-Adresse sein." });
    }
  });

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Bitte gib deine E-Mail-Adresse oder deinen Benutzernamen ein.").max(254),
  password: z.string().min(1, "Bitte gib dein Passwort ein.").max(limits.passwordMax),
});

export const requestResetSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema,
});

export const changePasswordSchema = z.object({
  current: z.string().min(1, "Bitte gib dein aktuelles Passwort ein.").max(limits.passwordMax),
  password: passwordSchema,
});

/** Macht aus einem Anzeigenamen einen Vorschlag für den Benutzernamen: „Jörg Weiß“ → „joerg_weiss“. */
export function usernameFromName(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, limits.usernameMax);
  return base.length >= limits.usernameMin ? base : "";
}
