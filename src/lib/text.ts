/**
 * Hilfen für Text, die im Browser und auf dem Server gleich arbeiten müssen
 * (z. B. das Zählen der Zeichen einer Thinkle).
 */

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("de", { granularity: "grapheme" }) : null;

/** Zählt sichtbare Zeichen, sodass ein Emoji oder ein Buchstabe mit Akzent als eines zählt. */
export function countChars(text: string): number {
  if (!segmenter) return Array.from(text).length;
  return Array.from(segmenter.segment(text)).length;
}

/* ─────────────────────────────── Aufräumen ─────────────────────────────── */

/**
 * Zeichen, die in keinem Text und keinem Namen etwas zu suchen haben:
 * – Steuerzeichen (alles außer Tabulator und Zeilenumbruch),
 * – Richtungszeichen (U+200E/F, U+202A–202E, U+2066–2069, U+061C): sie drehen die Anzeige um,
 *   aus „nitsuA adA“ wird „Ada Austin“. Buchstaben von rechts nach links brauchen sie nicht.
 * – unsichtbare Füllzeichen (U+00AD, U+115F, U+1160, U+180E, U+200B, U+2060–206F, U+2800,
 *   U+3164, U+FEFF, U+FFA0 …): mit ihnen entstehen leere Namen und leere Thinkles,
 * – was XML 1.0 verbietet (U+FFFE, U+FFFF, einzelne Surrogate): ein solches Zeichen im Titel
 *   eines Essays macht den ganzen Feed unlesbar.
 * Die breitenlosen Verbinder U+200C und U+200D stehen hier NICHT: sie halten Emoji-Folgen
 * zusammen und werden in einigen Schriften gebraucht. Was mit ihnen geschieht, steht in `sanitize`.
 */
const UNWANTED =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff9-\ufffb\ufffe\uffff\ud800-\udfff\u{1d159}\u{1d173}-\u{1d17a}]/gu;

/**
 * So viele Akzente und andere aufgesetzte Zeichen darf ein Buchstabe tragen. Echte Schriften
 * kommen mit weniger aus; ohne Grenze zählt ein Buchstabe mit 3 000 Akzenten als ein Zeichen.
 */
const MAX_MARKS = 6;
const TOO_MANY_MARKS = new RegExp(`(\\p{M}{${MAX_MARKS}})\\p{M}+`, "gu");

/** Entfernt Leerzeichen und Tabulatoren am Ende jeder Zeile – in einem Durchgang, ohne Zurücksetzen. */
function trimLineEnds(text: string): string {
  if (!text.includes(" \n") && !text.includes("\t\n")) return text;
  let result = "";
  let start = 0;
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
    let end = index;
    while (end > start && (text.charCodeAt(end - 1) === 32 || text.charCodeAt(end - 1) === 9)) end--;
    result += `${text.slice(start, end)}\n`;
    start = index + 1;
  }
  return result + text.slice(start);
}

/**
 * Der gemeinsame Reiniger für Texte und Namen. Jeder Schritt läuft in einem Durchgang über den
 * Text (kein Ausdruck mit verschachtelter Wiederholung): auch sehr lange Eingaben halten den
 * Server nicht auf.
 */
