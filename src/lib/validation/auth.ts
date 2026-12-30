import { z } from "zod";

import "@/lib/zod-config";

import { limits, site } from "@/config/site";
import { cleanName, hasLetterOrDigit } from "@/lib/text";

/**
 * Der Name der Plattform in Kleinbuchstaben, nur Buchstaben und Ziffern – so, wie er in einem Benutzernamen
 * oder Passwort stünde. Er kommt aus `site.name`: Wer die Plattform umbenennt, ändert nur dort etwas.
 */
const PLATFORM_WORD = site.name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** „köpfe“ → „koepfe“, „weiß“ → „weiss“: so schreibt man Umlaute, wo es keine gibt (Benutzername). */
function transliterate(word: string): string {
  return word.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
}

/** Ohne Umlautpunkte und Akzente: „köpfe“ → „kopfe“, „café“ → „cafe“. */
function plain(word: string): string {
  return word
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "");
}

/**
 * Alle Schreibweisen des Namens der Plattform, die jemand tippen könnte: mit Umlaut („denkwerkköpfe“), umschrieben
 * („denkwerkkoepfe“) und ohne Punkte („denkwerkkopfe“). Bei einem Namen aus einem Wort ohne Umlaut ist es eine.
 */
const PLATFORM_SPELLINGS = [...new Set([PLATFORM_WORD, plain(transliterate(PLATFORM_WORD)), plain(PLATFORM_WORD)])].filter((word) => word.length > 0);

/** Namen, die als Benutzername nicht vergeben werden (Routen, Rollen, Verwechslungsgefahr). */
const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "moderation", "moderator", "team", "support", "hilfe", "system", "root",
  "ki", "agent", "kiagent", ...PLATFORM_SPELLINGS, "api", "media", "essay", "essays", "themen", "thema", "koepfe",
  "suche", "neu", "schreiben", "entwuerfe", "bibliothek", "mitteilungen", "einstellungen", "anmelden",
  "registrieren", "abmelden", "impressum", "datenschutz", "richtlinien", "ueber", "willkommen", "null",
  "undefined", "me", "ich", "du",
]);

/**
 * Wörter, mit denen sich jemand als die Plattform ausgeben könnte. Die Liste ist bewusst kurz,
 * damit echte Namen durchgehen; der Name der Plattform kommt aus `site.name`.
 */
const OFFICIAL_WORDS = ["moderation", "moderator", "admin", ...PLATFORM_SPELLINGS];

