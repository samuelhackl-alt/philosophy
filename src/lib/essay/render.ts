/**
 * Unser eigener Renderer: macht aus einem geprüften Dokument das HTML der Leseansicht.
 *
 * Sicherheit: Es gibt genau eine Stelle, an der Text des Dokuments ins HTML gelangt
 * (`escapeHtml`), und jedes Tag und jedes Attribut steht wörtlich in dieser Datei. Aus dem
 * Dokument stammen nur Text, die geprüfte Adresse eines Links, die Stufe einer Überschrift und
 * der Startwert einer Liste (eine Zahl).
 *
 * Klassen im erzeugten HTML (für das Stylesheet der Leseansicht):
 *   essay-fn-ref     <sup> um den Verweis auf eine Fußnote
 *   essay-footnotes  <section> mit allen Fußnoten am Ende
 *   essay-fn-back    Rücksprung von der Fußnote zur Textstelle
 */
import { slugify, splitLinks } from "@/lib/text";

import { inlineText } from "./doc";
import { MARK_ORDER, normalizeEssayHref } from "./schema";
import type {
  EssayBlock,
  EssayDoc,
  EssayFootnoteEntry,
  EssayHeading,
  EssayInline,
  EssayListItem,
  EssayMark,
  EssayMarkType,
  EssayTocEntry,
  RenderedEssay,
} from "./types";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Macht Text unschädlich für HTML – für Inhalte und für Attributwerte in Anführungszeichen. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

/** `rel` für jeden Link aus einem Essay: kein Zugriff auf unser Fenster, keine Empfehlung an Suchmaschinen. */
export const ESSAY_LINK_REL = "noopener noreferrer nofollow ugc";

/** Vorsätze der Sprungmarken. Sie verhindern Überschneidungen mit anderen Kennungen der Seite. */
const HEADING_ID_PREFIX = "abschnitt-";
const FOOTNOTE_ID_PREFIX = "fussnote-";
const FOOTNOTE_REF_ID_PREFIX = "fussnote-ref-";
export const ESSAY_FOOTNOTES_HEADING_ID = "fussnoten-titel";

/* ─────────────────────────────── Inhaltsverzeichnis ─────────────────────────────── */

function headingText(heading: EssayHeading): string {
  return inlineText(heading.content, " ").replace(/\s+/g, " ").trim();
}

/** Alle Überschriften in Lesereihenfolge, auch die in Zitaten und Listen. */
function collectHeadings(blocks: EssayBlock[], found: EssayHeading[] = []): EssayHeading[] {
  for (const block of blocks) {
    if (block.type === "heading") found.push(block);
    else if (block.type === "blockquote") collectHeadings(block.content, found);
    else if (block.type === "bulletList" || block.type === "orderedList") block.content.forEach((item) => collectHeadings(item.content, found));
  }
  return found;
}

/**
 * Das Inhaltsverzeichnis: jede nicht leere Überschrift mit einer Sprungmarke. Die Marke entsteht
 * aus dem Text („Der zweite Grund“ → „abschnitt-der-zweite-grund“); gleiche Überschriften
 * bekommen eine laufende Nummer. Gleicher Text ergibt immer dieselben Marken.
 */
export function extractToc(doc: EssayDoc): EssayTocEntry[] {
  const used = new Set<string>();
  const entries: EssayTocEntry[] = [];
  for (const heading of collectHeadings(doc.content)) {
    const text = headingText(heading);
    if (!text) continue;
    const base = HEADING_ID_PREFIX + (slugify(text, 60) || String(entries.length + 1));
    let id = base;
    for (let counter = 2; used.has(id); counter++) id = `${base}-${counter}`;
    used.add(id);
    entries.push({ id, level: heading.attrs.level, text });
  }
  return entries;
}

/* ─────────────────────────────── Rendern ─────────────────────────────── */