function sanitize(input: string, kind: "text" | "name"): string {
  const clean = input
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(UNWANTED, "")
    .replace(TOO_MANY_MARKS, "$1");

  if (kind === "name") {
    // Ein Name ist eine Zeile und braucht keine Verbinder.
    return clean.replace(/[\u200c\u200d]/g, "").replace(/\s+/g, " ").trim();
  }

  return trimLineEnds(
    clean
      // Verbinder bleiben nur einzeln und zwischen zwei Zeichen stehen (Emoji-Folgen, Persisch, Hindi).
      .replace(/[\u200c\u200d]{2,}/g, "")
      .replace(/(^|\s)[\u200c\u200d]/g, "$1")
      .replace(/[\u200c\u200d](?=\s|$)/g, ""),
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Bringt eingegebenen Text in eine saubere Form: einheitliche Zeilenumbrüche, keine Steuer-,
 * Richtungs- und Füllzeichen, keine Leerzeichen am Zeilenende, höchstens eine Leerzeile
 * hintereinander.
 */
export function cleanText(input: string): string {
  return sanitize(input, "text");
}

/** Dasselbe für Namen (Anzeigename): eine Zeile, einfache Leerzeichen, keine unsichtbaren Zeichen. */
export function cleanName(input: string): string {
  return sanitize(input, "name");
}

/**
 * Steht in dem (gereinigten) Text etwas, das man sieht? Leerzeichen, aufgesetzte Zeichen ohne
 * Buchstaben und Formatzeichen zählen nicht – ein Emoji oder „?“ schon.
 */
export function hasVisibleText(text: string): boolean {
  return /[^\s\p{Z}\p{M}\p{Cc}\p{Cf}\p{Cs}]/u.test(text);
}

/** Enthält der Text mindestens einen Buchstaben oder eine Ziffer (gleich welcher Schrift)? */
export function hasLetterOrDigit(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

/** Einzeiliger Text (Titel, Beschreibungen von Aufnahmen): Umbrüche werden zu Leerzeichen. */
export function cleanLine(input: string): string {
  return cleanText(input).replace(/\s+/g, " ");
}

/** Kürzt an einer Wortgrenze und hängt „…“ an. */
export function excerpt(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (countChars(flat) <= max) return flat;
  const cut = Array.from(flat).slice(0, max).join("");
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:–-]+$/, "")} …`;
}

export function countWords(text: string): number {
  const words = text.trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return words ? words.length : 0;
}

/** Lesezeit bei ruhigem Lesen (220 Wörter pro Minute), mindestens eine Minute. */
export function readingMinutes(wordCount: number): number {
  return Math.max(1, Math.round(wordCount / 220));
}

/** „Über das Zögern – und warum“ → „ueber-das-zoegern-und-warum“ */
export function slugify(input: string, maxLength = 80): string {
  const slug = input
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, maxLength).replace(/-+$/, "");
}

/** Anfangsbuchstaben für Profilbilder ohne Foto: „Helene Brandt“ → „HB“. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = Array.from(parts[0]!)[0] ?? "";
  const last = parts.length > 1 ? (Array.from(parts[parts.length - 1]!)[0] ?? "") : "";
  return (first + last).toUpperCase();
}

const SENTENCE_END = new Set([".", ",", ";", ":", "!", "?", "»", "…"]);

function countOf(text: string, char: string): number {
  let count = 0;
  for (let index = text.indexOf(char); index !== -1; index = text.indexOf(char, index + 1)) count++;
  return count;
}

/**
 * Satzzeichen am Ende gehören zum Satz, nicht zur Adresse. Eine schließende Klammer nur dann,
 * wenn ihr in der Adresse keine öffnende gegenübersteht: „(siehe https://example.org/a)“ endet
 * vor der Klammer, „https://de.wikipedia.org/wiki/Zeit_(Philosophie)“ behält sie.
 */
function trimUrlEnd(url: string): string {
  let end = url.length;
  // Wie viele schließende Klammern mehr als öffnende die Adresse hat – nur die dürfen weg.
  const surplus: Record<string, number> = {
    ")": countOf(url, ")") - countOf(url, "("),
    "]": countOf(url, "]") - countOf(url, "["),
  };
  while (end > 0) {
    const last = url[end - 1]!;
    if (SENTENCE_END.has(last)) end--;
    else if ((last === ")" || last === "]") && surplus[last]! > 0) {
      surplus[last]!--;
      end--;
    } else break;
  }
  return url.slice(0, end);
}

export type TextPart = { type: "text" | "link"; value: string };

/** Zerlegt Text in normale Abschnitte und Internetadressen, damit Links anklickbar werden. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const pattern = /https?:\/\/[^\s<>"„“”]+/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const url = trimUrlEnd(match[0]);
    const start = match.index ?? 0;
    if (start > last) parts.push({ type: "text", value: text.slice(last, start) });
    parts.push({ type: "link", value: url });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ type: "text", value: text.slice(last) });
  return parts;
}
