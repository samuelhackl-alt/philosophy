/**
 * Was der Essay-Editor kann – genau das Vokabular aus src/lib/essay (alles andere weist der
 * Server zurück): Absatz, Überschrift (h2) und Zwischenüberschrift (h3), Zitat, Listen,
 * Trennlinie, Code-Block, fett, kursiv, Code, Link (nur `href`) und die Fußnote als Zeichen im
 * Satz. Keine Erweiterung schreibt zusätzliche Attribute in das Dokument.
 */
import { Link } from "@tiptap/extension-link";
import { Placeholder } from "@tiptap/extensions";
import { Extension, type Extensions, mergeAttributes, Node } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";

import { ESSAY_LIMITS, normalizeEssayHref } from "@/lib/essay";

/**
 * Fußnote: ein unteilbares Zeichen im Satz; ihr Text steht im Attribut `text`. Die Ziffer
 * zählt das Stylesheet (CSS-Zähler in src/styles/editor.css), sie steht nicht im Dokument.
 */
export const Footnote = Node.create({
  name: "footnote",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes: () => ({
    text: {
      default: "",
      parseHTML: (element: HTMLElement) => (element.getAttribute("data-footnote") ?? "").slice(0, ESSAY_LIMITS.footnoteChars),
      renderHTML: (attributes: { text?: string }) => ({ "data-footnote": attributes.text ?? "" }),
    },
  }),

  parseHTML: () => [{ tag: "span[data-footnote]" }],

  renderHTML({ node, HTMLAttributes }) {
    const text = typeof node.attrs.text === "string" ? node.attrs.text : "";
    return ["span", mergeAttributes(HTMLAttributes, { class: "fnmark", title: text || "Leere Fußnote", "aria-label": text ? `Fußnote: ${text}` : "Leere Fußnote" })];
  },

  // Fußnoten gehören nicht zum Fließtext (z. B. beim Kopieren als reiner Text).
  renderText: () => "",
});

/** Link mit genau einem Attribut. Eine Adresse, die der Server ablehnen würde, wird gar nicht erst zum Link. */
const EssayLink = Link.extend({
  inclusive: false,
  addAttributes: () => ({
    href: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("href") },
  }),
}).configure({
  openOnClick: false,
  enableClickSelection: false,
  autolink: true,
  linkOnPaste: true,
  defaultProtocol: "https",
  protocols: ["http", "https", "mailto"],
  HTMLAttributes: { rel: null, target: null, class: null },
  isAllowedUri: (url) => normalizeEssayHref(url) !== null,
});

export type EditorKeyHandlers = { onLink: () => void; onFootnote: () => void; onSave: () => void };

/** Kürzel, die ein Fenster öffnen oder speichern: ⌘K Link, ⌘⌥F Fußnote, ⌘S speichern. */
const EssayKeys = Extension.create<EditorKeyHandlers>({
  name: "essayKeys",
  addOptions: () => ({ onLink: () => {}, onFootnote: () => {}, onSave: () => {} }),
  addKeyboardShortcuts() {
    const run = (handler: () => void) => () => {
      handler();
      return true;
    };
    return {
      "Mod-k": run(() => this.options.onLink()),
      "Mod-Alt-f": run(() => this.options.onFootnote()),
      "Mod-s": run(() => this.options.onSave()),
    };
  },
});

export function essayExtensions(handlers: EditorKeyHandlers, placeholder: string): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3] },
      strike: false,
      underline: false,
      // Der Link aus dem Paket brächte target, rel, class und title mit – wir nehmen den eigenen.
      link: false,
      codeBlock: { HTMLAttributes: { spellcheck: "false" } },
      dropcursor: { width: 2, class: "editor-dropcursor" },
    }),
    EssayLink,
    Footnote,
    EssayKeys.configure(handlers),
    Placeholder.configure({ placeholder, showOnlyWhenEditable: false }),
  ];
}
