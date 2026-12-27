/**
 * Prüfung eines Essay-Dokuments. Was aus dem Browser kommt, ist nie vertrauenswürdig: jede
 * Fassung geht durch `parseEssayDoc`, bevor sie gespeichert oder gerendert wird.
 *
 * Zwei Stufen:
 * 1. Ein Durchlauf ohne Rekursion misst Größe, Tiefe und Textmenge. Damit kann ein
 *    absichtlich riesiges oder tief verschachteltes Dokument die eigentliche Prüfung nicht
 *    überlasten.
 * 2. Das zod-Schema lässt nur das feste Vokabular zu (unbekannte Knoten, Auszeichnungen und
 *    Attribute sind Fehler) und liefert die bereinigte Form aus `./types`.
 */
import { z } from "zod";

import { cleanPieces } from "@/lib/text";
import "@/lib/zod-config";

import type {
  EssayBlock,
  EssayBlockquote,
  EssayBulletList,
  EssayCodeBlock,
  EssayDoc,
  EssayFootnote,
  EssayHardBreak,
  EssayHeading,
  EssayHorizontalRule,
  EssayInline,
  EssayListItem,
  EssayMark,
  EssayMarkType,
  EssayOrderedList,
  EssayParagraph,
  EssayText,
} from "./types";

/** Grenzen eines Dokuments. Sie gelten im Editor und auf dem Server gleich. */
export const ESSAY_LIMITS = {
  /** Zeichen in Text und Fußnoten zusammen (rund 20 000 Wörter) */
  textChars: 120_000,
  /** Knoten insgesamt, Textstücke mitgezählt */
  nodes: 20_000,
  /** Verschachtelung, z. B. Liste in Liste in Zitat */
  depth: 16,
  /** Größe des gespeicherten (bereinigten) JSON in Bytes (UTF-8) */
  jsonBytes: 600_000,
  /**
   * Länge eines JSON-Texts von außen, bevor er überhaupt gelesen wird. Großzügiger als
   * `jsonBytes`, weil der Editor Attribute mitschickt, die beim Bereinigen wegfallen.
   */
  rawJsonChars: 1_200_000,
  footnoteChars: 500,
  footnotes: 300,
  hrefChars: 2000,
  /** höchster Startwert einer nummerierten Liste */
  listStart: 9999,
} as const;

/* ─────────────────────────────── Links ─────────────────────────────── */

const LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/**
 * Prüft die Adresse eines Links und gibt sie in bereinigter Schreibweise zurück – oder `null`,
 * wenn sie nicht erlaubt ist. Erlaubt sind nur http, https und mailto. Die Adresse wird so
 * zerlegt, wie es auch der Browser tut; dadurch fallen Tricks wie „java\tscript:“ auf.
 */
export function normalizeEssayHref(input: string): string | null {
  const value = input.trim();
  if (value.length === 0 || value.length > ESSAY_LIMITS.hrefChars) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!LINK_PROTOCOLS.has(url.protocol)) return null;
  if (url.protocol === "mailto:") {
    return /^mailto:[^\s@<>"']+@[^\s@<>"']+$/.test(url.href.split("?")[0] ?? "") ? url.href : null;
  }
  // Zugangsdaten in der Adresse („https://bank.de@boese.example“) dienen fast nur der Täuschung.
  if (!url.hostname || url.username || url.password) return null;
  return url.href.length <= ESSAY_LIMITS.hrefChars ? url.href : null;
}

/* ─────────────────────────────── Meldungen ─────────────────────────────── */

const MESSAGE = {
  link: "Ein Link im Text ist nicht gültig. Erlaubt sind Adressen, die mit https://, http:// oder mailto: beginnen.",
  footnote: `Eine Fußnote ist zu lang. Fußnoten haben höchstens ${ESSAY_LIMITS.footnoteChars} Zeichen.`,
  footnotes: `Der Text hat zu viele Fußnoten. Möglich sind höchstens ${ESSAY_LIMITS.footnotes}.`,
  tooLong: "Der Text ist zu lang für einen Essay. Kürze ihn oder teile ihn in mehrere Essays auf.",
  tooComplex: "Der Text ist zu stark verschachtelt oder zerstückelt. Vereinfache Listen und Zitate und versuch es noch einmal.",
  unreadable: "Der Text konnte nicht gelesen werden. Lade die Seite neu und versuch es noch einmal.",
  shape:
    "Der Text enthält etwas, das in einem Essay nicht vorgesehen ist. Entferne zuletzt eingefügte Inhalte oder füge sie als reinen Text ein.",
} as const;

