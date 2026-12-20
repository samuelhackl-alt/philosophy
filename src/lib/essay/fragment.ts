/**
 * Wandelt einfache HTML-Schnipsel in ein Essay-Dokument – gedacht für Beispielinhalte und andere
 * Texte, die wir selbst schreiben. Kein Ersatz für eine Prüfung: am Ende läuft das Ergebnis
 * trotzdem durch `parseEssayDoc`.
 *
 * Verstanden werden: p, h2, h3, blockquote, ul / ol / li, em / i, strong / b, code, a[href], hr,
 * br, pre und <fn>…</fn> für Fußnoten. Der kleine Parser ist nachsichtig: fehlende Schluss-Tags
 * werden ergänzt, loser Text wird zu Absätzen, unbekannte Tags fallen weg (ihr Text bleibt).
 */
import { ESSAY_LIMITS, normalizeEssayHref, parseEssayDoc } from "./schema";
import type { EssayBlock, EssayDoc, EssayInline, EssayListItem, EssayMark, EssayMarkType } from "./types";

/* ─────────────────────────────── Zeichen und Tags lesen ─────────────────────────────── */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", shy: "\u00ad",
  ndash: "–", mdash: "—", hellip: "…", bdquo: "„", ldquo: "“", rdquo: "”", sbquo: "‚", lsquo: "‘", rsquo: "’",
  laquo: "«", raquo: "»", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß",
  euro: "€", copy: "©", sect: "§", deg: "°", times: "×", middot: "·", thinsp: "\u2009",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,10});/g, (match, body: string) => {
    if (body.startsWith("#")) {
      const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body] ?? match;
  });
}

type Token =
  | { kind: "text"; text: string }
  | { kind: "open"; name: string; attrs: Record<string, string>; selfClosing: boolean }
  | { kind: "close"; name: string };

