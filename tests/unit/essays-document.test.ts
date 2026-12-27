import { getSchema, Node as TipTapNode } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";

import {
  countDocWords,
  docFromPlainText,
  docToText,
  emptyEssayDoc,
  ESSAY_LIMITS,
  type EssayDoc,
  essayPublishIssues,
  essayStats,
  extractToc,
  htmlFragmentToDoc,
  isEssayDocEmpty,
  normalizeEssayHref,
  parseEssayDoc,
  renderEssayHtml,
} from "@/lib/essay";

/** Ein Dokument mit einem Absatz aus den gegebenen Zeileninhalten. */
function paragraphDoc(...content: unknown[]) {
  return { type: "doc", content: [{ type: "paragraph", content }] };
}

function linkDoc(href: unknown, extra: Record<string, unknown> = {}) {
  return paragraphDoc({ type: "text", text: "Link", marks: [{ type: "link", attrs: { href, ...extra } }] });
}

function mustParse(input: unknown): EssayDoc {
  const parsed = parseEssayDoc(input);
  if (!parsed.ok) throw new Error(`unerwartet abgelehnt: ${parsed.error} (${parsed.detail})`);
  return parsed.doc;
}

describe("Dokument prüfen", () => {
  it("nimmt das ganze Vokabular an und gibt es unverändert zurück", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Titel" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "fett", marks: [{ type: "bold" }] },
            { type: "hardBreak" },
            { type: "text", text: "kursiv", marks: [{ type: "italic" }] },
            { type: "text", text: "code", marks: [{ type: "code" }] },
            { type: "text", text: "Link", marks: [{ type: "link", attrs: { href: "https://example.org/" } }] },
            { type: "footnote", attrs: { text: "Eine Anmerkung." } },
          ],
        },
        { type: "heading", attrs: { level: 3 } },
        { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "Zitat" }] }] },
        { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Punkt" }] }] }] },
        { type: "orderedList", attrs: { start: 4 }, content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
        { type: "horizontalRule" },
        { type: "codeBlock", content: [{ type: "text", text: "a < b\n  c" }] },
      ],
    };
    const parsed = parseEssayDoc(doc);
    expect(parsed).toMatchObject({ ok: true });
    if (!parsed.ok) return;
    expect(parsed.doc).toStrictEqual(doc);
    expect(parsed.json).toBe(JSON.stringify(doc));
    // Auch als JSON-Text, und zweimal geprüft ändert sich nichts mehr.
    expect(mustParse(parsed.json)).toStrictEqual(doc);
  });

  it("lässt Skript-Tags im Text als Text stehen", () => {
    const hostile = `<script>alert("x")</script><img src=x onerror=alert(1)>`;
    const doc = mustParse(paragraphDoc({ type: "text", text: hostile }, { type: "footnote", attrs: { text: `</li><script>alert('fn')</script>` } }));
    expect(docToText(doc)).toBe(hostile);
    const { html } = renderEssayHtml(doc);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;/li&gt;&lt;script&gt;alert(&#39;fn&#39;)&lt;/script&gt;");
  });

  it("lässt nur Links mit http, https und mailto zu", () => {
    const rejected = [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "  javascript:alert(1)",
      "java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "ftp://example.org/datei",
      "blob:https://example.org/1234",
      "//example.org/ohne-protokoll",
      "/relativ",
      "#anker",
      "example.org",
      "",
      "https://",
      "https://bank.example@boese.example/",
      "mailto:",
      `https://example.org/${"a".repeat(ESSAY_LIMITS.hrefChars)}`,
    ];
    for (const href of rejected) {
      expect(normalizeEssayHref(href), href).toBeNull();
      expect(parseEssayDoc(linkDoc(href)), href).toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("Link") });
    }
    for (const href of [42, null, undefined, { href: "https://example.org" }]) {
      expect(parseEssayDoc(linkDoc(href))).toMatchObject({ ok: false, code: "invalid" });
    }

    expect(normalizeEssayHref("https://example.org/a b?x=1&y=<2>")).toBe("https://example.org/a%20b?x=1&y=%3C2%3E");
    expect(normalizeEssayHref(" HTTP://Example.ORG ")).toBe("http://example.org/");
    expect(normalizeEssayHref("mailto:helene@example.org?subject=Hallo")).toBe("mailto:helene@example.org?subject=Hallo");
  });

  it("verwirft die Zusatzattribute des Editors und schreibt Adressen einheitlich", () => {
    const doc = mustParse({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Link",
              marks: [{ type: "bold" }, { type: "link", attrs: { href: "HTTPS://Example.org", target: "_blank", rel: "noopener noreferrer nofollow", class: null } }],
            },
            { type: "hardBreak", marks: [{ type: "bold" }] },
            { type: "footnote", attrs: { text: "  Mit\n  Umbruch  " }, marks: [{ type: "bold" }] },
          ],
        },
        { type: "orderedList", attrs: { start: 1, type: null }, content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
        { type: "codeBlock", attrs: { language: "ts" }, content: [{ type: "text", text: "x" }] },
      ],
    });
    expect(doc).toStrictEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            // feste Reihenfolge der Auszeichnungen: Link zuerst
            { type: "text", text: "Link", marks: [{ type: "link", attrs: { href: "https://example.org/" } }, { type: "bold" }] },
            { type: "hardBreak", marks: [{ type: "bold" }] },
            { type: "footnote", attrs: { text: "Mit Umbruch" } },
          ],
        },
        { type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
        { type: "codeBlock", content: [{ type: "text", text: "x" }] },
      ],
    });
  });

  it("weist unbekannte Knoten, Auszeichnungen und Attribute zurück", () => {
    const text = { type: "text", text: "a" };
    const rejected: unknown[] = [
      { type: "doc", content: [{ type: "image", attrs: { src: "https://example.org/x.png" } }] },
      { type: "doc", content: [{ type: "iframe", attrs: { src: "https://example.org" } }] },
      { type: "doc", content: [{ type: "table" }] },
      { type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [text] }] },
      { type: "doc", content: [{ type: "heading", attrs: { level: 4 }, content: [text] }] },
      { type: "doc", content: [{ type: "heading", attrs: { level: "2" }, content: [text] }] },
      { type: "doc", content: [{ type: "heading", content: [text] }] },
      { type: "doc", content: [{ type: "heading", attrs: { level: 2, id: "x" }, content: [text] }] },
      { type: "doc", content: [{ type: "paragraph", attrs: { style: "color:red" }, content: [text] }] },
      { type: "doc", content: [{ type: "paragraph", attrs: { textAlign: "center" }, content: [text] }] },
      { type: "doc", content: [{ type: "paragraph", content: [text], onclick: "alert(1)" }] },
      { type: "doc", content: [{ type: "paragraph", content: [{ type: "paragraph" }] }] },
      { type: "doc", content: [text] },
      { type: "doc", content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
      { type: "doc", content: [{ type: "bulletList", content: [{ type: "paragraph" }] }] },
      { type: "doc", content: [{ type: "bulletList", content: [] }] },
      { type: "doc", content: [{ type: "bulletList", content: [{ type: "listItem", content: [] }] }] },
      { type: "doc", content: [{ type: "bulletList", content: [{ type: "listItem", content: [{ type: "horizontalRule" }] }] }] },
      { type: "doc", content: [{ type: "blockquote", content: [] }] },
      { type: "doc", content: [{ type: "blockquote", content: [text] }] },
      { type: "doc", content: [{ type: "orderedList", attrs: { start: 0 }, content: [{ type: "listItem", content: [{ type: "paragraph" }] }] }] },
      { type: "doc", content: [{ type: "orderedList", attrs: { start: 1.5 }, content: [{ type: "listItem", content: [{ type: "paragraph" }] }] }] },
      { type: "doc", content: [{ type: "codeBlock", content: [{ type: "text", text: "a", marks: [{ type: "bold" }] }] }] },
      { type: "doc", content: [{ type: "codeBlock", content: [{ type: "hardBreak" }] }] },
      { type: "doc", content: [{ type: "horizontalRule", content: [] }] },
      { type: "doc", content: "kein Feld" },
      { type: "doc", content: [null] },
      { type: "doc", content: [[]] },
      { type: "doc", content: [], extra: true },
      { type: "paragraph" },
      paragraphDoc({ type: "text", text: "a", marks: [{ type: "underline" }] }),
      paragraphDoc({ type: "text", text: "a", marks: [{ type: "strike" }] }),
      paragraphDoc({ type: "text", text: "a", marks: [{ type: "textStyle", attrs: { color: "red" } }] }),
      paragraphDoc({ type: "text", text: "a", marks: [{ type: "bold", attrs: { class: "x" } }] }),
      paragraphDoc({ type: "text", text: "a", marks: [{ type: "bold" }, { type: "bold" }] }),
      paragraphDoc({ type: "text", text: "a", marks: [{ type: "bold" }, { type: "italic" }, { type: "code" }, { type: "bold" }, { type: "italic" }] }),
      paragraphDoc({ type: "text", text: "a", marks: "bold" }),
      paragraphDoc({ type: "text", text: "" }),
      paragraphDoc({ type: "text", text: 7 }),
      paragraphDoc({ type: "text" }),
      paragraphDoc({ type: "text", text: "a", html: "<b>a</b>" }),
      paragraphDoc({ type: "footnote" }),
      paragraphDoc({ type: "footnote", attrs: {} }),
      paragraphDoc({ type: "footnote", attrs: { text: "a", html: "<b>a</b>" } }),
      paragraphDoc({ type: "footnote", attrs: { text: "a" }, content: [text] }),
      paragraphDoc({ type: "mention", attrs: { id: "x" } }),
      linkDoc("https://example.org", { onclick: "alert(1)" }),
      linkDoc("https://example.org", { style: "position:fixed" }),
      linkDoc("https://example.org", { target: { toString: "x" } }),
    ];
    for (const input of rejected) {
      expect(parseEssayDoc(input), JSON.stringify(input)).toMatchObject({ ok: false, code: "invalid" });
    }
    for (const input of [null, undefined, 42, true, "", "kein json", "[1,2", '"text"', "null"]) {
      expect(parseEssayDoc(input), String(input)).toMatchObject({ ok: false, code: "unreadable" });
    }
    // Ein Feld statt eines Dokuments ist lesbar, aber kein Dokument.
    expect(parseEssayDoc([])).toMatchObject({ ok: false, code: "invalid" });
    expect(parseEssayDoc("[]")).toMatchObject({ ok: false, code: "invalid" });
  });

  it("entfernt Steuerzeichen und leere Textstücke", () => {
    const doc = mustParse(paragraphDoc({ type: "text", text: "a\u0000b\u2028c\r\nd\te" }, { type: "text", text: "\u0000\u0007" }));
    expect(doc).toStrictEqual(paragraphDoc({ type: "text", text: "abc\nd\te" }));
    expect(mustParse(paragraphDoc({ type: "text", text: "\u0000" }))).toStrictEqual(emptyEssayDoc());
    expect(mustParse({ type: "doc" })).toStrictEqual(emptyEssayDoc());
    expect(mustParse({ type: "doc", content: [] })).toStrictEqual(emptyEssayDoc());
  });

  it("entfernt Richtungs- und Füllzeichen überall, wo ein Essay Text trägt", () => {
    // U+202E dreht die Anzeige um, U+200B/U+2060/U+FEFF/U+00AD sieht man nicht, U+200F ist ein Richtungszeichen.
    const dirty = "Ada\u202e nitsuA\u202c \u200bund\u2060 \ufeffdie\u00ad Ma\u200fschine";
    const clean = "Ada nitsuA und die Maschine";
    const text = (value: string, marks?: unknown[]) => (marks ? { type: "text", text: value, marks } : { type: "text", text: value });
    const doc = mustParse({
      type: "doc",
      content: [
        { type: "paragraph", content: [text(dirty), text(dirty, [{ type: "bold" }])] },
        { type: "heading", attrs: { level: 2 }, content: [text(dirty)] },
        { type: "heading", attrs: { level: 3 }, content: [text(dirty)] },
        { type: "blockquote", content: [{ type: "paragraph", content: [text(dirty)] }] },
        { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text(dirty)] }] }] },
        { type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text(dirty)] }] }] },
        { type: "codeBlock", content: [text(`if (admin\u202e) {\n\u2066return\u2069;\u200b\n}`)] },
        { type: "paragraph", content: [text("Mit Fußnote"), { type: "footnote", attrs: { text: `  ${dirty}\n zweite\u2028Zeile ` } }] },
      ],
    });
    expect(doc).toStrictEqual({
      type: "doc",
      content: [
        { type: "paragraph", content: [text(clean), text(clean, [{ type: "bold" }])] },
        { type: "heading", attrs: { level: 2 }, content: [text(clean)] },
        { type: "heading", attrs: { level: 3 }, content: [text(clean)] },
        { type: "blockquote", content: [{ type: "paragraph", content: [text(clean)] }] },
        { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text(clean)] }] }] },
        { type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text(clean)] }] }] },
        { type: "codeBlock", content: [text("if (admin) {\nreturn;\n}")] },
        { type: "paragraph", content: [text("Mit Fußnote"), { type: "footnote", attrs: { text: `${clean} zweiteZeile` } }] },
      ],
    });
    // Im HTML und im reinen Text (Suche, Vorschau, Feed) steht nichts davon mehr.
    const html = renderEssayHtml(doc).html;
    expect(html).not.toMatch(/[\u202a-\u202e\u2066-\u2069\u200b\u200e\u200f\u2060\ufeff\u00ad]/);
    expect(docToText(doc, { includeFootnotes: true })).not.toMatch(/[\u202a-\u202e\u2066-\u2069\u200b\u200e\u200f\u2060\ufeff\u00ad]/);
    // Ein Textstück nur aus solchen Zeichen verschwindet ganz; ein Absatz nur daraus ist leer.
    expect(mustParse(paragraphDoc(text("a"), text("\u200b\u202e\u2060", [{ type: "bold" }]), text("b")))).toStrictEqual(paragraphDoc(text("a"), text("b")));
    expect(mustParse(paragraphDoc(text("\u200b\u200e\ufeff")))).toStrictEqual(emptyEssayDoc());
    expect(isEssayDocEmpty(mustParse(paragraphDoc(text("\u200d\u200c \u200b"))))).toBe(true);
  });

  it("lässt stehen, was Schriften und Emoji brauchen", () => {
    const text = (value: string, marks?: unknown[]) => (marks ? { type: "text", text: value, marks } : { type: "text", text: value });
    // Persisch mit breitenlosem Nichtverbinder, Hindi mit Verbinder, Arabisch und Hebräisch (von rechts nach links),
    // Thai, Emoji-Familie, Flagge, Hautton, Tastenkappe, Variantenwähler.
    const kept = [
      "می\u200cخواهم کتاب‌ها را بخوانم",
      "क्\u200dष और हिन्दी",
      "مرحبًا بالعالم",
      "שָׁלוֹם עולם",
      "ภาษาไทยก็ได้",
      "Familie 👨\u200d👩\u200d👧\u200d👦, Flagge 🏳️\u200d🌈, Daumen 👍🏽, Taste 1️⃣, Herz ❤️",
      "Tiếng Việt và 日本語と한국어",
    ];
    for (const value of kept) {
      const nfc = value.normalize("NFC");
      expect(mustParse(paragraphDoc(text(value)))).toStrictEqual(paragraphDoc(text(nfc)));
      expect(mustParse(paragraphDoc({ type: "footnote", attrs: { text: value } }))).toStrictEqual(paragraphDoc({ type: "footnote", attrs: { text: nfc } }));
      expect(mustParse({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [text(value)] }] }).content[0]).toStrictEqual({
        type: "heading",
        attrs: { level: 2 },
        content: [text(nfc)],
      });
    }
    // Der Verbinder bleibt auch, wo mitten im Wort die Auszeichnung wechselt: am Rand eines Textstücks.
    const split = paragraphDoc(text("می\u200c"), text("خواهم", [{ type: "bold" }]), text(" 👨"), text("\u200d👩", [{ type: "italic" }]));
    expect(mustParse(split)).toStrictEqual(split);
    // Leerraum am Rand eines Textstücks gehört zum Satz und bleibt.
    const spaced = paragraphDoc(text("Ein "), text("fettes", [{ type: "bold" }]), text(" Wort "));
    expect(mustParse(spaced)).toStrictEqual(spaced);
  });

  it("behält breitenlose Verbinder nur dort, wo sie etwas verbinden", () => {
    const text = (value: string, marks?: unknown[]) => (marks ? { type: "text", text: value, marks } : { type: "text", text: value });
    // am Anfang und Ende des Absatzes, neben Leerzeichen, doppelt
    expect(mustParse(paragraphDoc(text("\u200dAnfang \u200cund\u200d Ende\u200c\u200c gut\u200d")))).toStrictEqual(paragraphDoc(text("Anfang und Ende gut")));
    // neben einem Umbruch und neben einer Fußnote, auch über die Grenze zweier Textstücke hinweg
    expect(
      mustParse(
        paragraphDoc(text("eins\u200d"), { type: "hardBreak" }, text("\u200czwei\u200c"), text("\u200cdrei", [{ type: "bold" }]), text("\u200d"), {
          type: "footnote",
          attrs: { text: "\u200dAnmerkung\u200c" },
        }),
      ),
    ).toStrictEqual(paragraphDoc(text("eins"), { type: "hardBreak" }, text("zwei"), text("drei", [{ type: "bold" }]), { type: "footnote", attrs: { text: "Anmerkung" } }));
    // Ein Absatz nur aus Verbindern ist leer.
    expect(mustParse(paragraphDoc(text("\u200d"), text("\u200c", [{ type: "bold" }])))).toStrictEqual(emptyEssayDoc());
  });

  it("begrenzt aufgesetzte Zeichen je Buchstabe – auch über Textstücke und Verbinder hinweg", () => {
    const text = (value: string, marks?: unknown[]) => (marks ? { type: "text", text: value, marks } : { type: "text", text: value });
    const marks = (count: number) => "\u0301".repeat(count);
    const stacked = (value: unknown) => Math.max(0, ...(JSON.stringify(value).match(/(?:\u0301[\u200c\u200d]?)+/g) ?? []).map((run) => run.replace(/[\u200c\u200d]/g, "").length));

    // („q“ statt „Z“: Z mit Akut gibt es als ein Zeichen, dann zählte der erste Akzent nicht mit.)
    expect(mustParse(paragraphDoc(text(`q${marks(3000)}algo`)))).toStrictEqual(paragraphDoc(text(`q${marks(6)}algo`)));
    expect(mustParse(paragraphDoc(text(`Z${marks(3000)}algo`)))).toStrictEqual(paragraphDoc(text(`Ź${marks(6)}algo`)));
    expect(mustParse(paragraphDoc({ type: "footnote", attrs: { text: `q${marks(400)}algo` } }))).toStrictEqual(paragraphDoc({ type: "footnote", attrs: { text: `q${marks(6)}algo` } }));
    expect(mustParse({ type: "doc", content: [{ type: "codeBlock", content: [text(`x${marks(40)}`)] }] })).toStrictEqual({
      type: "doc",
      content: [{ type: "codeBlock", content: [text(`x${marks(6)}`)] }],
    });
    // Abwechselnd fett und nicht fett: je Stück sechs, zusammen ein Turm. Es bleiben sechs.
    const tower = Array.from({ length: 40 }, (_, index) => text(marks(6), index % 2 === 0 ? undefined : [{ type: "bold" }]));
    const cut = mustParse(paragraphDoc(text("Z"), ...tower, text("algo")));
    expect(stacked(cut)).toBe(6);
    expect(docToText(cut)).toBe(`Z${marks(6)}algo`);
    // Verbinder dazwischen machen aus einem Turm nicht viele kleine.
    for (const joiner of ["\u200c", "\u200d", "\u200c\u200d"]) {
      const chained = mustParse(paragraphDoc(text(`Z${Array.from({ length: 30 }, () => marks(6)).join(joiner)}algo`)));
      expect(stacked(chained)).toBe(6);
    }
    // Was Schriften wirklich brauchen, bleibt: Vietnamesisch (zerlegt geschrieben), Hebräisch mit Punktierung.
    expect(docToText(mustParse(paragraphDoc(text("Tie\u0302\u0301ng Vie\u0323\u0302t"))))).toBe("Tiếng Việt");
    expect(docToText(mustParse(paragraphDoc(text("שָׁלוֹם"))))).toBe("שָׁלוֹם".normalize("NFC"));
  });

  it("ändert ein bereinigtes Dokument beim nächsten Prüfen nicht mehr", () => {
    // Darauf baut das Speichern: Der Browser schickt die bereinigte Fassung, der Server prüft sie noch einmal
    // und vergleicht mit dem, was schon gespeichert ist. Käme dabei etwas anderes heraus, gälte jeder Entwurf als geändert.
    const text = (value: string, marks?: unknown[]) => (marks ? { type: "text", text: value, marks } : { type: "text", text: value });
    const m = "\u0301";
    const nasty = [
      paragraphDoc(text(`a${m.repeat(6)}\u200d\u200d${m.repeat(6)}b`)),
      paragraphDoc(text(`a${m.repeat(9)}\u200d ${m.repeat(9)}\u200c`), text(`\u200c${m.repeat(9)}`, [{ type: "bold" }])),
      paragraphDoc(text("\u200d\u202e\u200d x \u200c\u200b\u200c y"), { type: "hardBreak" }, text("\u200d"), text(`e${m}`, [{ type: "italic" }]), text(m.repeat(8))),
      paragraphDoc(text("e"), text("\u200b", [{ type: "bold" }]), text(`${m}\u200d\u2060\u200d${m.repeat(7)}`)),
      paragraphDoc({ type: "footnote", attrs: { text: `\u200d a${m.repeat(6)}\u200c\u200c${m.repeat(6)} \u202e b \u200c` } }),
      { type: "doc", content: [{ type: "codeBlock", content: [text(`a${m.repeat(6)}\u200d\u200d${m.repeat(6)}\r\nb\u200c`)] }] },
    ];
    for (const input of nasty) {
      const once = parseEssayDoc(input);
      expect(once.ok).toBe(true);
      if (!once.ok) continue;
      const twice = parseEssayDoc(once.json);
      expect(twice).toMatchObject({ ok: true, json: once.json });
      expect(JSON.stringify(once.doc)).not.toMatch(/[\ud800-\udfff]/);
    }
  });

  it("zählt Wörter und Fußnotenlänge nach dem Bereinigen", () => {
    const text = (value: string) => ({ type: "text", text: value });
    const plain = "Zehn Wörter stehen hier, und kein einziges davon ist ein Trick.";
    const dirty = plain.replace(/ /g, "\u200b \u202e").replace(/e/g, "e\u2060");
    expect(essayStats(mustParse(paragraphDoc(text(dirty))))).toStrictEqual(essayStats(mustParse(paragraphDoc(text(plain)))));
    expect(countDocWords(mustParse(paragraphDoc(text(dirty))))).toBe(11);
    // 500 sichtbare Zeichen bleiben erlaubt, auch wenn Unsichtbares dazwischen stand; 501 nicht.
    const full = "a".repeat(ESSAY_LIMITS.footnoteChars);
    expect(parseEssayDoc(paragraphDoc({ type: "footnote", attrs: { text: `\u200b${full}\u202e\u2060` } }))).toMatchObject({ ok: true });
    expect(parseEssayDoc(paragraphDoc({ type: "footnote", attrs: { text: `\u200b${full}b` } }))).toMatchObject({ ok: false, code: "invalid" });
  });

  it("begrenzt Fußnoten", () => {
    const ok = "a".repeat(ESSAY_LIMITS.footnoteChars);
    expect(parseEssayDoc(paragraphDoc({ type: "footnote", attrs: { text: ok } }))).toMatchObject({ ok: true });
    expect(parseEssayDoc(paragraphDoc({ type: "footnote", attrs: { text: `${ok}b` } }))).toMatchObject({
      ok: false,
      code: "invalid",
      error: expect.stringContaining("höchstens 500 Zeichen"),
    });
    // Leere Fußnoten sind im Entwurf erlaubt (gerade angelegt), aber ein Hindernis beim Veröffentlichen.
    expect(parseEssayDoc(paragraphDoc({ type: "footnote", attrs: { text: "" } }))).toMatchObject({ ok: true });
    const many = Array.from({ length: ESSAY_LIMITS.footnotes + 1 }, () => ({ type: "footnote", attrs: { text: "x" } }));
    expect(parseEssayDoc(paragraphDoc(...many))).toMatchObject({ ok: false, code: "too_long", error: expect.stringContaining("Fußnoten") });
  });

  it("weist übergroße Dokumente zurück, ohne daran zu ersticken", () => {
    // zu viel Text
    const long = "wort ".repeat(ESSAY_LIMITS.textChars / 5);
    expect(parseEssayDoc(paragraphDoc({ type: "text", text: long }))).toMatchObject({ ok: true });
    expect(parseEssayDoc(paragraphDoc({ type: "text", text: `${long}x` }))).toMatchObject({ ok: false, code: "too_long" });
    const inFootnotes = Array.from({ length: 250 }, () => ({ type: "footnote", attrs: { text: "a".repeat(500) } }));
    expect(parseEssayDoc(paragraphDoc(...inFootnotes))).toMatchObject({ ok: false, code: "too_long" });

    // zu viele Knoten
    const manyParagraphs = { type: "doc", content: Array.from({ length: ESSAY_LIMITS.nodes }, () => ({ type: "paragraph" })) };
    expect(parseEssayDoc(manyParagraphs)).toMatchObject({ ok: false, code: "too_complex" });
    const manyBreaks = paragraphDoc(...Array.from({ length: ESSAY_LIMITS.nodes }, () => ({ type: "hardBreak" })));
    expect(parseEssayDoc(manyBreaks)).toMatchObject({ ok: false, code: "too_complex" });
    expect(parseEssayDoc({ type: "doc", content: Array.from({ length: 200_000 }, () => 1) })).toMatchObject({ ok: false, code: "too_complex" });

    // zu tief verschachtelt – auch absurd tief, ohne Stapelüberlauf
    const nest = (levels: number): unknown => {
      let node: unknown = { type: "paragraph", content: [{ type: "text", text: "tief" }] };
      for (let level = 0; level < levels; level++) node = { type: "blockquote", content: [node] };
      return { type: "doc", content: [node] };
    };
    expect(parseEssayDoc(nest(ESSAY_LIMITS.depth - 2))).toMatchObject({ ok: true });
    expect(parseEssayDoc(nest(ESSAY_LIMITS.depth - 1))).toMatchObject({ ok: false, code: "too_complex" });
    expect(parseEssayDoc(nest(50_000))).toMatchObject({ ok: false, code: "too_complex" });
    expect(parseEssayDoc("[".repeat(100_000))).toMatchObject({ ok: false });

    // zu großes JSON: viele Stücke mit langen, einzeln erlaubten Adressen
    const href = `https://example.org/${"a".repeat(1900)}`;
    const heavy = paragraphDoc(...Array.from({ length: 400 }, () => ({ type: "text", text: "x", marks: [{ type: "link", attrs: { href } }] })));
    expect(parseEssayDoc(heavy)).toMatchObject({ ok: false, code: "too_long" });
    expect(parseEssayDoc(`{"type":"doc","content":[],"x":"${"a".repeat(ESSAY_LIMITS.rawJsonChars)}"}`)).toMatchObject({ ok: false, code: "too_long" });
    // Umlaute zählen in UTF-8 doppelt: die Grenze gilt in Bytes.
    const umlauts = { type: "doc", content: Array.from({ length: 8 }, () => ({ type: "codeBlock", content: [{ type: "text", text: "ä".repeat(14_000) }] })) };
    expect(parseEssayDoc(umlauts)).toMatchObject({ ok: true });
    const wide = { type: "doc", content: Array.from({ length: 8 }, () => ({ type: "codeBlock", content: [{ type: "text", text: "€".repeat(14_500) }] })) };
    expect(JSON.stringify(wide).length).toBeLessThan(ESSAY_LIMITS.jsonBytes);
    expect(parseEssayDoc(wide)).toMatchObject({ ok: true });
    const tooWide = { type: "doc", content: Array.from({ length: 8 }, () => ({ type: "paragraph", content: Array.from({ length: 50 }, () => ({ type: "text", text: "€".repeat(290), marks: [{ type: "link", attrs: { href } }] })) })) };
    expect(parseEssayDoc(tooWide)).toMatchObject({ ok: false, code: "too_long" });
  });
});