/** Meldungen, die sich an die schreibende Person richten und unverändert gezeigt werden. */
const USER_MESSAGES = new Set<string>([MESSAGE.link, MESSAGE.footnote]);

/* ─────────────────────────────── Auszeichnungen ─────────────────────────────── */

/**
 * Attribute, die TipTap von sich aus mitschickt (z. B. `target` und `rel` an Links, `language`
 * an Code-Blöcken). Wir kennen sie, benutzen sie aber nie: sie werden geprüft und verworfen.
 */
const ignoredAttr = z.union([z.string().max(200), z.null()]).optional();

const hrefSchema = z
  .string()
  .max(ESSAY_LIMITS.hrefChars, MESSAGE.link)
  .refine((value) => normalizeEssayHref(value) !== null, MESSAGE.link)
  .transform((value) => normalizeEssayHref(value) ?? "");

const markSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("bold") }),
  z.strictObject({ type: z.literal("italic") }),
  z.strictObject({ type: z.literal("code") }),
  z
    .strictObject({
      type: z.literal("link"),
      attrs: z.strictObject({ href: hrefSchema, target: ignoredAttr, rel: ignoredAttr, class: ignoredAttr, title: ignoredAttr }),
    })
    .transform((mark): EssayMark => ({ type: "link", attrs: { href: mark.attrs.href } })),
]);

/** Feste Reihenfolge der Auszeichnungen: so entsteht aus gleichem Inhalt immer gleiches JSON und HTML. */
export const MARK_ORDER: readonly EssayMarkType[] = ["link", "bold", "italic", "code"];

const marksSchema = z
  .array(markSchema)
  .max(MARK_ORDER.length)
  .refine((marks) => new Set(marks.map((mark) => mark.type)).size === marks.length, "Auszeichnung doppelt")
  .transform((marks): EssayMark[] => [...marks].sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type)));

/* ─────────────────────────────── Text und Zeileninhalt ─────────────────────────────── */

/**
 * Text geht durch den gemeinsamen Reiniger aus `@/lib/text` – dieselben Regeln wie für Thinkles und Namen:
 * keine Steuer-, Richtungs- und Füllzeichen, aufgesetzte Zeichen je Buchstabe begrenzt, breitenlose Verbinder
 * nur dort, wo sie etwas verbinden. Gereinigt wird die ganze Zeile auf einmal (`cleanInlineNodes`), nicht das
 * einzelne Textstück: Ein Verbinder am Rand eines fetten Wortteils verbindet mit dem Stück daneben.
 */
const textSchema = z
  .strictObject({ type: z.literal("text"), text: z.string().min(1), marks: marksSchema.optional() })
  .transform((node): EssayText => (node.marks && node.marks.length > 0 ? { type: "text", text: node.text, marks: node.marks } : { type: "text", text: node.text }));

/**
 * Der Text einer Fußnote ist eine Zeile: gereinigt wie der Text des Essays, Umbrüche und mehrfacher Leerraum
 * werden ein Leerzeichen. Das Fenster „Fußnote“ im Editor zählt und übernimmt genau diese Fassung.
 */
export function cleanFootnoteText(input: string): string {
  return cleanPieces([input])[0]!.replace(/\s+/g, " ").trim();
}

const hardBreakSchema = z
  .strictObject({ type: z.literal("hardBreak"), marks: marksSchema.optional() })
  .transform((node): EssayHardBreak => (node.marks && node.marks.length > 0 ? { type: "hardBreak", marks: node.marks } : { type: "hardBreak" }));

const footnoteSchema = z
  .strictObject({
    type: z.literal("footnote"),
    attrs: z.strictObject({
      text: z
        .string()
        .transform(cleanFootnoteText)
        .refine((value) => value.length <= ESSAY_LIMITS.footnoteChars, MESSAGE.footnote),
    }),
    // Eine Fußnote mitten in fettem oder verlinktem Text erbt im Editor dessen Auszeichnung.
    // Der Verweis ist selbst ein Link und darf in keinem anderen stehen: sie wird verworfen.
    marks: marksSchema.optional(),
  })
  .transform((node): EssayFootnote => ({ type: "footnote", attrs: { text: node.attrs.text } }));

const inlineSchema = z.discriminatedUnion("type", [textSchema, hardBreakSchema, footnoteSchema]);

/** ProseMirror lehnt leere Textstücke ab – nach dem Reinigen können welche entstehen. */
function dropEmptyText<T extends { type: string; text?: string }>(nodes: T[]): T[] {
  return nodes.filter((node) => node.type !== "text" || (node.text ?? "").length > 0);
}

