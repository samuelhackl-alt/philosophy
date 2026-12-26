/**
 * Reine Logik des Essay-Editors: Adressen von Links, das Dokument aus dem Editor in die
 * geprüfte Form bringen, erkennen, ob etwas zu speichern ist, die Texte des Speicherzustands,
 * die Prüfliste vor dem Veröffentlichen und die Zustände in der Übersicht „Entwürfe“.
 * Nichts hier fasst den Browser an – alles ist in tests/unit/editor.test.ts geprüft.
 */
import { limits } from "@/config/site";
import { type EssayDoc, type EssayPublishIssue, essayPublishIssues, normalizeEssayHref, type ParsedEssayDoc, parseEssayDoc } from "@/lib/essay";
import { formatReadingTime, plural } from "@/lib/format";
import { cleanLine } from "@/lib/text";

/* ─────────────────────────────── Links ─────────────────────────────── */

const HAS_SCHEME = /^(https?:\/\/|mailto:)/i;
const LOOKS_LIKE_MAIL = /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/;

/**
 * Macht aus dem, was jemand in das Feld „Adresse“ tippt, eine erlaubte Adresse – oder `null`.
 * „beispiel.org“ wird zu „https://beispiel.org/“, „ich@beispiel.org“ zu „mailto:…“. Alles
 * andere entscheidet `normalizeEssayHref` (nur http, https und mailto).
 */
export function normalizeLinkInput(input: string): string | null {
  const value = input.trim();
  if (value.length === 0 || /\s/.test(value)) return null;
  if (HAS_SCHEME.test(value)) return normalizeEssayHref(value);
  if (LOOKS_LIKE_MAIL.test(value)) return normalizeEssayHref(`mailto:${value}`);
  // Ohne Punkt ist es kein Name im Netz („test“, „javascript:…“) – lieber nachfragen als raten.
  if (!/^[^/?#]+\.[^/?#]{2,}/.test(value)) return null;
  return normalizeEssayHref(`https://${value}`);
}

/* ─────────────────────────────── Eingefügtes ─────────────────────────────── */

/**
 * Überschriften aus eingefügtem HTML auf die zwei Ebenen des Essays abbilden: h1 und h2 werden
 * zur Überschrift (h2), h3 bis h6 zur Zwischenüberschrift (h3).
 */
export function mapPastedHeadings(html: string): string {
  return html.replace(/<(\/?)h([1-6])(?=[\s>/])/gi, (_match, slash: string, level: string) => `<${slash}h${Number(level) <= 2 ? 2 : 3}`);
}

/**
 * Eingefügtes HTML vorbereiten, bevor der Editor es liest: Skripte und Stilangaben samt Inhalt
 * fallen weg, ebenso Ereignis-Attribute (onclick …) an allen Tags; Überschriften werden auf die
 * zwei Ebenen des Essays abgebildet. Was danach noch fremd ist (Bilder, Tabellen, Farben),
 * sortiert der Editor selbst aus, weil sein Schema nur das Vokabular des Essays kennt.
 */
export function tidyPastedHtml(html: string): string {
  const withoutCode = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "").replace(/<\/?(script|style)\b[^>]*>/gi, "");
  const withoutHandlers = withoutCode.replace(/<[a-zA-Z][^<>]*>/g, (tag) => tag.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ""));
  return mapPastedHeadings(withoutHandlers);
}

/* ─────────────────────────────── Dokument aus dem Editor ─────────────────────────────── */

type RawNode = { type?: unknown; attrs?: unknown; marks?: unknown; content?: unknown; text?: unknown };

