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

/**
 * Ein Turm aus aufgesetzten Zeichen, in dem einzelne Verbinder stehen dürfen: Ein Verbinder ist kein
 * Buchstabe und macht aus einem Turm nicht zwei.
 */
const TOO_MANY_MARKS_IN_PIECES = new RegExp(`(\\p{M}(?:[\\u200c\\u200d]?\\p{M}){${MAX_MARKS - 1}})(?:[\\u200c\\u200d]?\\p{M})+`, "gu");
const HAS_JOINER = /[\u200c\u200d]/;
const HAS_MARK_TOWER = new RegExp(`(?:\\p{M}[\\u200c\\u200d]?){${MAX_MARKS + 1}}`, "u");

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

/** Verbinder bleiben nur einzeln und zwischen zwei Zeichen stehen (Emoji-Folgen, Persisch, Hindi). */
function tidyJoiners(text: string): string {
  if (!HAS_JOINER.test(text)) return text;
  return text
    .replace(/[\u200c\u200d]{2,}/g, "")
    .replace(/(^|\s)[\u200c\u200d]/g, "$1")
    .replace(/[\u200c\u200d](?=\s|$)/g, "");
}

/**
 * Grenzen für ein einzelnes „Zeichen“ (eine Einheit des Segmenters, so zählt `countChars`): höchstens so
 * viele Code-Einheiten und darunter höchstens so viele Zeichen, die selbst Platz brauchen (alles außer
 * aufgesetzten Zeichen, Verbindern und den unsichtbaren Kennzeichen der Flaggen). Was es wirklich gibt, liegt
 * darunter: eine Familie aus vier Emoji mit Hauttönen hat 19 Einheiten und 8 breite Zeichen, die Flagge von
 * England 14 und 1, ein alter koreanischer Silbenblock höchstens 9 und 9, eine Ligatur aus fünf indischen
 * Konsonanten 9 und 5. Ohne Grenze zählt eine Kette aus 9 999 koreanischen Anlauten, aus Hauttönen oder aus
 * verbundenen Emoji als EIN Zeichen – und weil der Browser in einem Zeichen nicht umbricht, läuft die Zeile
 * aus Blase und Karte (zehn breite Zeichen passen auch am Telefon in jede Karte).
 */
const MAX_CLUSTER_UNITS = 30;
const MAX_CLUSTER_WIDE = 10;
const NOT_WIDE = /^[\p{M}\u200c\u200d\u{e0020}-\u{e007f}]$/u;

/**
 * Eine Einheit über den Grenzen hat mindestens so viele Nicht-ASCII-Einheiten am Stück (höchstens ihr
 * Grundzeichen ist ASCII). Gewöhnlicher deutscher oder englischer Text spart sich damit den Segmenter.
 */
const MAY_HOLD_LONG_CLUSTER = /[^\u0000-\u007f]{5}/;

/** Der Anfang einer Einheit, der in den Grenzen liegt: ganze Zeichen, kein Verbinder am Ende. */
function clusterHead(cluster: string): string {
  let end = 0;
  let wide = 0;
  for (const char of cluster) {
    if (end + char.length > MAX_CLUSTER_UNITS) break;
    if (!NOT_WIDE.test(char) && ++wide > MAX_CLUSTER_WIDE) break;
    end += char.length;
  }
  let head = cluster.slice(0, end);
  while (head.endsWith("\u200c") || head.endsWith("\u200d")) head = head.slice(0, -1);
  return head;
}

/**
 * Kürzt jede Einheit des Segmenters, die über den Grenzen liegt, auf ihren Anfang. Der Anfang
 * bleibt nur, wenn er sich nicht mit dem verbindet, was danach kommt (ein Vorsatzzeichen etwa hängt sich an
 * alles): sonst fällt die ganze Einheit weg – so frisst eine gekürzte Einheit nicht Durchlauf für Durchlauf
 * ihren Nachbarn. Ohne Segmenter (sehr alte Browser) geschieht nichts; es zählt, was der Server tut.
 */
function limitClusters(text: string): string {
  if (!segmenter || text.length <= MAX_CLUSTER_WIDE || !MAY_HOLD_LONG_CLUSTER.test(text)) return text;
  let result = "";
  let kept = 0;
  for (const { segment, index } of segmenter.segment(text)) {
    if (segment.length <= MAX_CLUSTER_WIDE) continue;
    const after = index + segment.length;
    let head = clusterHead(segment);
    if (head.length === segment.length) continue;
    if (head !== "" && after < text.length) {
      const next = String.fromCodePoint(text.codePointAt(after)!);
      const first = segmenter.segment(head + next)[Symbol.iterator]().next().value;
      if (!first || first.segment.length !== head.length) head = "";
    }
    result += text.slice(kept, index) + head;
    kept = after;
  }
  return kept === 0 ? text : result + text.slice(kept);
}