/**
 * Reinigt den Text einer Zeile (Absatz, Überschrift) als Ganzes. Umbruch und Fußnote trennen wie ein
 * Zeilenende: Ein Verbinder davor oder dahinter verbindet nichts.
 */
function cleanInlineNodes(nodes: EssayInline[]): EssayInline[] {
  const texts = cleanPieces(nodes.map((node) => (node.type === "text" ? node.text : "\n")));
  return dropEmptyText(nodes.map((node, index) => (node.type === "text" && node.text !== texts[index] ? { ...node, text: texts[index]! } : node)));
}

const inlineContent = z
  .array(inlineSchema)
  .optional()
  .transform((nodes): EssayInline[] => cleanInlineNodes(nodes ?? []));

/* ─────────────────────────────── Blöcke ─────────────────────────────── */

const paragraphSchema = z
  .strictObject({ type: z.literal("paragraph"), content: inlineContent })
  .transform((node): EssayParagraph => (node.content.length > 0 ? { type: "paragraph", content: node.content } : { type: "paragraph" }));

const headingSchema = z
  .strictObject({
    type: z.literal("heading"),
    attrs: z.strictObject({ level: z.union([z.literal(2), z.literal(3)]) }),
    content: inlineContent,
  })
  .transform(
    (node): EssayHeading =>
      node.content.length > 0
        ? { type: "heading", attrs: { level: node.attrs.level }, content: node.content }
        : { type: "heading", attrs: { level: node.attrs.level } },
  );

const horizontalRuleSchema = z.strictObject({ type: z.literal("horizontalRule") }).transform((): EssayHorizontalRule => ({ type: "horizontalRule" }));

const codeBlockSchema = z
  .strictObject({
    type: z.literal("codeBlock"),
    attrs: z.strictObject({ language: ignoredAttr }).optional(),
    content: z.array(z.strictObject({ type: z.literal("text"), text: z.string().min(1) })).optional(),
  })
  .transform((node): EssayCodeBlock => {
    const content = dropEmptyText(cleanPieces((node.content ?? []).map((part) => part.text)).map((text) => ({ type: "text" as const, text })));
    return content.length > 0 ? { type: "codeBlock", content } : { type: "codeBlock" };
  });

/** Die Knoten, die andere Blöcke enthalten, verweisen aufeinander – deshalb als Funktionen (`get`). */
const blockquoteSchema = z
  .strictObject({
    type: z.literal("blockquote"),
    get content() {
      return z.array(blockSchema).min(1);
    },
  })
  .transform((node): EssayBlockquote => ({ type: "blockquote", content: node.content }));

/** Wie im Editor beginnt jeder Listenpunkt mit einem Absatz; danach dürfen weitere Blöcke folgen. */
const listItemSchema = z
  .strictObject({
    type: z.literal("listItem"),
    get content() {
      return z
        .array(blockSchema)
        .min(1)
        .refine((blocks) => blocks[0]?.type === "paragraph", "Ein Listenpunkt beginnt mit einem Absatz");
    },
  })
  .transform((node): EssayListItem => ({ type: "listItem", content: node.content }));

const bulletListSchema = z
  .strictObject({ type: z.literal("bulletList"), content: z.array(listItemSchema).min(1) })
  .transform((node): EssayBulletList => ({ type: "bulletList", content: node.content }));

const orderedListSchema = z
  .strictObject({
    type: z.literal("orderedList"),
    attrs: z
      .strictObject({
        start: z.number().int().min(1).max(ESSAY_LIMITS.listStart).optional(),
        // TipTap schickt `type` mit (Art der Zählung); wir zählen immer mit Ziffern.
        type: ignoredAttr,
      })
      .optional(),
    content: z.array(listItemSchema).min(1),
  })
  .transform((node): EssayOrderedList => {
    const start = node.attrs?.start ?? 1;
    return start === 1 ? { type: "orderedList", content: node.content } : { type: "orderedList", attrs: { start }, content: node.content };
  });

const blockSchema: z.ZodType<EssayBlock> = z.discriminatedUnion("type", [
  paragraphSchema,
  headingSchema,
  blockquoteSchema,
  bulletListSchema,
  orderedListSchema,
  horizontalRuleSchema,
  codeBlockSchema,
]);

/**
 * Das zod-Schema des Dokuments. Für Eingaben von außen immer `parseEssayDoc` benutzen: nur dort
 * gelten zusätzlich die Grenzen für Größe, Tiefe und Textmenge.
 */
export const essayDocSchema: z.ZodType<EssayDoc> = z
  .strictObject({ type: z.literal("doc"), content: z.array(blockSchema).optional() })
  .transform((node): EssayDoc => ({ type: "doc", content: node.content && node.content.length > 0 ? node.content : [{ type: "paragraph" }] }));

