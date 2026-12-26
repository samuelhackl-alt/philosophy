import { remainingChars } from "@/components/post/post-menu-rules";
import { limits } from "@/config/site";
import { cleanLine, cleanText, countChars, excerpt, hasVisibleText } from "@/lib/text";
import type { PostView } from "@/server/posts/types";

/**
 * Regeln des Composers ohne Oberfläche – damit sie sich für sich prüfen lassen
 * (tests/unit/compose.test.ts): Adresse lesen, Themen-Vorschläge mit der eigenen Auswahl
 * zusammenführen, prüfen, ob geteilt werden kann, und die Blase um den Gedanken bemessen.
 */

/* ─────────────────────────────── Adresse ─────────────────────────────── */

export const COMPOSE_PATH = "/neu";
export const COMPOSE_MODES = ["text", "audio", "video"] as const;
export type ComposeMode = (typeof COMPOSE_MODES)[number];

export const MODE_LABELS: Record<ComposeMode, string> = { text: "Text", audio: "Audio", video: "Video" };

/** Was eine Adresse `/neu?art=…&antwort=…&thema=…` vom Composer will. */
export type ComposeQuery = {
  mode: ComposeMode;
  /** Beitrag, auf den geantwortet wird (ungeprüft: ob es ihn gibt, weiß nur der Server) */
  replyToId: string | null;
  /** Kurzname eines Themas, das vorausgewählt sein soll */
  topicSlug: string | null;
};

type QuerySource = URLSearchParams | Record<string, string | string[] | undefined>;