type RenderContext = {
  /** Sprungmarken der Überschriften in Lesereihenfolge; `nextHeading` zeigt auf die nächste */
  toc: EssayTocEntry[];
  nextHeading: number;
  footnotes: EssayFootnoteEntry[];
};

function markOf<T extends EssayMarkType>(node: EssayInline, type: T): Extract<EssayMark, { type: T }> | undefined {
  if (node.type === "footnote") return undefined;
  return node.marks?.find((mark): mark is Extract<EssayMark, { type: T }> => mark.type === type);
}

function markKey(node: EssayInline, type: EssayMarkType): string | null {
  const mark = markOf(node, type);
  if (!mark) return null;
  return mark.type === "link" ? mark.attrs.href : "";
}

function wrapMark(type: EssayMarkType, key: string, inner: string): string {
  switch (type) {
    case "link": {
      // Geprüft wurde die Adresse schon beim Speichern. Hier noch einmal, damit der Renderer auch
      // dann nichts Gefährliches ausgibt, wenn ihn jemand mit einem ungeprüften Dokument aufruft.
      const href = normalizeEssayHref(key);
      if (!href) return inner;
      const rel = href.startsWith("mailto:") ? "" : ` rel="${ESSAY_LINK_REL}"`;
      return `<a href="${escapeHtml(href)}"${rel}>${inner}</a>`;
    }
    case "bold":
      return `<strong>${inner}</strong>`;
    case "italic":
      return `<em>${inner}</em>`;
    case "code":
      return `<code>${inner}</code>`;
  }
}

function renderFootnoteRef(text: string, context: RenderContext): string {
  // Leere Fußnoten (im Editor angelegt, nie ausgefüllt) erscheinen nicht.
  if (!text) return "";
  const number = context.footnotes.length + 1;
  const entry: EssayFootnoteEntry = { number, id: `${FOOTNOTE_ID_PREFIX}${number}`, refId: `${FOOTNOTE_REF_ID_PREFIX}${number}`, text };
  context.footnotes.push(entry);
  return `<sup class="essay-fn-ref"><a id="${entry.refId}" href="#${entry.id}" role="doc-noteref" aria-label="Fußnote ${number}">${number}</a></sup>`;
}

/**
 * Rendert eine Folge von Zeileninhalten. Benachbarte Stücke mit derselben Auszeichnung teilen
 * sich ein Tag: ein Link, der zur Hälfte fett ist, bleibt ein einziger Link.
 */
function renderInlines(nodes: EssayInline[], context: RenderContext, level = 0): string {
  const type = MARK_ORDER[level];
  if (!type) {
    return nodes
      .map((node) => {
        if (node.type === "text") return escapeHtml(node.text);
        if (node.type === "hardBreak") return "<br>";
        return renderFootnoteRef(node.attrs.text, context);
      })
      .join("");
  }

  let html = "";
  let index = 0;
  while (index < nodes.length) {
    const key = markKey(nodes[index]!, type);
    let end = index + 1;
    while (end < nodes.length && markKey(nodes[end]!, type) === key) end += 1;
    const inner = renderInlines(nodes.slice(index, end), context, level + 1);
    html += key === null ? inner : wrapMark(type, key, inner);
    index = end;
  }
  return html;
}

function hasVisibleInline(content: EssayInline[] | undefined): boolean {
  return (content ?? []).some((node) => (node.type === "text" && node.text.trim().length > 0) || (node.type === "footnote" && node.attrs.text.length > 0));
}

function renderListItems(items: EssayListItem[], context: RenderContext): string {
  return items
    .map((item) => {
      // Ein Listenpunkt mit nur einem Absatz braucht kein <p>: das hält die Liste kompakt.
      const only = item.content.length === 1 ? item.content[0] : undefined;
      const inner = only?.type === "paragraph" ? (hasVisibleInline(only.content) ? renderInlines(only.content ?? [], context) : "") : renderBlocks(item.content, context);
      return inner ? `<li>${inner}</li>` : "";
    })
    .join("");
}

