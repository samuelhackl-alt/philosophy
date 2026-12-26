/**
 * Arbeiten mit einem geprüften Essay-Dokument: leeres Dokument, Dokument aus reinem Text,
 * Text aus einem Dokument, Wörter zählen. Reine Funktionen – im Editor und auf dem Server gleich.
 */
import { cleanText, countWords, readingMinutes, splitLinks } from "@/lib/text";

import { ESSAY_LIMITS, normalizeEssayHref } from "./schema";
import type { EssayBlock, EssayDoc, EssayInline, EssayParagraph } from "./types";

/** Ein Dokument mit einem leeren Absatz – so beginnt jeder neue Entwurf. */
export function emptyEssayDoc(): EssayDoc {
  return { type: "doc", content: [{ type: "paragraph" }] };
}

/**
 * Macht aus reinem Text ein Dokument (für „Zum Essay ausbauen“): Leerzeilen trennen Absätze,
 * einfache Zeilenumbrüche bleiben als Umbruch erhalten, Internetadressen werden zu Links.
 */
export function docFromPlainText(text: string): EssayDoc {
  // Erst kürzen, dann reinigen: so bleibt die Arbeit begrenzt, gleich wie lang die Eingabe ist.
  const clean = cleanText(text.slice(0, ESSAY_LIMITS.textChars));
  const paragraphs: EssayParagraph[] = [];

  for (const block of clean.split(/\n{2,}/)) {
    const content: EssayInline[] = [];
    block.split("\n").forEach((line, index) => {
      if (index > 0) content.push({ type: "hardBreak" });
      for (const part of splitLinks(line)) {
        if (part.value.length === 0) continue;
        const href = part.type === "link" ? normalizeEssayHref(part.value) : null;
        content.push(href ? { type: "text", text: part.value, marks: [{ type: "link", attrs: { href } }] } : { type: "text", text: part.value });
      }
    });
    if (content.some((node) => node.type === "text")) paragraphs.push({ type: "paragraph", content });
  }

  return paragraphs.length > 0 ? { type: "doc", content: paragraphs } : emptyEssayDoc();
}

/** Text einer Zeile (Absatz, Überschrift): Umbrüche werden zu `breakAs`, Fußnoten bleiben draußen. */
export function inlineText(content: EssayInline[] | undefined, breakAs = "\n"): string {
  let text = "";
  for (const node of content ?? []) {
    if (node.type === "text") text += node.text;
    else if (node.type === "hardBreak") text += breakAs;
  }
  return text;
}

function blockText(block: EssayBlock): string {
  switch (block.type) {
    case "paragraph":
    case "heading":
      return inlineText(block.content).trim();
    case "codeBlock":
      return (block.content ?? []).map((part) => part.text).join("");
    case "blockquote":
      return joinBlocks(block.content, "\n\n");
    case "bulletList":
    case "orderedList":
      return block.content
        .map((item) => joinBlocks(item.content, "\n"))
        .filter(Boolean)
        .join("\n");
    case "horizontalRule":
      return "";
  }
}

function joinBlocks(blocks: EssayBlock[], separator: string): string {
  return blocks.map(blockText).filter(Boolean).join(separator);
}

/** Ruft `visit` für jeden Zeileninhalt des Dokuments auf, in Lesereihenfolge. */
export function forEachInline(doc: EssayDoc, visit: (node: EssayInline) => void): void {
  const walk = (blocks: EssayBlock[]): void => {
    for (const block of blocks) {
      if (block.type === "paragraph" || block.type === "heading") (block.content ?? []).forEach(visit);
      else if (block.type === "blockquote") walk(block.content);
      else if (block.type === "bulletList" || block.type === "orderedList") block.content.forEach((item) => walk(item.content));
    }
  };
  walk(doc.content);
}

/** Die Texte aller Fußnoten in Lesereihenfolge (auch leere). */
export function footnoteTexts(doc: EssayDoc): string[] {
  const texts: string[] = [];
  forEachInline(doc, (node) => {
    if (node.type === "footnote") texts.push(node.attrs.text);
  });
  return texts;
}

/**
 * Der reine Text des Dokuments: Absätze durch eine Leerzeile getrennt, Listenpunkte je Zeile.
 * Fußnoten gehören nicht zum Fließtext; mit `includeFootnotes` hängen sie am Ende (für die Suche).
 */
export function docToText(doc: EssayDoc, options: { includeFootnotes?: boolean } = {}): string {
  const body = joinBlocks(doc.content, "\n\n");
  if (!options.includeFootnotes) return body;
  const notes = footnoteTexts(doc).filter(Boolean);
  return notes.length > 0 ? [body, notes.join("\n")].filter(Boolean).join("\n\n") : body;
}

/** Wörter im Fließtext. Fußnoten zählen nicht mit – wie bei Umfangsangaben üblich. */
export function countDocWords(doc: EssayDoc): number {
  return countWords(docToText(doc));
}

/** Umfang für die Anzeige im Editor und für den veröffentlichten Stand. */
export function essayStats(doc: EssayDoc): { wordCount: number; readingMinutes: number } {
  const wordCount = countDocWords(doc);
  return { wordCount, readingMinutes: readingMinutes(wordCount) };
}

/** true, wenn das Dokument nichts Lesbares enthält (weder Text noch Fußnote noch Trennlinie). */
export function isEssayDocEmpty(doc: EssayDoc): boolean {
  if (docToText(doc).trim().length > 0) return false;
  if (footnoteTexts(doc).length > 0) return false;
  return !doc.content.some((block) => block.type === "horizontalRule");
}