const TOKEN_PATTERN = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</gi;
const ATTR_PATTERN = /([a-zA-Z][a-zA-Z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;

function tokenize(html: string): Token[] {
  const tokens: Token[] = [];
  for (const match of html.matchAll(TOKEN_PATTERN)) {
    const [whole, slash, name, rest] = match;
    if (name === undefined) {
      // Kommentare und <!doctype> fallen weg; alles andere ist Text (auch ein einzelnes „<“).
      if (!whole.startsWith("<!")) tokens.push({ kind: "text", text: whole });
      continue;
    }
    const tag = name.toLowerCase();
    if (slash) {
      tokens.push({ kind: "close", name: tag });
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const attr of (rest ?? "").matchAll(ATTR_PATTERN)) {
      attrs[attr[1]!.toLowerCase()] = decodeEntities(attr[2] ?? attr[3] ?? attr[4] ?? "");
    }
    tokens.push({ kind: "open", name: tag, attrs, selfClosing: /\/\s*$/.test(rest ?? "") });
  }
  return tokens;
}

/* ─────────────────────────────── Dokument aufbauen ─────────────────────────────── */

type Container =
  | { type: "doc"; content: EssayBlock[] }
  | { type: "blockquote"; content: EssayBlock[] }
  | { type: "listItem"; content: EssayBlock[] }
  | { type: "bulletList"; content: EssayListItem[]; /** von einem <li> ohne Liste geöffnet */ implicit?: boolean }
  | { type: "orderedList"; start: number; content: EssayListItem[] };

type Line =
  | { type: "paragraph"; content: EssayInline[] }
  | { type: "heading"; level: 2 | 3; content: EssayInline[] }
  | { type: "codeBlock"; text: string };

const MARK_TAGS: Record<string, EssayMarkType> = { strong: "bold", b: "bold", em: "italic", i: "italic", code: "code", a: "link" };
const HEADING_LEVELS: Record<string, 2 | 3> = { h1: 2, h2: 2, h3: 3, h4: 3, h5: 3, h6: 3 };
/** Tags, deren Inhalt nicht zum Text gehört. */
const SKIPPED_CONTENT = new Set(["script", "style", "template", "head", "title"]);
/** Tags, die einen Absatz beenden, ohne selbst etwas zu bedeuten. */
const BLOCK_BOUNDARIES = new Set(["div", "section", "article", "header", "footer", "main", "figure", "figcaption", "table", "tr", "td", "th"]);

/** Ein Listenpunkt beginnt im Dokument immer mit einem Absatz – notfalls mit einem leeren. */
function listItem(content: EssayBlock[]): EssayListItem {
  return { type: "listItem", content: content[0]?.type === "paragraph" ? content : [{ type: "paragraph" }, ...content] };
}

const TRAILING_SPACE = /[ \t\n\r\f]+$/;

class Builder {
  private readonly root: { type: "doc"; content: EssayBlock[] } = { type: "doc", content: [] };
  private readonly stack: Container[] = [this.root];
  private line: Line | null = null;
  /** offene Auszeichnungen; `mark` ist null, wenn das Tag nichts bewirkt (z. B. Link ohne gültige Adresse) */
  private readonly marks: Array<{ tag: string; mark: EssayMark | null }> = [];
  private footnote: string | null = null;
  private skipping: string | null = null;

  private get top(): Container {
    return this.stack[this.stack.length - 1]!;
  }

  /* ── Blöcke ── */

  /** Der Behälter, in den der nächste Block gehört. In einer Liste ohne offenen Punkt entsteht einer. */
  private blockTarget(): EssayBlock[] {
    this.closeImplicitList();
    const top = this.top;
    if (top.type === "bulletList" || top.type === "orderedList") {
      const item: Container = { type: "listItem", content: [] };
      this.stack.push(item);
      return item.content;
    }
    return top.content;
  }

  private closeLine(): void {
    const line = this.line;
    if (!line) return;
    this.line = null;
    if (line.type === "codeBlock") {
      const text = line.text.replace(/^\n/, "").replace(/\s+$/, "");
      if (text) this.blockTarget().push({ type: "codeBlock", content: [{ type: "text", text }] });
      return;
    }
    const content = trimInlines(line.content);
    if (content.length === 0) return;
    this.blockTarget().push(line.type === "heading" ? { type: "heading", attrs: { level: line.level }, content } : { type: "paragraph", content });
  }

  private openLine(line: Line): void {
    this.closeLine();
    this.line = line;
  }

  private inlineTarget(): EssayInline[] | null {
    if (!this.line) this.line = { type: "paragraph", content: [] };
    return this.line.type === "codeBlock" ? null : this.line.content;
  }

  private pushContainer(container: Container): void {
    this.closeLine();
    this.closeImplicitList();
    this.stack.push(container);
  }

  /** Eine Liste, die nur ein loses <li> geöffnet hat, endet mit dem ersten Inhalt, der kein Punkt ist. */
  private closeImplicitList(): void {
    const top = this.top;
    if (top.type === "bulletList" && top.implicit) this.popContainer();
  }

  /** Schließt den obersten Behälter und hängt ihn – sofern er Inhalt hat – in den darunter. */
  private popContainer(): void {
    this.closeLine();
    if (this.stack.length <= 1) return;
    const done = this.stack.pop()!;
    if (done.type === "doc" || done.content.length === 0) return;
    const parent = this.top;
    const parentIsList = parent.type === "bulletList" || parent.type === "orderedList";

    if (done.type === "listItem") {
      // Ein Punkt ohne Liste darum (kommt nur bei kaputtem HTML vor) gibt seinen Inhalt weiter.
      if (parentIsList) parent.content.push(listItem(done.content));
      else parent.content.push(...done.content);
      return;
    }

    let block: EssayBlock;
    if (done.type === "blockquote") block = { type: "blockquote", content: done.content };
    else if (done.type === "bulletList") block = { type: "bulletList", content: done.content };
    else block = done.start > 1 ? { type: "orderedList", attrs: { start: done.start }, content: done.content } : { type: "orderedList", content: done.content };

    if (parentIsList) parent.content.push(listItem([block]));
    else parent.content.push(block);
  }

  /** Schließt Behälter bis einschließlich des nächsten mit einem der Typen. Gibt es keinen, passiert nichts. */
  private closeContainer(types: Array<Container["type"]>): void {
    const index = this.stack.findLastIndex((container) => types.includes(container.type));
    if (index <= 0) return;
    while (this.stack.length > index) this.popContainer();
  }

  /* ── Zeileninhalt ── */

  private activeMarks(): EssayMark[] | undefined {
    const byType = new Map<EssayMarkType, EssayMark>();
    for (const entry of this.marks) if (entry.mark) byType.set(entry.mark.type, entry.mark);
    return byType.size > 0 ? [...byType.values()] : undefined;
  }

  private addText(raw: string): void {
    if (this.footnote !== null) {
      this.footnote += decodeEntities(raw);
      return;
    }
    if (this.line?.type === "codeBlock") {
      this.line.text += decodeEntities(raw);
      return;
    }
    // Wie im Browser: jede Folge von Leerraum zählt als ein Leerzeichen. Geschützte Leerzeichen
    // (&nbsp;) werden erst danach entschlüsselt und bleiben deshalb erhalten.
    let text = decodeEntities(raw.replace(/[ \t\n\r\f]+/g, " "));
    if (!this.line && text.trim() === "") return;
    const target = this.inlineTarget();
    if (!target) return;
    const last = target[target.length - 1];
    if (text.startsWith(" ") && (!last || last.type === "hardBreak" || (last.type === "text" && last.text.endsWith(" ")))) text = text.slice(1);
    if (!text) return;
    const marks = this.activeMarks();
    // Gleich ausgezeichnete Nachbarn (z. B. vor und nach einem unbekannten Tag) werden ein Stück.
    if (last?.type === "text" && JSON.stringify(last.marks ?? []) === JSON.stringify(marks ?? [])) {
      target[target.length - 1] = { ...last, text: last.text + text };
      return;
    }
    target.push(marks ? { type: "text", text, marks } : { type: "text", text });
  }

  /* ── Tags ── */

  open(name: string, attrs: Record<string, string>, selfClosing: boolean): void {
    if (this.skipping) return;
    if (SKIPPED_CONTENT.has(name)) {
      if (!selfClosing) this.skipping = name;
      return;
    }
    if (this.footnote !== null) return;

    if (name === "p") return this.openLine({ type: "paragraph", content: [] });
    if (name in HEADING_LEVELS) return this.openLine({ type: "heading", level: HEADING_LEVELS[name]!, content: [] });
    if (name === "pre") return this.openLine({ type: "codeBlock", text: "" });
    if (name === "blockquote") return this.pushContainer({ type: "blockquote", content: [] });
    if (name === "ul") return this.pushContainer({ type: "bulletList", content: [] });
    if (name === "ol") {
      const start = Number.parseInt(attrs.start ?? "1", 10);
      return this.pushContainer({ type: "orderedList", start: start >= 1 && start <= ESSAY_LIMITS.listStart ? start : 1, content: [] });
    }
    if (name === "li") {
      this.closeLine();
      // Ein neuer Punkt beendet den vorigen – es sei denn, dazwischen wurde eine Unterliste geöffnet.
      if (this.top.type === "listItem") this.popContainer();
      if (this.top.type !== "bulletList" && this.top.type !== "orderedList") this.stack.push({ type: "bulletList", content: [], implicit: true });
      this.stack.push({ type: "listItem", content: [] });
      return;
    }
    if (name === "hr") {
      this.closeLine();
      this.blockTarget().push({ type: "horizontalRule" });
      return;
    }
    if (name === "br") {
      if (this.line?.type === "codeBlock") this.line.text += "\n";
      else if (this.line) {
        // Leerraum vor einem Umbruch ist nie sichtbar.
        const last = this.line.content[this.line.content.length - 1];
        if (last?.type === "text") {
          const text = last.text.replace(TRAILING_SPACE, "");
          if (text) this.line.content[this.line.content.length - 1] = { ...last, text };
          else this.line.content.pop();
        }
        this.line.content.push({ type: "hardBreak" });
      }
      return;
    }
    if (name === "fn") {
      if (!selfClosing) this.footnote = "";
      return;
    }
    if (BLOCK_BOUNDARIES.has(name)) return this.closeLine();

    const markType = MARK_TAGS[name];
    if (!markType || this.line?.type === "codeBlock") return;
    let mark: EssayMark | null;
    if (markType === "link") {
      const href = normalizeEssayHref(attrs.href ?? "");
      mark = href ? { type: "link", attrs: { href } } : null;
    } else {
      mark = { type: markType };
    }
    this.marks.push({ tag: name, mark });
  }

  close(name: string): void {
    if (this.skipping) {
      if (this.skipping === name) this.skipping = null;
      return;
    }
    if (name === "fn") {
      if (this.footnote === null) return;
      const text = this.footnote.replace(/\s+/g, " ").trim().slice(0, ESSAY_LIMITS.footnoteChars);
      this.footnote = null;
      if (text) this.inlineTarget()?.push({ type: "footnote", attrs: { text } });
      return;
    }
    if (this.footnote !== null) return;

    if (name === "p" || name === "pre" || name in HEADING_LEVELS || BLOCK_BOUNDARIES.has(name)) return this.closeLine();
    if (name === "blockquote") return this.closeContainer(["blockquote"]);
    if (name === "ul" || name === "ol") return this.closeContainer(["bulletList", "orderedList"]);
    if (name === "li") return this.closeContainer(["listItem"]);

    const index = this.marks.findLastIndex((entry) => entry.tag === name);
    if (index >= 0) this.marks.splice(index, 1);
  }

  text(raw: string): void {
    if (!this.skipping) this.addText(raw);
  }

  finish(): EssayDoc {
    while (this.stack.length > 1) this.popContainer();
    this.closeLine();
    return { type: "doc", content: this.root.content.length > 0 ? this.root.content : [{ type: "paragraph" }] };
  }
}

/** Entfernt Leerraum und Umbrüche am Anfang und Ende einer Zeile. */
function trimInlines(content: EssayInline[]): EssayInline[] {
  const result = [...content];
  while (result.length > 0) {
    const last = result[result.length - 1]!;
    if (last.type === "hardBreak") {
      result.pop();
      continue;
    }
    if (last.type !== "text") break;
    const text = last.text.replace(TRAILING_SPACE, "");
    if (text === last.text) break;
    if (text) {
      result[result.length - 1] = { ...last, text };
      break;
    }
    result.pop();
  }
  while (result[0]?.type === "hardBreak") result.shift();
  return result;
}

/**
 * Macht aus einem HTML-Schnipsel ein gültiges Essay-Dokument.
 *
 * @throws Error, wenn das Ergebnis die Grenzen eines Essays sprengt (z. B. viel zu langer Text).
 *         Das ist ein Fehler im gelieferten Inhalt und soll beim Einspielen sofort auffallen.
 */
export function htmlFragmentToDoc(html: string): EssayDoc {
  const builder = new Builder();
  for (const token of tokenize(html)) {
    if (token.kind === "text") builder.text(token.text);
    else if (token.kind === "open") {
      builder.open(token.name, token.attrs, token.selfClosing);
      if (token.selfClosing && token.name !== "br" && token.name !== "hr") builder.close(token.name);
    } else builder.close(token.name);
  }
  const parsed = parseEssayDoc(builder.finish());
  if (!parsed.ok) throw new Error(`Aus dem HTML-Schnipsel entsteht kein gültiges Essay-Dokument: ${parsed.error}${parsed.detail ? ` (${parsed.detail})` : ""}`);
  return parsed.doc;
}