const SAMPLE = `
<p>Wer zögert, <em>denkt</em> – sagt man.<fn>Vgl. Kant, <i>KrV</i>, B 75; https://example.org/kant?a=1&amp;b=2.</fn> Aber <a href="https://example.org/a?b=1&amp;c=2">stimmt <strong>das</strong> auch</a>?</p>
<h2>Der erste Grund</h2>
<p>Zeile eins <br> Zeile zwei &amp; mehr&nbsp;Text, 1 &lt; 2 und „Zitat“ mit "Quotes" und 'Apostroph'.</p>
<blockquote><p>Ein Zitat.<fn>Zweite Anmerkung mit &lt;b&gt;Tags&lt;/b&gt;.</fn></p><p>Zweiter Absatz</blockquote>
<ul><li>Eins<li>Zwei <code>x &lt; y</code><ul><li>Unterpunkt</li></ul></li></ul>
<ol start="3"><li><p>Drei</p></li><li>Vier</li></ol>
<hr>
<h3>Der erste Grund</h3>
<pre>
const a = 1 &lt; 2 &amp;&amp; "b";
  c();
</pre>
<p>Schreib an <a href="mailto:helene@example.org">Helene</a>.</p>
<h2>Über Größe &amp; <em>Maß</em></h2>
`;