const KNOWN_MARKS = new Set(["bold", "italic", "code", "link"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tidyMarks(marks: unknown): unknown[] | undefined {
  if (!Array.isArray(marks)) return undefined;
  const kept: unknown[] = [];
  const seen = new Set<string>();
  for (const mark of marks) {
    if (!isRecord(mark) || typeof mark.type !== "string" || !KNOWN_MARKS.has(mark.type) || seen.has(mark.type)) continue;
    if (mark.type === "link") {
      const href = isRecord(mark.attrs) && typeof mark.attrs.href === "string" ? normalizeEssayHref(mark.attrs.href) : null;
      // Ein Link mit unbrauchbarer Adresse bleibt als Text stehen, statt das Speichern zu verhindern.
      if (!href) continue;
      kept.push({ type: "link", attrs: { href } });
    } else {
      kept.push({ type: mark.type });
    }
    seen.add(mark.type);
  }
  return kept.length > 0 ? kept : undefined;
}

function isEmptyParagraph(node: unknown): boolean {
  return isRecord(node) && node.type === "paragraph" && (!Array.isArray(node.content) || node.content.length === 0);
}

/**
 * Bringt das JSON aus dem Editor (`editor.getJSON()`) in die Form, die der Server speichert:
 * nur bekannte Auszeichnungen, Links mit geprüfter Adresse, keine leeren Absätze am Ende (der
 * Editor hängt dort von sich aus einen an). Danach prüft `parseEssayDoc` wie auf dem Server.
 * Ohne Rekursion, damit auch ein sehr tief verschachteltes Dokument nur abgelehnt wird.
 */
export function serializeEditorDoc(raw: unknown): ParsedEssayDoc {
  if (!isRecord(raw) || raw.type !== "doc") return parseEssayDoc(raw);

  const root: Record<string, unknown> = { type: "doc" };
  const stack: Array<{ source: RawNode; target: Record<string, unknown>; depth: number }> = [{ source: raw, target: root, depth: 0 }];
  let visited = 0;

  while (stack.length > 0) {
    const { source, target, depth } = stack.pop()!;
    visited += 1;
    // Zu groß oder zu tief: unverändert prüfen lassen – `parseEssayDoc` nennt den Grund.
    if (visited > 40_000 || depth > 40) return parseEssayDoc(raw);
    if (!Array.isArray(source.content)) continue;
    const children: unknown[] = [];
    for (const child of source.content) {
      if (!isRecord(child)) {
        children.push(child);
        continue;
      }
      const copy: Record<string, unknown> = { type: child.type };
      if (child.attrs !== undefined && child.attrs !== null) copy.attrs = child.attrs;
      if (typeof child.text === "string") copy.text = child.text;
      const marks = tidyMarks(child.marks);
      if (marks) copy.marks = marks;
      children.push(copy);
      stack.push({ source: child, target: copy, depth: depth + 1 });
    }
    target.content = children;
  }

  const blocks = Array.isArray(root.content) ? root.content : [];
  while (blocks.length > 1 && isEmptyParagraph(blocks[blocks.length - 1])) blocks.pop();
  return parseEssayDoc(root);
}

/* ─────────────────────────────── Gibt es etwas zu speichern? ─────────────────────────────── */

export type DraftContent = { title: string; subtitle: string; docJson: string; topicIds: string[] };

/**
 * Ein Schlüssel für den Inhalt einer Fassung. Zwei Fassungen mit gleichem Schlüssel sind für
 * den Server dieselbe: Leerraum am Rand von Titel und Untertitel zählt nicht.
 */
export function draftKey(draft: DraftContent): string {
  return JSON.stringify([cleanLine(draft.title), cleanLine(draft.subtitle), draft.docJson, draft.topicIds]);
}

/** Die Fassung auf dem Server, wie eine Antwort sie mitbringt (`EssayEditState`). */
export type StoredDraft = { title: string; subtitle: string; doc: EssayDoc; topicIds: string[] };

/** Derselbe Schlüssel für eine Fassung, die vom Server kommt. */
export function storedDraftKey(stored: StoredDraft): string {
  const parsed = parseEssayDoc(stored.doc);
  return draftKey({ title: stored.title, subtitle: stored.subtitle, docJson: parsed.ok ? parsed.json : JSON.stringify(stored.doc), topicIds: stored.topicIds });
}

/**
 * Ein kurzer Fingerabdruck eines Schlüssels (Länge und zwei verschränkte 32-Bit-Summen). Damit
 * lassen sich abgeschickte Fassungen merken, ohne jede in voller Länge im Speicher zu halten.
 */
export function draftFingerprint(key: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < key.length; index += 1) {
    const code = key.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${key.length}:${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`;
}

/**
 * Meldet der Server einen Konflikt, kann der „andere“ Stand die eigene Sendung sein: sie kam an,
 * nur ihre Antwort ging verloren (Funkloch, Tunnel). `sent` sind die Fingerabdrücke der Fassungen,
 * die abgeschickt wurden, ohne dass eine Antwort kam.
 */
export function isOwnLostSave(sent: ReadonlySet<string>, stored: StoredDraft): boolean {
  return sent.size > 0 && sent.has(draftFingerprint(storedDraftKey(stored)));
}

/* ─────────────────────────────── Speicherzustand ─────────────────────────────── */

export type SaveFailureCode = "conflict" | "signed_out" | "rate" | "invalid" | "not_found" | "network";

export type SaveView =
  /** alles liegt auf dem Server */
  | { kind: "saved"; savedAt: number }
  /** geändert; das Speichern steht an oder läuft */
  | { kind: "saving" }
  | { kind: "error"; code: SaveFailureCode; message: string };

/** Die kurze Zeile in der Leiste. */
export function saveLabel(view: SaveView): string {
  if (view.kind === "saved") return "Gespeichert";
  if (view.kind === "saving") return "Speichert …";
  return "Nicht gespeichert";
}

/** true, solange Änderungen noch nicht auf dem Server liegen (Schutz beim Verlassen). */
export function hasUnsavedWork(view: SaveView): boolean {
  return view.kind !== "saved";
}

/** Fehler, bei denen ein späterer Versuch von selbst Erfolg haben kann. */
export function retriesByItself(code: SaveFailureCode): boolean {
  return code === "network" || code === "rate";
}

export const NETWORK_ERROR = "Keine Verbindung zum Server. Dein Text bleibt hier stehen; sobald die Verbindung wieder da ist, wird er gespeichert.";

/** Frühestens so oft wird „Gespeichert“ vorgelesen, wenn nichts Besonderes vorausging. */
export const ANNOUNCE_EVERY_MS = 45_000;

/**
 * Was Screenreader beim Wechsel des Speicherzustands hören. Fehler immer; „Gespeichert“ nach
 * einem Fehler oder auf ausdrücklichen Wunsch sofort, sonst höchstens alle 45 Sekunden – beim
 * Schreiben wird ständig gespeichert, das soll nicht jedes Mal dazwischenreden.
 */
export function saveAnnouncement(previous: SaveView, next: SaveView, options: { now: number; lastAnnouncedAt: number; requested?: boolean }): string | null {
  if (next.kind === "error") {
    return previous.kind === "error" && previous.message === next.message ? null : `Nicht gespeichert. ${next.message}`;
  }
  if (next.kind === "saving") return null;
  if (previous.kind === "saved" && !options.requested) return null;
  if (previous.kind === "error" || options.requested) return "Gespeichert.";
  return options.now - options.lastAnnouncedAt >= ANNOUNCE_EVERY_MS ? "Gespeichert." : null;
}

/* ─────────────────────────────── Umfang ─────────────────────────────── */

/** „312 Wörter · 2 Min. Lesezeit“ – ohne Text nur „Noch kein Text“. */
export function statsLine(wordCount: number, readingMinutes: number): string {
  if (wordCount === 0) return "Noch kein Text";
  return `${plural(wordCount, "Wort", "Wörter")} · ${formatReadingTime(readingMinutes)}`;
}

/* ─────────────────────────────── Prüfliste vor dem Veröffentlichen ─────────────────────────────── */

export type ChecklistItem = {
  key: "title" | "text" | "topics" | "subtitle" | "footnotes";
  /** die Regel in Worten, wenn sie erfüllt ist */
  label: string;
  done: boolean;
  /** was noch fehlt – nur gesetzt, solange `done` false ist */
  message: string | null;
};

/**
 * Die Regeln für das Veröffentlichen als Liste zum Abhaken. Titel, Umfang und Themen stehen
 * immer da; Untertitel und Fußnoten nur, wenn dort etwas zu tun ist. Grundlage ist
 * `essayPublishIssues` – dieselbe Prüfung wie auf dem Server.
 */
export function publishChecklist(input: { title: string; subtitle: string; doc: EssayDoc; topicCount: number }, serverIssues: EssayPublishIssue[] = []): ChecklistItem[] {
  const issues = [...essayPublishIssues(input), ...serverIssues];
  const messageFor = (field: EssayPublishIssue["field"]) => issues.find((issue) => issue.field === field)?.message ?? null;
  const item = (key: ChecklistItem["key"], label: string): ChecklistItem => {
    const message = messageFor(key);
    return { key, label, done: message === null, message };
  };

  const items = [
    item("title", "Der Essay hat einen Titel."),
    item("text", `Der Text hat mindestens ${limits.essayMinWords} Wörter.`),
    item("topics", `1 bis ${limits.topicsPerPost} Themen sind gewählt.`),
  ];
  for (const optional of [item("subtitle", "Der Untertitel passt."), item("footnotes", "Alle Fußnoten sind ausgefüllt.")]) {
    if (!optional.done) items.push(optional);
  }
  return items;
}

export function checklistReady(items: ChecklistItem[]): boolean {
  return items.every((item) => item.done);
}

/**
 * Was „Veröffentlichen“ gerade bedeutet: first = zum ersten Mal · changes = der Essay ist
 * öffentlich, die Arbeitsfassung ersetzt den öffentlichen Text · again = der Essay wurde in die
 * Entwürfe zurückgezogen (er hat eine Adresse, aber gerade keinen öffentlichen Text).
 */
export type PublishMode = "first" | "changes" | "again";

export function publishMode(essay: { status: string; slug: string | null }): PublishMode {
  if (essay.status === "published") return "changes";
  return essay.slug ? "again" : "first";
}

export type PublishWording = {
  /** Überschrift des Blatts */
  title: string;
  /** Beschriftung des Knopfs */
  action: string;
  /** der Satz, wenn alle Punkte erfüllt sind */
  ready: string;
  /** die Meldung danach */
  done: string;
};

/** Die Texte des Blatts „Veröffentlichen“ – jeder sagt nur, was in diesem Fall wirklich geschieht. */
export function publishWording(mode: PublishMode): PublishWording {
  if (mode === "first") {
    return {
      title: "Essay veröffentlichen",
      action: "Veröffentlichen",
      ready: "Alles bereit. Nach dem Veröffentlichen können alle deinen Essay lesen; du kannst ihn weiter bearbeiten.",
      done: "Dein Essay ist veröffentlicht.",
    };
  }
  if (mode === "again") {
    return {
      title: "Essay wieder veröffentlichen",
      action: "Wieder veröffentlichen",
      ready: "Alles bereit. Der Essay wird wieder öffentlich; Adresse und Datum bleiben.",
      done: "Dein Essay ist wieder öffentlich.",
    };
  }
  return {
    title: "Änderungen veröffentlichen",
    action: "Änderungen veröffentlichen",
    ready: "Alles bereit. Der öffentliche Text wird durch diese Fassung ersetzt; Adresse und Datum bleiben.",
    done: "Die Änderungen sind jetzt öffentlich.",
  };
}

/* ─────────────────────────────── Übersicht „Entwürfe“ ─────────────────────────────── */

export type EssayListState = { label: string; tone: "neutral" | "accent" | "danger"; hint: string | null };

/** Wie ein eigener Essay in der Übersicht gekennzeichnet wird. */
export function essayListState(item: { status: "draft" | "published" | "hidden"; hasUnpublishedChanges: boolean; wasPublished: boolean }): EssayListState {
  if (item.status === "hidden") return { label: "Ausgeblendet", tone: "danger", hint: "Von der Moderation ausgeblendet – nicht öffentlich sichtbar." };
  if (item.status === "published") {
    return item.hasUnpublishedChanges
      ? { label: "Veröffentlicht", tone: "accent", hint: "Mit Änderungen, die noch nicht öffentlich sind." }
      : { label: "Veröffentlicht", tone: "accent", hint: null };
  }
  return item.wasPublished ? { label: "Entwurf", tone: "neutral", hint: "War schon einmal veröffentlicht." } : { label: "Entwurf", tone: "neutral", hint: null };
}

/** Titel für die Anzeige: ein Entwurf ohne Titel heißt „Ohne Titel“. */
export function displayTitle(title: string): string {
  return cleanLine(title) || "Ohne Titel";
}

/** Titel der Seite im Editor: der Entwurf zuerst – so lassen sich mehrere offene Entwürfe und die Übersicht unterscheiden. */
export function editorPageTitle(title: string): string {
  return `${displayTitle(title)} – Essay schreiben`;
}
