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

/**
 * Bringt eingegebenen Text in eine saubere Form: einheitliche Zeilenumbrüche, keine
 * Steuerzeichen, keine Leerzeichen am Zeilenende, höchstens eine Leerzeile hintereinander.
 */
export function cleanText(input: string): string {
  return input
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u2028\u2029\ufeff]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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

export type TextPart = { type: "text" | "link"; value: string };

/** Zerlegt Text in normale Abschnitte und Internetadressen, damit Links anklickbar werden. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const pattern = /https?:\/\/[^\s<>"„“”]+/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    let url = match[0];
    // Satzzeichen am Ende gehören zum Satz, nicht zur Adresse.
    const trailing = url.match(/[.,;:!?)\]»…]+$/)?.[0] ?? "";
    if (trailing) url = url.slice(0, -trailing.length);
    const start = match.index ?? 0;
    if (start > last) parts.push({ type: "text", value: text.slice(last, start) });
    parts.push({ type: "link", value: url });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ type: "text", value: text.slice(last) });
  return parts;
}