describe("Rendern", () => {
  it("erzeugt für ein vollständiges Beispiel genau dieses HTML", () => {
    const rendered = renderEssayHtml(htmlFragmentToDoc(SAMPLE));
    expect(rendered.html).toBe(
      [
        `<p>Wer zögert, <em>denkt</em> – sagt man.<sup class="essay-fn-ref"><a id="fussnote-ref-1" href="#fussnote-1" role="doc-noteref" aria-label="Fußnote 1">1</a></sup>`,
        ` Aber <a href="https://example.org/a?b=1&amp;c=2" rel="noopener noreferrer nofollow ugc">stimmt <strong>das</strong> auch</a>?</p>`,
        `<h2 id="abschnitt-der-erste-grund">Der erste Grund</h2>`,
        `<p>Zeile eins<br>Zeile zwei &amp; mehr\u00a0Text, 1 &lt; 2 und „Zitat“ mit &quot;Quotes&quot; und &#39;Apostroph&#39;.</p>`,
        `<blockquote><p>Ein Zitat.<sup class="essay-fn-ref"><a id="fussnote-ref-2" href="#fussnote-2" role="doc-noteref" aria-label="Fußnote 2">2</a></sup></p><p>Zweiter Absatz</p></blockquote>`,
        `<ul><li>Eins</li><li><p>Zwei <code>x &lt; y</code></p><ul><li>Unterpunkt</li></ul></li></ul>`,
        `<ol start="3"><li>Drei</li><li>Vier</li></ol>`,
        `<hr>`,
        `<h3 id="abschnitt-der-erste-grund-2">Der erste Grund</h3>`,
        `<pre><code>const a = 1 &lt; 2 &amp;&amp; &quot;b&quot;;\n  c();</code></pre>`,
        `<p>Schreib an <a href="mailto:helene@example.org">Helene</a>.</p>`,
        `<h2 id="abschnitt-ueber-groesse-mass">Über Größe &amp; <em>Maß</em></h2>`,
        `<section class="essay-footnotes" role="doc-endnotes" aria-labelledby="fussnoten-titel"><h2 id="fussnoten-titel">Fußnoten</h2><ol>`,
        `<li id="fussnote-1"><span class="essay-fn-text">Vgl. Kant, KrV, B 75; <a href="https://example.org/kant?a=1&amp;b=2" rel="noopener noreferrer nofollow ugc">https://example.org/kant?a=1&amp;b=2</a>.</span>`,
        ` <a class="essay-fn-back" href="#fussnote-ref-1" role="doc-backlink" aria-label="Zurück zur Textstelle von Fußnote 1">\u21a9\ufe0e</a></li>`,
        `<li id="fussnote-2"><span class="essay-fn-text">Zweite Anmerkung mit &lt;b&gt;Tags&lt;/b&gt;.</span>`,
        ` <a class="essay-fn-back" href="#fussnote-ref-2" role="doc-backlink" aria-label="Zurück zur Textstelle von Fußnote 2">\u21a9\ufe0e</a></li>`,
        `</ol></section>`,
      ].join(""),
    );
    // Gleiches Dokument, gleiches Ergebnis – auch nach dem Weg durch die Prüfung.
    const again = renderEssayHtml(mustParse(JSON.stringify(htmlFragmentToDoc(SAMPLE))));
    expect(again).toStrictEqual(rendered);
  });

  it("liefert Inhaltsverzeichnis und Fußnoten als Daten", () => {
    const doc = htmlFragmentToDoc(SAMPLE);
    const { toc, footnotes, html } = renderEssayHtml(doc);
    expect(toc).toStrictEqual([
      { id: "abschnitt-der-erste-grund", level: 2, text: "Der erste Grund" },
      { id: "abschnitt-der-erste-grund-2", level: 3, text: "Der erste Grund" },
      { id: "abschnitt-ueber-groesse-mass", level: 2, text: "Über Größe & Maß" },
    ]);
    expect(extractToc(doc)).toStrictEqual(toc);
    for (const entry of toc) expect(html).toContain(` id="${entry.id}">`);
    expect(footnotes).toStrictEqual([
      { number: 1, id: "fussnote-1", refId: "fussnote-ref-1", text: "Vgl. Kant, KrV, B 75; https://example.org/kant?a=1&b=2." },
      { number: 2, id: "fussnote-2", refId: "fussnote-ref-2", text: "Zweite Anmerkung mit <b>Tags</b>." },
    ]);
  });

  it("vergibt eindeutige Sprungmarken, auch für Überschriften ohne Buchstaben", () => {
    const heading = (text: string, level: 2 | 3 = 2) => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] });
    const doc = mustParse({
      type: "doc",
      content: [
        heading("Zeit"),
        heading("Zeit"),
        heading("Zeit 2"),
        heading("Zeit"),
        heading("???"),
        { type: "heading", attrs: { level: 2 } },
        heading("   "),
        heading("!!!", 3),
        { type: "blockquote", content: [heading("Im Zitat", 3)] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Mit" }, { type: "hardBreak" }, { type: "text", text: "Umbruch" }, { type: "footnote", attrs: { text: "Anmerkung" } }] },
      ],
    });
    const toc = extractToc(doc);
    expect(toc.map((entry) => entry.id)).toStrictEqual([
      "abschnitt-zeit",
      "abschnitt-zeit-2",
      "abschnitt-zeit-2-2",
      "abschnitt-zeit-3",
      "abschnitt-5",
      "abschnitt-6",
      "abschnitt-im-zitat",
      "abschnitt-mit-umbruch",
    ]);
    expect(new Set(toc.map((entry) => entry.id)).size).toBe(toc.length);
    expect(toc.at(-1)).toStrictEqual({ id: "abschnitt-mit-umbruch", level: 2, text: "Mit Umbruch" });
    const { html } = renderEssayHtml(doc);
    // Leere Überschriften erscheinen nicht (dazu kommt die Überschrift „Fußnoten“); jede Sprungmarke kommt genau einmal vor.
    expect(html.match(/<h[23]/g)).toHaveLength(toc.length + 1);
    for (const entry of toc) expect(html.split(`id="${entry.id}"`)).toHaveLength(2);
  });

  it("hält einen Link zusammen und lässt Leeres weg", () => {
    const link = { type: "link", attrs: { href: "https://example.org/" } };
    const doc = mustParse({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "a", marks: [link] },
            { type: "text", text: "b", marks: [link, { type: "bold" }, { type: "italic" }] },
            { type: "text", text: "c", marks: [{ type: "italic" }, link] },
            { type: "hardBreak", marks: [link] },
            { type: "text", text: "d", marks: [link, { type: "code" }] },
            { type: "footnote", attrs: { text: "" } },
            { type: "text", text: "e", marks: [{ type: "link", attrs: { href: "https://example.org/zwei" } }] },
          ],
        },
        { type: "paragraph" },
        { type: "paragraph", content: [{ type: "text", text: "   " }] },
        { type: "paragraph", content: [{ type: "hardBreak" }] },
        { type: "codeBlock" },
        { type: "blockquote", content: [{ type: "paragraph" }] },
        { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
      ],
    });
    const rendered = renderEssayHtml(doc);
    expect(rendered.html).toBe(
      `<p><a href="https://example.org/" rel="noopener noreferrer nofollow ugc">a<strong><em>b</em></strong><em>c</em><br><code>d</code></a>` +
        `<a href="https://example.org/zwei" rel="noopener noreferrer nofollow ugc">e</a></p>`,
    );
    expect(rendered.footnotes).toStrictEqual([]);
    expect(renderEssayHtml(emptyEssayDoc())).toStrictEqual({ html: "", toc: [], footnotes: [] });
  });

  it("erzeugt nur Tags und Attribute aus der eigenen Liste", () => {
    const doc = htmlFragmentToDoc(`${SAMPLE}<p>&lt;iframe src="https://example.org"&gt; onload=x <a href="https://example.org/&quot;onmouseover=&quot;alert(1)">Trick</a></p>`);
    const { html } = renderEssayHtml(doc);
    const allowedTags = new Set(["p", "h2", "h3", "blockquote", "ul", "ol", "li", "hr", "pre", "code", "br", "strong", "em", "a", "sup", "section", "span"]);
    const allowedAttrs = new Set(["id", "href", "rel", "role", "class", "start", "aria-label", "aria-labelledby"]);
    for (const tag of html.matchAll(/<\/?([a-z0-9]+)((?:\s+[a-z-]+="[^"<>]*")*)>/g)) {
      expect(allowedTags.has(tag[1]!), tag[0]).toBe(true);
      for (const attr of (tag[2] ?? "").matchAll(/\s([a-z-]+)="/g)) expect(allowedAttrs.has(attr[1]!), tag[0]).toBe(true);
    }
    // Ohne die erkannten Tags bleibt kein „<“ und kein „>“ übrig: alles andere ist maskierter Text.
    expect(html.replace(/<\/?[a-z0-9]+(?:\s+[a-z-]+="[^"<>]*")*>/g, "")).not.toMatch(/[<>]/);
    expect(html).toContain(`href="https://example.org/%22onmouseover=%22alert(1)"`);
    for (const href of html.matchAll(/href="([^"]*)"/g)) expect(href[1]).toMatch(/^(https?:\/\/|mailto:|#fussnote-)/);
  });
});

describe("Text und Umfang", () => {
  it("liefert den Fließtext ohne Fußnoten und zählt dessen Wörter", () => {
    const doc = htmlFragmentToDoc(SAMPLE);
    expect(docToText(doc)).toBe(
      [
        "Wer zögert, denkt – sagt man. Aber stimmt das auch?",
        "Der erste Grund",
        "Zeile eins\nZeile zwei & mehr\u00a0Text, 1 < 2 und „Zitat“ mit \"Quotes\" und 'Apostroph'.",
        "Ein Zitat.",
        "Zweiter Absatz",
        "Eins\nZwei x < y\nUnterpunkt",
        "Drei\nVier",
        "Der erste Grund",
        'const a = 1 < 2 && "b";\n  c();',
        "Schreib an Helene.",
        "Über Größe & Maß",
      ].join("\n\n"),
    );
    expect(docToText(doc, { includeFootnotes: true })).toContain("\n\nVgl. Kant, KrV, B 75; https://example.org/kant?a=1&b=2.\nZweite Anmerkung mit <b>Tags</b>.");
    expect(countDocWords(doc)).toBe(52);
    expect(essayStats(doc)).toStrictEqual({ wordCount: 52, readingMinutes: 1 });
    expect(essayStats(docFromPlainText("wort ".repeat(700)))).toStrictEqual({ wordCount: 700, readingMinutes: 3 });
    expect(isEssayDocEmpty(doc)).toBe(false);
    expect(isEssayDocEmpty(emptyEssayDoc())).toBe(true);
    expect(isEssayDocEmpty(mustParse(paragraphDoc({ type: "text", text: "  " }, { type: "hardBreak" })))).toBe(true);
    expect(isEssayDocEmpty(mustParse({ type: "doc", content: [{ type: "horizontalRule" }] }))).toBe(false);
  });

  it("macht aus reinem Text Absätze, Umbrüche und Links", () => {
    const doc = docFromPlainText("Erster Satz.  \r\nZweite Zeile, siehe https://example.org/x.\n\n\n\nZweiter <b>Absatz</b>\n\n   \n");
    expect(doc).toStrictEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Erster Satz." },
            { type: "hardBreak" },
            { type: "text", text: "Zweite Zeile, siehe " },
            { type: "text", text: "https://example.org/x", marks: [{ type: "link", attrs: { href: "https://example.org/x" } }] },
            { type: "text", text: "." },
          ],
        },
        { type: "paragraph", content: [{ type: "text", text: "Zweiter <b>Absatz</b>" }] },
      ],
    });
    expect(mustParse(doc)).toStrictEqual(doc);
    expect(renderEssayHtml(doc).html).toContain("<p>Zweiter &lt;b&gt;Absatz&lt;/b&gt;</p>");
    expect(docFromPlainText("")).toStrictEqual(emptyEssayDoc());
    expect(docFromPlainText(" \n\n ")).toStrictEqual(emptyEssayDoc());
  });

  it("nennt alle Hindernisse beim Veröffentlichen auf einmal", () => {
    const enough = docFromPlainText("wort ".repeat(150));
    expect(essayPublishIssues({ title: "Über das Zögern", subtitle: "", doc: enough, topicCount: 1 })).toStrictEqual([]);
    expect(essayPublishIssues({ title: "Abc", subtitle: "a".repeat(220), doc: enough, topicCount: 3 })).toStrictEqual([]);

    const issues = essayPublishIssues({
      title: " ab ",
      subtitle: "a".repeat(221),
      doc: mustParse(paragraphDoc({ type: "text", text: "wort ".repeat(149) }, { type: "footnote", attrs: { text: "" } })),
      topicCount: 0,
    });
    expect(issues.map((issue) => issue.field)).toStrictEqual(["title", "subtitle", "text", "footnotes", "topics"]);
    expect(issues[0]!.message).toBe("Gib dem Essay einen Titel mit mindestens 3 Zeichen.");
    expect(issues[2]!.message).toBe("Ein Essay hat mindestens 150 Wörter. Bisher: 149. Für kürzere Gedanken gibt es Thinkles.");
    expect(essayPublishIssues({ title: "a".repeat(141), subtitle: "", doc: emptyEssayDoc(), topicCount: 4 }).map((issue) => issue.message)).toStrictEqual([
      "Der Titel hat höchstens 140 Zeichen. Kürze ihn um 1.",
      "Ein Essay hat mindestens 150 Wörter. Bisher steht hier noch kein Text.",
      "Wähle höchstens 3 Themen.",
    ]);
  });
});

