/**
 * Was der Essay-Editor kann – genau das Vokabular aus src/lib/essay (alles andere weist der
 * Server zurück): Absatz, Überschrift (h2) und Zwischenüberschrift (h3), Zitat, Listen,
 * Trennlinie, Code-Block, fett, kursiv, Code, Link (nur `href`) und die Fußnote als Zeichen im
 * Satz. Keine Erweiterung schreibt zusätzliche Attribute in das Dokument.
 */
import { Link } from "@tiptap/extension-link";
import { Placeholder } from "@tiptap/extensions";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Extension, type Extensions, mergeAttributes, Node } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";

import { ESSAY_LIMITS, normalizeEssayHref } from "@/lib/essay";
import { unwantedSpans } from "@/lib/text";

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

/**
 * Zeichen, die der Server aus jedem Essay streicht (Steuer-, Richtungs- und Füllzeichen, Türme aus Akzenten),
 * fallen schon hier weg – gleich ob getippt, eingefügt oder hineingezogen. So steht im Editor, was gespeichert
 * wird: Ein eingefügter Text, den ein Richtungszeichen umdreht, sähe sonst beim Schreiben anders aus als danach.
 * Die Schreibmarke bleibt, wo sie ist (gestrichen wird nur die einzelne Stelle). Während eine Eingabehilfe
 * (Koreanisch, Japanisch, Wortvorschläge unter Android) ein Wort zusammensetzt, bleibt der Text unberührt.
 * Breitenlose Verbinder (Persisch, Emoji-Folgen) bleiben beim Schreiben immer stehen; überzählige nimmt das Speichern heraus.
 */
export function cleanTextPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey("cleanText"),
    appendTransaction(transactions, _before, state) {
      if (!transactions.some((transaction) => transaction.docChanged)) return null;
      if (transactions.some((transaction) => transaction.getMeta("composition") !== undefined)) return null;
      const spans: Array<[number, number]> = [];
      state.doc.descendants((node, position) => {
        if (!node.isText || !node.text) return;
        for (const [from, to] of unwantedSpans(node.text)) spans.push([position + from, position + to]);
      });
      if (spans.length === 0) return null;
      const cleanup = state.tr;
      // von hinten nach vorn: so stimmen die Stellen davor weiter
      for (let index = spans.length - 1; index >= 0; index -= 1) cleanup.delete(spans[index]![0], spans[index]![1]);
      return cleanup;
    },
  });
}

const CleanText = Extension.create({ name: "cleanText", addProseMirrorPlugins: () => [cleanTextPlugin()] });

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
    CleanText,
    Placeholder.configure({ placeholder, showOnlyWhenEditable: false }),
  ];
}
