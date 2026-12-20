/**
 * Das Dokument eines Essays – in der Form, die der Editor (TipTap/ProseMirror) als JSON liefert,
 * aber auf ein festes, kleines Vokabular begrenzt. Alles andere weist `parseEssayDoc` zurück.
 *
 * Diese Typen beschreiben die geprüfte, bereinigte Form: nur sie wird gespeichert und gerendert.
 */

export type EssayLinkMark = { type: "link"; attrs: { href: string } };
export type EssayMark = { type: "bold" } | { type: "italic" } | { type: "code" } | EssayLinkMark;
export type EssayMarkType = EssayMark["type"];

export type EssayText = { type: "text"; text: string; marks?: EssayMark[] };
export type EssayHardBreak = { type: "hardBreak"; marks?: EssayMark[] };
/** Fußnote: steht an der Stelle des Verweises im Satz, ihr Inhalt ist reiner Text. */
export type EssayFootnote = { type: "footnote"; attrs: { text: string } };
export type EssayInline = EssayText | EssayHardBreak | EssayFootnote;

export type EssayParagraph = { type: "paragraph"; content?: EssayInline[] };
export type EssayHeading = { type: "heading"; attrs: { level: 2 | 3 }; content?: EssayInline[] };
export type EssayBlockquote = { type: "blockquote"; content: EssayBlock[] };
export type EssayListItem = { type: "listItem"; content: EssayBlock[] };
export type EssayBulletList = { type: "bulletList"; content: EssayListItem[] };
/** `attrs.start` steht nur da, wenn die Zählung nicht bei 1 beginnt. */
export type EssayOrderedList = { type: "orderedList"; attrs?: { start: number }; content: EssayListItem[] };
export type EssayHorizontalRule = { type: "horizontalRule" };
/** Code-Block: nur Text ohne Auszeichnungen; Zeilenumbrüche stehen im Text. */
export type EssayCodeBlock = { type: "codeBlock"; content?: Array<{ type: "text"; text: string }> };

export type EssayBlock =
  | EssayParagraph
  | EssayHeading
  | EssayBlockquote
  | EssayBulletList
  | EssayOrderedList
  | EssayHorizontalRule
  | EssayCodeBlock;

export type EssayDoc = { type: "doc"; content: EssayBlock[] };

/** Eintrag im Inhaltsverzeichnis. `id` ist die Sprungmarke der Überschrift im gerenderten HTML. */
export type EssayTocEntry = { id: string; level: 2 | 3; text: string };

/** Eine Fußnote in der Reihenfolge ihres Auftretens. */
export type EssayFootnoteEntry = {
  number: number;
  /** Sprungmarke der Fußnote am Ende des Textes */
  id: string;
  /** Sprungmarke des Verweises im Text (Ziel des Rücksprungs) */
  refId: string;
  text: string;
};

export type RenderedEssay = {
  /** Text samt Fußnotenteil – ausschließlich von unserem Renderer erzeugt */
  html: string;
  toc: EssayTocEntry[];
  footnotes: EssayFootnoteEntry[];
};