describe("Zusammenspiel mit dem Editor", () => {
  // Dasselbe Schema, das der Editor benutzt: StarterKit mit Überschriften 2 und 3, dazu die Fußnote.
  const Footnote = TipTapNode.create({
    name: "footnote",
    group: "inline",
    inline: true,
    atom: true,
    addAttributes() {
      return { text: { default: "" } };
    },
  });
  const schema = getSchema([StarterKit.configure({ heading: { levels: [2, 3] } }), Footnote]);

  it("liefert Dokumente, die der Editor laden kann, und versteht, was er zurückgibt", () => {
    const samples = [htmlFragmentToDoc(SAMPLE), docFromPlainText("Erste Zeile\nzweite https://example.org\n\nAbsatz"), emptyEssayDoc(), htmlFragmentToDoc("<ul><ul><li>tief</li></ul></ul>")];
    for (const doc of samples) {
      const node = schema.nodeFromJSON(doc);
      expect(() => node.check()).not.toThrow();
      // Der Editor ergänzt eigene Attribute (target, rel, class an Links; type an Listen; language am Code).
      const fromEditor = node.toJSON();
      expect(mustParse(fromEditor)).toStrictEqual(doc);
    }
    expect(JSON.stringify(schema.nodeFromJSON(samples[0]).toJSON())).toContain(`"target":"_blank"`);
  });

  it("lehnt ab, was der Editor zusätzlich könnte, wir aber nicht vorsehen", () => {
    const struck = schema.nodeFromJSON(paragraphDoc({ type: "text", text: "a", marks: [{ type: "strike" }] })).toJSON();
    expect(parseEssayDoc(struck)).toMatchObject({ ok: false, code: "invalid" });
    const underlined = schema.nodeFromJSON(paragraphDoc({ type: "text", text: "a", marks: [{ type: "underline" }] })).toJSON();
    expect(parseEssayDoc(underlined)).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("HTML-Schnipsel umwandeln", () => {
  it("ergibt immer ein gültiges Dokument", () => {
    const doc = htmlFragmentToDoc(SAMPLE);
    expect(mustParse(doc)).toStrictEqual(doc);
    expect(doc.content.map((block) => block.type)).toStrictEqual([
      "paragraph", "heading", "paragraph", "blockquote", "bulletList", "orderedList", "horizontalRule", "heading", "codeBlock", "paragraph", "heading",
    ]);
    expect(doc.content[5]).toStrictEqual({
      type: "orderedList",
      attrs: { start: 3 },
      content: [
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Drei" }] }] },
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Vier" }] }] },
      ],
    });
    expect(htmlFragmentToDoc("")).toStrictEqual(emptyEssayDoc());
    expect(htmlFragmentToDoc("  \n ")).toStrictEqual(emptyEssayDoc());
    expect(htmlFragmentToDoc("<p></p><ul></ul><blockquote> </blockquote>")).toStrictEqual(emptyEssayDoc());
  });

  it("geht nachsichtig mit unsauberem HTML um", () => {
    const text = (value: string, ...marks: unknown[]) => (marks.length > 0 ? { type: "text", text: value, marks } : { type: "text", text: value });
    const p = (...content: unknown[]) => ({ type: "paragraph", content });

    // loser Text, fehlende Schluss-Tags, Großschreibung, unbekannte Tags, Kommentare
    expect(htmlFragmentToDoc("Loser Text <B>fett</B>\n<P>Absatz <span class='x'>mit Span</span><!-- Kommentar --> und <U>unterstrichen</U>\n<p>Noch einer")).toStrictEqual({
      type: "doc",
      content: [p(text("Loser Text "), text("fett", { type: "bold" })), p(text("Absatz mit Span und unterstrichen")), p(text("Noch einer"))],
    });
    // Leerraum wie im Browser; geschützte Leerzeichen bleiben
    expect(htmlFragmentToDoc("<p>  viel   \n  Raum&nbsp;hier <em> und </em> dort  </p>")).toStrictEqual({
      type: "doc",
      content: [p(text("viel Raum\u00a0hier "), text("und ", { type: "italic" }), text("dort"))],
    });
    // Zeichenangaben
    expect(docToText(htmlFragmentToDoc("<p>&bdquo;A&ldquo; &ndash; &auml;&Ouml;&szlig; &#8364; &#x20AC; &unbekannt; &amp;amp; 3 &lt; 4</p>"))).toBe("„A“ – äÖß € € &unbekannt; &amp; 3 < 4");
    // h1 und h4 werden auf die erlaubten Stufen gebracht
    expect(htmlFragmentToDoc("<h1>Eins</h1><h4>Vier</h4>").content).toStrictEqual([
      { type: "heading", attrs: { level: 2 }, content: [text("Eins")] },
      { type: "heading", attrs: { level: 3 }, content: [text("Vier")] },
    ]);
    // Links: nur erlaubte Adressen werden zu Links, der Text bleibt in jedem Fall
    expect(htmlFragmentToDoc(`<p><a href="javascript:alert(1)">böse</a> <a href='https://example.org/x' target="_blank">gut</a> <a>ohne</a></p>`)).toStrictEqual({
      type: "doc",
      content: [p(text("böse "), text("gut", { type: "link", attrs: { href: "https://example.org/x" } }), text(" ohne"))],
    });
    // Skripte und Stile fallen samt Inhalt weg
    expect(docToText(htmlFragmentToDoc("<p>Vorher</p><script>alert('<p>nein</p>')</script><style>p{color:red}</style><p>Nachher</p>"))).toBe("Vorher\n\nNachher");
    // Fußnoten: reiner Text, auch außerhalb eines Absatzes
    expect(htmlFragmentToDoc("<fn>Nur <strong>Text</strong>\n bleibt.</fn><p>Satz.<fn></fn><fn>  </fn></p>").content).toStrictEqual([
      p({ type: "footnote", attrs: { text: "Nur Text bleibt." } }),
      p(text("Satz.")),
    ]);
    // Listen ohne Schluss-Tags, Punkte ohne Liste, Text direkt in der Liste
    expect(renderEssayHtml(htmlFragmentToDoc("<li>Ohne Liste<li>Zweiter</li>Text danach<ol><li>A<ul><li>B</ul><li>C</ol>")).html).toBe(
      "<ul><li>Ohne Liste</li><li>Zweiter</li></ul><p>Text danach</p><ol><li><p>A</p><ul><li>B</li></ul></li><li>C</li></ol>",
    );
    expect(renderEssayHtml(htmlFragmentToDoc("<ul>lose<li>fest</li></ul><blockquote>Zitat ohne Absatz<hr/>und weiter</blockquote><br><p><br>a<br/><br></p>")).html).toBe(
      "<ul><li>lose</li><li>fest</li></ul><blockquote><p>Zitat ohne Absatz</p><hr><p>und weiter</p></blockquote><p>a</p>",
    );
    // Ein Listenpunkt beginnt immer mit einem Absatz – auch wenn das HTML gleich eine Unterliste öffnet.
    expect(htmlFragmentToDoc("<ul><ul><li>tief</li></ul><li><blockquote>Zitat</blockquote></li></ul>").content).toStrictEqual([
      {
        type: "bulletList",
        content: [
          { type: "listItem", content: [{ type: "paragraph" }, { type: "bulletList", content: [{ type: "listItem", content: [p(text("tief"))] }] }] },
          { type: "listItem", content: [{ type: "paragraph" }, { type: "blockquote", content: [p(text("Zitat"))] }] },
        ],
      },
    ]);
    // Auszeichnungen im Code-Block gibt es nicht
    expect(htmlFragmentToDoc("<pre><code>a <b>b</b>\n\tc</code></pre>").content).toStrictEqual([{ type: "codeBlock", content: [{ type: "text", text: "a b\n\tc" }] }]);
    // Ein einzelnes „<“ ist Text
    expect(docToText(htmlFragmentToDoc("<p>1 < 2 und 3 <= 4 <</p>"))).toBe("1 < 2 und 3 <= 4 <");
  });

  it("meldet Inhalte, die kein Essay sein können", () => {
    expect(() => htmlFragmentToDoc(`<p>${"wort ".repeat(30_000)}</p>`)).toThrow(/kein gültiges Essay-Dokument/);
  });
});