/** "text": mehrere Zeilen · "line": eine Zeile (Titel, Beschreibungen) · "name": eine Zeile ohne Verbinder */
type CleanKind = "text" | "line" | "name";

/**
 * Ein Durchgang des Reinigers. Die Reihenfolge ist dieselbe wie in `cleanPieces`: erst streichen, was nie
 * bleibt, dann die Verbinder, dann zusammensetzen (NFC: vorher stand vielleicht noch etwas zwischen „e“ und
 * Akut), dann zählen – und ein Verbinder ist dabei kein Buchstabe: sechs Akzente, Verbinder, sechs Akzente
 * sind ein Turm aus zwölf. Jeder Schritt läuft in einem Durchgang über den Text (kein Ausdruck mit
 * verschachtelter Wiederholung): auch sehr lange Eingaben halten den Server nicht auf.
 */
function sanitizeOnce(input: string, kind: CleanKind): string {
  const stripped = input.replace(/\r\n?/g, "\n").replace(UNWANTED, "");
  // Ein Name ist eine Zeile und braucht keine Verbinder.
  const joined = kind === "name" ? stripped.replace(/[\u200c\u200d]/g, "") : tidyJoiners(stripped);
  const clean = limitClusters(joined.normalize("NFC").replace(TOO_MANY_MARKS_IN_PIECES, "$1"));
  // Eine Zeile: jeder Leerraum wird ein Leerzeichen. Das gehört in den Durchgang – aus einem Umbruch vor
  // aufgesetzten Zeichen wird sonst erst danach ein Leerzeichen, das sie alle trägt.
  if (kind !== "text") return clean.replace(/\s+/g, " ").trim();
  return trimLineEnds(clean).replace(/\n{3,}/g, "\n\n").trim();
}

/** So oft läuft der Reiniger höchstens über einen Text; gewöhnlich zweimal (der zweite Durchgang ändert nichts). */
const MAX_PASSES = 8;

/**
 * Der gemeinsame Reiniger für Texte und Namen: wiederholt den Durchgang, bis er nichts mehr ändert. Damit
 * gilt für jede Eingabe `clean(clean(x)) === clean(x)` – darauf verlassen sich der Zähler im Browser, der
 * Vergleich mit dem Gespeicherten und das Wiedererkennen einer doppelten Sendung. Ein zweiter Durchgang
 * ändert nur dann noch etwas, wenn eine überlange Einheit ganz wegfiel und ihre Nachbarn dadurch
 * zusammenrücken. Jeder ändernde Durchgang kürzt oder ordnet; kommt ein eigens gebauter Text nach
 * MAX_PASSES nicht zur Ruhe, bleibt nichts von ihm (auch das ändert sich beim nächsten Mal nicht).
 */
function sanitize(input: string, kind: CleanKind): string {
  let text = input;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const next = sanitizeOnce(text, kind);
    if (next === text) return text;
    text = next;
  }
  return sanitizeOnce(text, kind) === text ? text : "";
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

/* ─────────────────────────────── Text in Stücken ─────────────────────────────── */

/** `kept` ist `pieces.join("")` ohne einige Zeichen: verteilt, was blieb, wieder auf die Stücke. */
function keepInPieces(pieces: readonly string[], kept: string): string[] {
  let at = 0;
  return pieces.map((piece) => {
    let result = "";
    // Zeichen für Zeichen (nicht halbe Emoji): was an der Reihe ist, bleibt im Stück.
    for (const char of piece) {
      if (kept.startsWith(char, at)) {
        result += char;
        at += char.length;
      }
    }
    return result;
  });
}

/**
 * Dieselben Regeln wie `cleanText` für Text, der in Stücken vorliegt – die Zeile eines Essays besteht aus
 * Stücken mit verschiedener Auszeichnung. Die Stücke bleiben Stücke, und Leerraum an ihrem Rand bleibt
 * stehen (er gehört zum Satz). Was vom Nachbarn abhängt, gilt über die Grenzen hinweg: Ein Verbinder am
 * Ende eines Stücks verbindet mit dem nächsten, und aufgesetzte Zeichen zählen je Buchstabe, nicht je Stück.
 * Ein Umbruch zwischen zwei Stücken wird als eigenes Stück "\n" übergeben.
 *
 * Die Reihenfolge der Schritte ist so gewählt, dass das Ergebnis beim nächsten Durchlauf unverändert
 * bleibt: Darauf verlässt sich das Speichern von Essays (Browser und Server reinigen nacheinander).
 */