function readParam(source: QuerySource, name: string): string | null {
  const value = source instanceof URLSearchParams ? source.get(name) : source[name];
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === "string" && single !== "" ? single : null;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Liest `art`, `antwort` und `thema`. Unbekanntes und Unförmiges fällt weg, statt zu stören. */
export function parseComposeQuery(source: QuerySource): ComposeQuery {
  const art = readParam(source, "art");
  const antwort = readParam(source, "antwort");
  const thema = readParam(source, "thema");
  return {
    mode: COMPOSE_MODES.find((mode) => mode === art) ?? "text",
    replyToId: antwort && ID_PATTERN.test(antwort) ? antwort : null,
    topicSlug: thema && thema.length <= 80 && SLUG_PATTERN.test(thema) ? thema : null,
  };
}

/** Titel der Seite /neu: je Form und für eine Antwort ein eigener. */
export function composeTitle(mode: ComposeMode, reply: boolean): string {
  if (reply) return mode === "audio" ? "Mit Audio antworten" : mode === "video" ? "Mit Video antworten" : "Antworten";
  return mode === "audio" ? "Thinkle als Audio erstellen" : mode === "video" ? "Thinkle als Video erstellen" : "Thinkle erstellen";
}

/** Die Adresse zu einer Absicht – für Links, die den Composer öffnen. */
export function composeHref(query: Partial<ComposeQuery> = {}): string {
  const params = new URLSearchParams();
  if (query.mode && query.mode !== "text") params.set("art", query.mode);
  if (query.replyToId) params.set("antwort", query.replyToId);
  if (query.topicSlug) params.set("thema", query.topicSlug);
  const search = params.toString();
  return search ? `${COMPOSE_PATH}?${search}` : COMPOSE_PATH;
}

/**
 * Führt dieser Link zum Composer? Dann das, was er will – sonst `null`. `base` ist die Adresse
 * der aktuellen Seite; Links auf fremde Seiten zählen nie.
 */
export function composeLinkQuery(href: string, base: string): ComposeQuery | null {
  let url: URL;
  let here: URL;
  try {
    here = new URL(base);
    url = new URL(href, here);
  } catch {
    return null;
  }
  if (url.origin !== here.origin) return null;
  if (url.pathname.replace(/\/+$/, "") !== COMPOSE_PATH) return null;
  return parseComposeQuery(url.searchParams);
}

/**
 * Führt dieser Link von der aktuellen Seite weg – auf eine andere eigene Seite? Dann ihr Ziel
 * (Pfad, Abfrage, Sprungmarke), sonst `null`. Der Composer als Seite fragt damit nach, bevor eine
 * ungeteilte Aufnahme verloren geht. Dieselbe Seite (auch mit Sprungmarke) verlässt nichts; bei
 * fremden Seiten fragt der Browser selbst (beforeunload).
 */
export function leavingHref(href: string, base: string): string | null {
  let url: URL;
  let here: URL;
  try {
    here = new URL(base);
    url = new URL(href, here);
  } catch {
    return null;
  }
  if (url.origin !== here.origin) return null;
  if (url.pathname === here.pathname && url.search === here.search) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

type ClickShape = { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean };
type AnchorShape = { target?: string | null; download?: boolean };

/**
 * Soll ein Klick auf einen Link das Blatt öffnen, statt die Seite zu wechseln? Nur der einfache
 * Klick: mit Zusatztaste, mittlerer Maustaste, `target` oder `download` bleibt der Link ein Link
 * (neuer Tab, neues Fenster).
 */
export function isPlainClick(event: ClickShape, anchor: AnchorShape = {}): boolean {
  if (event.defaultPrevented || event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if (anchor.download) return false;
  return !anchor.target || anchor.target === "_self";
}

/**
 * Ein Link auf /neu darf Teile haben, die eine Form meinen: `data-compose-art="audio"` an einem
 * Element im Link (z. B. das Mikrofon in der Einladung „Was geht dir durch den Kopf?“). `null`,
 * wenn dort nichts Gültiges steht.
 */
export function modeFromHint(hint: string | null | undefined): ComposeMode | null {
  return COMPOSE_MODES.find((mode) => mode === hint) ?? null;
}

/** Unter diesem Namen merkt sich der Besuch Angefangenes: je Gespräch eines, sonst „neu“. */
export function draftKey(replyToId: string | null): string {
  return replyToId ? `antwort:${replyToId}` : "neu";
}

/* ─────────────────────────────── Antworten ─────────────────────────────── */

/** Worauf geantwortet wird – so viel, wie der Kopf des Composers zeigt. */
export type ReplyTarget = {
  id: string;
  /** Seite des Beitrags; dorthin geht es nach dem Teilen */
  href: string;
  /** „Antwort an Jana Lindqvist“ */
  label: string;
  /** Anfang des Textes oder Titel des Essays */
  excerpt: string;
  author: { id: string; displayName: string; avatarVersion: number | null };
};

type ReplySource = Pick<PostView, "id" | "href" | "kind" | "body" | "agentRole" | "essay"> & { author: Pick<PostView["author"], "id" | "displayName" | "avatarVersion"> };

export function toReplyTarget(post: ReplySource): ReplyTarget {
  const name = post.author.displayName;
  const label = post.agentRole ? `Antwort auf einen KI-Beitrag, freigegeben von ${name}` : post.kind === "essay" ? `Antwort auf den Essay von ${name}` : `Antwort an ${name}`;
  const text = post.kind === "essay" && post.essay ? post.essay.title : post.body;
  return {
    id: post.id,
    href: post.href,
    label,
    excerpt: excerpt(text, 120),
    author: { id: post.author.id, displayName: name, avatarVersion: post.author.avatarVersion },
  };
}

/** Wohin es nach dem Teilen geht: zur neuen Thinkle, bei einer Antwort an ihre Stelle im Gespräch. */
export function afterShareHref(postId: string, replyTo: Pick<ReplyTarget, "href"> | null): string {
  return replyTo ? `${replyTo.href}#beitrag-${postId}` : `/t/${postId}`;
}

/* ─────────────────────────────── Themen ─────────────────────────────── */

/** Vorschläge vom Server: `matched` passt zum Text, `own` sind zuletzt verwendete und gefolgte Themen. */
export type TopicSuggestion = { matched: string[]; own: string[] };

/** Stand der Themenwahl im Composer. */
export type TopicChoice = {
  /** Themen, die als Blasen angeboten werden (Kennungen, in der gezeigten Reihenfolge) */
  offered: string[];
  selected: string[];
  /** Hat das Mitglied selbst gewählt? Dann gehört die Auswahl ihm und Vorschläge ändern sie nicht mehr. */
  touched: boolean;
};

/** So viele Vorschläge stehen zur Wahl, bevor man „Alle Themen“ aufklappt. */
export const OFFER_LIMIT = 6;
/** Mehr als zwei werden nicht von selbst gewählt – ein Platz bleibt für die eigene Wahl. */
const PRESELECT_LIMIT = 2;

function unique(ids: string[]): string[] {
  return [...new Set(ids)];
}

/**
 * Was ohne Zutun gewählt ist: die Themen, die zum Text passen; passt keines, das zuletzt
 * verwendete oder zuerst gefolgte. So genügt zum Teilen ein Tipp.
 */
export function preselect(suggestion: TopicSuggestion, max: number = limits.topicsPerPost): string[] {
  const cap = Math.min(max, PRESELECT_LIMIT);
  const matched = unique(suggestion.matched).slice(0, cap);
  if (matched.length > 0) return matched;
  return suggestion.own.slice(0, Math.min(max, 1));
}

/**
 * Führt neue Vorschläge mit dem bisherigen Stand zusammen. Was von Hand gewählt wurde, bleibt;
 * ohne eigene Wahl folgt die Auswahl dem Vorschlag. Angebotene Blasen behalten ihren Platz, neue
 * kommen hinten dazu – so springt beim Tippen nichts.
 */
export function applySuggestion(choice: TopicChoice | null, suggestion: TopicSuggestion, max: number = limits.topicsPerPost): TopicChoice {
  const touched = choice?.touched ?? false;
  const selected = touched && choice ? choice.selected.slice(0, max) : preselect(suggestion, max);
  const wanted = unique([...suggestion.matched.slice(0, max), ...suggestion.own]).slice(0, OFFER_LIMIT);
  const keep = new Set([...wanted, ...selected]);
  const before = (choice?.offered ?? []).filter((id) => keep.has(id));
  return { offered: unique([...before, ...selected, ...wanted]), selected, touched };
}

/** Das Mitglied hat selbst gewählt (oder kam über ein Thema hierher): ab jetzt gilt seine Auswahl. */
export function chooseByHand(choice: TopicChoice, selected: string[], max: number = limits.topicsPerPost): TopicChoice {
  const next = unique(selected).slice(0, max);
  return { offered: unique([...choice.offered, ...next]), selected: next, touched: true };
}

/**
 * Welche Themen als Blasen zur Wahl stehen: die vorgeschlagenen und gewählten, aufgefüllt mit
 * den ersten Themen der Plattform – auch wer noch nichts verwendet und niemandem folgt, sieht so
 * eine Auswahl, und die Reihe bleibt beim Tippen stehen.
 */
export function offeredIds(choice: TopicChoice, allIds: string[]): string[] {
  const known = new Set(allIds);
  const listed = choice.offered.filter((id) => known.has(id));
  const fill = allIds.filter((id) => !listed.includes(id)).slice(0, Math.max(0, OFFER_LIMIT - listed.length));
  return [...listed, ...fill];
}

/** Der Anfang: Vorschläge des Servers, dazu ein Thema aus der Adresse (`thema=`), das wie selbst gewählt zählt. */
export function initialTopicChoice(suggestion: TopicSuggestion, presetId: string | null = null, max: number = limits.topicsPerPost): TopicChoice {
  const start = applySuggestion(null, suggestion, max);
  if (!presetId) return start;
  return { offered: unique([presetId, ...start.offered]), selected: [presetId], touched: true };
}

/* ─────────────────────────────── Text und Teilen ─────────────────────────────── */

export type TextCount = { used: number; left: number; show: boolean; over: boolean; empty: boolean };

/**
 * Zählt wie der Server: erst säubern, dann sichtbare Zeichen. Der Zähler erscheint erst nahe der
 * Grenze. `empty` gilt wie auf dem Server auch für Text, der nur aus unsichtbaren Zeichen besteht.
 */
export function countThought(raw: string, limit: number = limits.thinkleChars): TextCount {
  const clean = cleanText(raw);
  const used = countChars(clean);
  return { used, ...remainingChars(used, limit), empty: !hasVisibleText(clean) };
}

/** Dasselbe für die Beschreibung einer Aufnahme (eine Zeile). */
export function countCaption(raw: string, limit: number = limits.captionChars): TextCount {
  const clean = cleanLine(raw);
  const used = countChars(clean);
  return { used, ...remainingChars(used, limit), empty: !hasVisibleText(clean) };
}

/** Stand einer Aufnahme, wie ihn die Rekorder melden (`RecorderStatus`). */
export type RecordingStatus = "idle" | "recording" | "uploading" | "processing" | "ready" | "failed";

export type ShareCheck =
  | { ok: true }
  /** `wait`: es fehlt nur noch die fertige Aufnahme – geteilt wird, sobald sie bereit ist */
  | { ok: false; wait: true }
  | { ok: false; wait: false; message: string; focus: "text" | "caption" | "recorder" };

/** Kann geteilt werden? Sonst: was fehlt und wohin der Fokus gehört. */
export function checkShare(input: { mode: ComposeMode; text: string; caption: string; recording: RecordingStatus }): ShareCheck {
  if (input.mode === "text") {
    const count = countThought(input.text);
    if (count.empty) return { ok: false, wait: false, focus: "text", message: "Schreib zuerst einen Gedanken – eine leere Thinkle lässt sich nicht teilen." };
    if (count.over) {
      return { ok: false, wait: false, focus: "text", message: `Dein Gedanke ist ${-count.left} Zeichen zu lang. Kürze ihn – oder schreib einen Essay, dort ist Platz.` };
    }
    return { ok: true };
  }

  const what = input.mode === "audio" ? "Audio" : "Video";
  if (input.recording === "idle") return { ok: false, wait: false, focus: "recorder", message: `Hier fehlt noch die Aufnahme. Nimm dein ${what} auf oder wähle eine Datei.` };
  if (input.recording === "recording") return { ok: false, wait: false, focus: "recorder", message: "Die Aufnahme läuft noch. Stoppe sie, dann kannst du teilen." };
  if (input.recording === "failed") {
    return { ok: false, wait: false, focus: "recorder", message: "Die Aufnahme ist nicht auf dem Server angekommen. Versuch es erneut oder nimm sie neu auf." };
  }

  const count = countCaption(input.caption);
  if (count.empty) {
    return { ok: false, wait: false, focus: "caption", message: `Beschreib in einem Satz, worum es geht – für alle, die das ${what} gerade nicht ${input.mode === "audio" ? "hören" : "sehen"} können.` };
  }
  if (count.over) return { ok: false, wait: false, focus: "caption", message: `Die Beschreibung ist ${-count.left} Zeichen zu lang. Kürze sie auf höchstens ${limits.captionChars} Zeichen.` };

  return input.recording === "ready" ? { ok: true } : { ok: false, wait: true };
}

/* ─────────────────────────────── Die Blase um den Gedanken ─────────────────────────────── */

export type ThoughtFit = {
  /** Durchmesser der Blase */
  diameter: number;
  /** Breite und Höhe des Textfeldes darin */
  width: number;
  height: number;
  /** false: der Text passt in keine Kugel mehr – die Blase streckt sich zur Kapsel */
  round: boolean;
  /** Höhe der Kapsel (nur wenn `round` false ist) */
  capsuleHeight: number | null;
};

export const THOUGHT_MIN = 190;

/**
 * Sucht die kleinste Kugel, in die der Text passt: `measure(width)` liefert die Höhe des Textes
 * bei dieser Breite. Jenseits der größten Kugel wächst die Blase nach unten weiter.
 */
export function fitThought(measure: (width: number) => number, maxDiameter: number, minDiameter: number = THOUGHT_MIN): ThoughtFit {
  const max = Math.max(minDiameter, Math.floor(maxDiameter));
  for (let diameter = minDiameter; diameter <= max; diameter += 2) {
    const width = Math.round(diameter * 0.72);
    const height = measure(width);
    // Die Ecken des Textblocks müssen innerhalb der Kugel liegen (mit etwas Luft zum Rand).
    if (Math.hypot(width / 2, height / 2) <= diameter / 2 - 13) return { diameter, width, height, round: true, capsuleHeight: null };
  }
  const width = Math.round(max * 0.78);
  const height = measure(width);
  return { diameter: max, width, height, round: false, capsuleHeight: Math.max(max, height + Math.round(max * 0.44)) };
}

/**
 * Was Screenreader zum Zähler hören: nicht jedes Zeichen, nur die Schwellen (50, 20, 10, 5, 0)
 * und einmal, dass es zu viel ist.
 */
export function counterAnnouncement(count: Pick<TextCount, "left" | "show" | "over">): string {
  if (count.over) return "Zu lang. Kürze den Text, dann kannst du teilen.";
  if (!count.show) return "";
  const step = [0, 5, 10, 20, 50].find((mark) => count.left <= mark);
  if (step === undefined) return "";
  return step === 0 ? "Die Grenze ist erreicht." : `Noch höchstens ${step} Zeichen.`;
}