function renderBlock(block: EssayBlock, context: RenderContext): string {
  switch (block.type) {
    case "paragraph":
      return hasVisibleInline(block.content) ? `<p>${renderInlines(block.content ?? [], context)}</p>` : "";
    case "heading": {
      // Dieselbe Bedingung wie in `extractToc`: nur Überschriften mit Text bekommen einen Eintrag.
      if (!headingText(block)) return hasVisibleInline(block.content) ? `<p>${renderInlines(block.content ?? [], context)}</p>` : "";
      const entry = context.toc[context.nextHeading++];
      const tag = block.attrs.level === 2 ? "h2" : "h3";
      const id = entry ? ` id="${escapeHtml(entry.id)}"` : "";
      return `<${tag}${id}>${renderInlines(block.content ?? [], context)}</${tag}>`;
    }
    case "blockquote": {
      const inner = renderBlocks(block.content, context);
      return inner ? `<blockquote>${inner}</blockquote>` : "";
    }
    case "bulletList": {
      const inner = renderListItems(block.content, context);
      return inner ? `<ul>${inner}</ul>` : "";
    }
    case "orderedList": {
      const inner = renderListItems(block.content, context);
      const start = block.attrs && Number.isInteger(block.attrs.start) && block.attrs.start > 1 ? ` start="${block.attrs.start}"` : "";
      return inner ? `<ol${start}>${inner}</ol>` : "";
    }
    case "horizontalRule":
      return "<hr>";
    case "codeBlock": {
      const code = (block.content ?? []).map((part) => part.text).join("");
      return code.trim() ? `<pre><code>${escapeHtml(code)}</code></pre>` : "";
    }
  }
}

function renderBlocks(blocks: EssayBlock[], context: RenderContext): string {
  return blocks.map((block) => renderBlock(block, context)).join("");
}

/** Text einer Fußnote: Internetadressen (Quellenangaben) werden anklickbar, alles andere bleibt Text. */
function renderFootnoteText(text: string): string {
  return splitLinks(text)
    .map((part) => {
      const href = part.type === "link" ? normalizeEssayHref(part.value) : null;
      return href ? `<a href="${escapeHtml(href)}" rel="${ESSAY_LINK_REL}">${escapeHtml(part.value)}</a>` : escapeHtml(part.value);
    })
    .join("");
}

function renderFootnotes(footnotes: EssayFootnoteEntry[]): string {
  if (footnotes.length === 0) return "";
  const items = footnotes
    .map(
      (note) =>
        `<li id="${note.id}"><span class="essay-fn-text">${renderFootnoteText(note.text)}</span> ` +
        // U+FE0E verlangt die Textform des Pfeils, damit iOS daraus kein Emoji macht.
        `<a class="essay-fn-back" href="#${note.refId}" role="doc-backlink" aria-label="Zurück zur Textstelle von Fußnote ${note.number}">\u21a9\ufe0e</a></li>`,
    )
    .join("");
  return (
    `<section class="essay-footnotes" role="doc-endnotes" aria-labelledby="${ESSAY_FOOTNOTES_HEADING_ID}">` +
    `<h2 id="${ESSAY_FOOTNOTES_HEADING_ID}">Fußnoten</h2><ol>${items}</ol></section>`
  );
}

/**
 * Rendert ein geprüftes Dokument. `html` enthält den Text und – falls vorhanden – den
 * Fußnotenteil; `toc` und `footnotes` liefern dieselben Angaben als Daten (für das
 * Inhaltsverzeichnis am Rand und für Fußnoten, die sich an der Textstelle öffnen).
 */
export function renderEssayHtml(doc: EssayDoc): RenderedEssay {
  const context: RenderContext = { toc: extractToc(doc), nextHeading: 0, footnotes: [] };
  const body = renderBlocks(doc.content, context);
  return { html: body + renderFootnotes(context.footnotes), toc: context.toc, footnotes: context.footnotes };
}