/* ─────────────────────────────── Vorprüfung ─────────────────────────────── */

type Preflight = { ok: true } | { ok: false; code: EssayDocErrorCode; error: string };

/** Misst das rohe Dokument, ohne sich selbst rekursiv aufzurufen. */
function preflight(root: unknown): Preflight {
  let nodes = 0;
  let textChars = 0;
  let footnotes = 0;
  const stack: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 0 }];

  while (stack.length > 0) {
    const { value, depth } = stack.pop()!;
    nodes += 1;
    if (nodes > ESSAY_LIMITS.nodes) return { ok: false, code: "too_complex", error: MESSAGE.tooComplex };
    if (depth > ESSAY_LIMITS.depth) return { ok: false, code: "too_complex", error: MESSAGE.tooComplex };
    if (typeof value !== "object" || value === null || Array.isArray(value)) continue;

    const node = value as Record<string, unknown>;
    if (typeof node.text === "string") textChars += node.text.length;
    if (node.type === "footnote") {
      footnotes += 1;
      const attrs = node.attrs as Record<string, unknown> | null | undefined;
      if (attrs && typeof attrs === "object" && typeof attrs.text === "string") textChars += attrs.text.length;
    }
    if (textChars > ESSAY_LIMITS.textChars) return { ok: false, code: "too_long", error: MESSAGE.tooLong };
    if (footnotes > ESSAY_LIMITS.footnotes) return { ok: false, code: "too_long", error: MESSAGE.footnotes };
    if (Array.isArray(node.marks) && node.marks.length > MARK_ORDER.length) return { ok: false, code: "invalid", error: MESSAGE.shape };

    if (Array.isArray(node.content)) {
      if (nodes + node.content.length > ESSAY_LIMITS.nodes) return { ok: false, code: "too_complex", error: MESSAGE.tooComplex };
      for (const child of node.content) stack.push({ value: child, depth: depth + 1 });
    }
  }
  return { ok: true };
}

function utf8Bytes(text: string): number {
  // Ein Zeichen braucht höchstens drei Bytes: meistens genügt deshalb die Länge.
  if (text.length * 3 <= ESSAY_LIMITS.jsonBytes) return text.length;
  return new TextEncoder().encode(text).length;
}

type Issue = z.core.$ZodIssue;

function findUserMessage(issues: readonly Issue[]): string | null {
  for (const issue of issues) {
    if (USER_MESSAGES.has(issue.message)) return issue.message;
    if (issue.code === "invalid_union") {
      for (const branch of issue.errors) {
        const nested = findUserMessage(branch);
        if (nested) return nested;
      }
    }
  }
  return null;
}

/* ─────────────────────────────── Öffentliche Funktion ─────────────────────────────── */

export type EssayDocErrorCode = "unreadable" | "too_long" | "too_complex" | "invalid";

export type ParsedEssayDoc =
  | {
      ok: true;
      doc: EssayDoc;
      /** das bereinigte Dokument als JSON – genau so wird es gespeichert */
      json: string;
    }
  | {
      ok: false;
      code: EssayDocErrorCode;
      /** Meldung für die Oberfläche */
      error: string;
      /** Fundstelle für die Fehlersuche, z. B. „content.3.marks.0.attrs.href“ */
      detail?: string;
    };

/**
 * Prüft ein Dokument von außen (Objekt oder JSON-Text) und liefert die bereinigte Form.
 * Wirft nie; ein abgelehntes Dokument kommt als `{ ok: false, error }` zurück.
 */
export function parseEssayDoc(input: unknown): ParsedEssayDoc {
  let raw = input;
  if (typeof input === "string") {
    if (input.length > ESSAY_LIMITS.rawJsonChars) return { ok: false, code: "too_long", error: MESSAGE.tooLong };
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, code: "unreadable", error: MESSAGE.unreadable };
    }
  }
  if (typeof raw !== "object" || raw === null) return { ok: false, code: "unreadable", error: MESSAGE.unreadable };

  const measured = preflight(raw);
  if (!measured.ok) return measured;

  const parsed = essayDocSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      code: "invalid",
      error: findUserMessage(parsed.error.issues) ?? MESSAGE.shape,
      detail: first ? `${first.path.join(".")}: ${first.message}` : undefined,
    };
  }

  const json = JSON.stringify(parsed.data);
  if (utf8Bytes(json) > ESSAY_LIMITS.jsonBytes) return { ok: false, code: "too_long", error: MESSAGE.tooLong };
  return { ok: true, doc: parsed.data, json };
}