/** Buchstaben und Ziffern eines Wortes: „mod-eration“ → „moderation“. */
function lettersOf(word: string): string {
  return word.replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Klingt der Anzeigename nach Moderation, Verwaltung, der Plattform selbst oder einem KI-Agenten?
 * Verglichen wird nach NFKC und in Kleinbuchstaben, Wort für Wort und auch ohne Akzente: „Thinkle Moderation“,
 * „Ｍｏｄｅｒａｔｉｏｎ“, „Admin-Team“ und „KI-Agent“ fallen darunter, „Konrad Minkowski“ und
 * „Niki Agentur“ nicht.
 *
 * Der Name der Plattform kann aus mehreren Wörtern bestehen („Denk Werk Köpfe“): Darum zählt er auch über
 * Wortgrenzen hinweg – überall, wo im Namen ein Wort beginnt und die folgenden Buchstaben ihn ergeben
 * („Team Denk Werk Köpfe“, „Denk-Werk-Koepfe Support“). Mitten in einem Wort beginnt er nie: „Ruth Inkle“ bleibt möglich.
 */
export function soundsOfficial(name: string): boolean {
  const normalized = name.normalize("NFKC").toLowerCase();
  if (/(^|[^\p{L}\p{N}])ki[^\p{L}\p{N}]*agent/u.test(normalized)) return true;
  const official = normalized.split(/\s+/).some((word) => {
    const letters = lettersOf(word);
    return OFFICIAL_WORDS.some((entry) => letters.includes(entry) || plain(letters).includes(entry));
  });
  if (official) return true;
  const pieces = normalized.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return pieces.some((_, start) => {
    const rest = pieces.slice(start).join("");
    return PLATFORM_SPELLINGS.some((spelling) => rest.startsWith(spelling) || plain(rest).startsWith(spelling));
  });
}

/** Benutzernamen, die so beginnen, sehen nach einem Konto der Plattform aus („admin_“, „moderation1“). */
const OFFICIAL_USERNAME_STARTS = [...OFFICIAL_WORDS.map(lettersOf), "kiagent"].filter((word) => word.length > 0);

/**
 * Beginnt der Benutzername wie ein Konto der Plattform? Gesperrt ist,
 * – was im ersten Wort mit einem der Wörter anfängt („admin_“, „admin2“, „moderation1“, „moderator_x“) und
 * – was es über Unterstriche hinweg buchstabiert, allein oder nur mit Ziffern dahinter („ad_min“, „ki_agent“,
 *   „ad_min_team“, „ad_min1“; ein Name der Plattform aus mehreren Wörtern: „denk_werk_koepfe_fan“).
 * Echte Namen, die erst zusammengeschoben so beginnen, bleiben frei: „admi_nguyen“ (Admi Nguyen), „ad_minh“,
 * „thin_kleber“, „moderato_rossi“ – früher fielen die Unterstriche vor dem Vergleich weg, und der Vorschlag
 * für solche Namen blieb leer.
 */
function startsOfficial(username: string): boolean {
  const words = username.split("_").filter((word) => word.length > 0);
  let spelled = "";
  return words.some((word, index) => {
    spelled += word;
    return OFFICIAL_USERNAME_STARTS.some((official) => (index === 0 ? word.startsWith(official) : spelled.startsWith(official) && /^\d*$/.test(spelled.slice(official.length))));
  });
}

export const usernamePattern = /^[a-z0-9_]+$/;

const USERNAME_TAKEN = "Dieser Benutzername ist nicht verfügbar.";

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(limits.usernameMin, `Mindestens ${limits.usernameMin} Zeichen.`)
  .max(limits.usernameMax, `Höchstens ${limits.usernameMax} Zeichen.`)
  .regex(usernamePattern, "Nur Kleinbuchstaben, Ziffern und Unterstrich.")
  .refine((value) => /[a-z0-9]/.test(value), "Mindestens ein Buchstabe oder eine Ziffer.")
  .refine((value) => !RESERVED_USERNAMES.has(value) && !startsOfficial(value), USERNAME_TAKEN);

/** So viel wird höchstens angesehen; alles darüber ist kein Name mehr. */
const DISPLAY_NAME_RAW_MAX = 200;

/**
 * Anzeigename: wird zuerst gereinigt (unsichtbare Zeichen, Richtungszeichen, mehrfache
 * Leerzeichen), dann geprüft. Die Länge wird VOR dem Reinigen begrenzt, damit niemand den
 * Server mit einem riesigen Feld beschäftigt.
 */
export const displayNameSchema = z
  .string()
  .max(DISPLAY_NAME_RAW_MAX, `Höchstens ${limits.displayNameChars} Zeichen.`)
  .transform(cleanName)
  .pipe(
    z
      .string()
      .min(2, "Mindestens 2 Zeichen.")
      .max(limits.displayNameChars, `Höchstens ${limits.displayNameChars} Zeichen.`)
      .refine((value) => !/[<>]/.test(value), "Bitte ohne Sonderzeichen wie < und >.")
      .refine((value) => hasLetterOrDigit(value), "Dein Name braucht mindestens einen Buchstaben oder eine Ziffer.")
      .refine((value) => !soundsOfficial(value), "Dieser Name ist der Plattform vorbehalten. Bitte wähle einen anderen."),
  );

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
  "welcome12345", "password12", "passw0rd123", "changeme123", "geheim12345", "fussball123",
]);

/**
 * Der Name der Plattform, allein oder mit angehängten Ziffern – aus `site.name`, nie fest eingetragen. Verglichen
 * wird ohne Leer- und Sonderzeichen und in jeder Schreibweise: „denk werk köpfe12345“, „Denk-Werk-Koepfe 123456“.
 */
function isPlatformPassword(lower: string): boolean {
  const letters = lettersOf(lower.normalize("NFKC"));
  return PLATFORM_SPELLINGS.some((spelling) => [letters, plain(letters)].some((entry) => entry.startsWith(spelling) && /^[0-9]*$/.test(entry.slice(spelling.length))));
}

function looksTrivial(password: string): boolean {
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return true;
  if (isPlatformPassword(lower)) return true;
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