export function cleanPieces(pieces: readonly string[]): string[] {
  let clean = pieces.map((piece) => piece.replace(/\r\n?/g, "\n").replace(UNWANTED, ""));

  // Verbinder bleiben nur einzeln und zwischen zwei Zeichen stehen (Emoji-Folgen, Persisch, Hindi).
  let joined = clean.join("");
  if (HAS_JOINER.test(joined)) {
    const kept = joined
      .replace(/[\u200c\u200d]{2,}/g, "")
      .replace(/(^|\s)[\u200c\u200d]/g, "$1")
      .replace(/[\u200c\u200d](?=\s|$)/g, "");
    if (kept !== joined) clean = keepInPieces(clean, kept);
  }

  // Erst jetzt zusammensetzen, was zusammengehört (e + ´ = é): vorher stand vielleicht noch etwas dazwischen.
  clean = clean.map((piece) => piece.normalize("NFC"));

  joined = clean.join("");
  if (HAS_MARK_TOWER.test(joined)) clean = keepInPieces(clean, joined.replace(TOO_MANY_MARKS_IN_PIECES, "$1"));
  return clean;
}

/**
 * Wo in einem Textstück etwas steht, das der Reiniger in jedem Fall streicht, gleich was daneben steht:
 * Steuer-, Richtungs- und Füllzeichen und aufgesetzte Zeichen über der Grenze. Für den Essay-Editor, der
 * solche Zeichen schon beim Einfügen entfernt. Stellen als [von, bis) in der Zählung von `String.length`,
 * aufsteigend. Verbinder (U+200C, U+200D) stehen hier nicht: ob einer bleibt, zeigt sich erst am fertigen Satz.
 */
export function unwantedSpans(text: string): Array<[from: number, to: number]> {
  const found: Array<[number, number]> = [];
  for (const match of text.matchAll(UNWANTED)) found.push([match.index, match.index + match[0].length]);
  for (const match of text.matchAll(TOO_MANY_MARKS)) found.push([match.index + match[1]!.length, match.index + match[0].length]);
  if (found.length < 2) return found;
  // Nachbarn zu einer Stelle zusammenfassen.
  const spans: Array<[number, number]> = [];
  for (const span of found.sort((a, b) => a[0] - b[0])) {
    const last = spans[spans.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else spans.push(span);
  }
  return spans;
}

/**
 * Was man sieht: nicht Leerraum, nicht aufgesetzte Zeichen ohne Buchstaben, nicht Formatzeichen – und nicht,
 * was Unicode als „nie gezeichnet“ führt, auch wenn dort (noch) kein Zeichen vergeben ist (U+FFF0–FFF8,
 * die freien Plätze ab U+E0000) oder nie eines vergeben wird (U+FDD0 …). Ein nicht vergebenes Zeichen
 * außerhalb davon bleibt sichtbar: Es erscheint als Kästchen – oder ist ein Emoji, das dieser Server noch nicht kennt.
 */
const VISIBLE = /[^\s\p{Z}\p{M}\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\p{Noncharacter_Code_Point}]/u;

/**
 * Steht in dem (gereinigten) Text etwas, das man sieht? Leerzeichen, aufgesetzte Zeichen ohne
 * Buchstaben und Formatzeichen zählen nicht – ein Emoji oder „?“ schon.
 */
export function hasVisibleText(text: string): boolean {
  return VISIBLE.test(text);
}

/** Enthält der Text mindestens einen Buchstaben oder eine Ziffer (gleich welcher Schrift)? */
export function hasLetterOrDigit(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

/** Einzeiliger Text (Titel, Beschreibungen von Aufnahmen): Umbrüche werden zu Leerzeichen. */
export function cleanLine(input: string): string {
  return sanitize(input, "line");
}

/** Kürzt an einer Wortgrenze und hängt „…“ an. */
export function excerpt(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (countChars(flat) <= max) return flat;
  const cut = Array.from(flat).slice(0, max).join("");
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:–-]+$/, "")} …`;
}

/**
 * Zählt Wörter: Ein Wort beginnt mit einem Buchstaben oder einer Ziffer und reicht bis zum nächsten Zeichen,
 * das weder Buchstabe, Ziffer, Apostroph noch Bindestrich ist. Aufgesetzte Zeichen und die breitenlosen
 * Verbinder gehören zum Wort – sonst zerfiele „हिंदी“ an jedem Vokalzeichen, Arabisch mit Vokalzeichen an
 * jedem Zeichen und das persische „می‌خواهم“ am Verbinder (Wortzahl, Lesezeit und Mindestlänge wären zu hoch).
 *
 * Bewusst ein einziger Ausdruck und kein `Intl.Segmenter`: Browser und Server müssen auf jedem Gerät genau
 * gleich zählen. Für Schriften ohne Leerzeichen zwischen den Wörtern (Thai, Chinesisch, Japanisch, Khmer …)
 * bleibt die Zahl deshalb eine Näherung – ein Satz ohne Leerzeichen zählt als ein Wort.
 */
export function countWords(text: string): number {
  const words = text.trim().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}\u200c\u200d'’-]*/gu);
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
