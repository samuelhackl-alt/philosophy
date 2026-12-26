/**
 * Regeln der Suche und der Schnellsuche – ohne Browser und ohne Server, darum einzeln prüfbar
 * (tests/unit/sammlung.test.ts).
 */

export type Query = Record<string, string | string[] | undefined>;

/** Der erste Wert eines Adress-Parameters. */
export function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/* ─────────────────────────────── Suchseite ─────────────────────────────── */

export type SearchKind = "beitraege" | "themen" | "koepfe";

export const SEARCH_KINDS: SearchKind[] = ["beitraege", "themen", "koepfe"];
export const SEARCH_KIND_LABELS: Record<SearchKind, string> = { beitraege: "Beiträge", themen: "Themen", koepfe: "Köpfe" };

/** Treffer je Seite und die Grenze, bis zu der „Mehr laden“ weiterführt. */
export const SEARCH_PAGE_SIZE = 20;
export const SEARCH_MAX_HITS = 200;
/** Länge der Eingabe wie auf dem Server (`SEARCH_MAX_CHARS`). */
export const SEARCH_MAX_CHARS = 100;

/** `?art=`: eine der drei Arten oder null, wenn nichts (Gültiges) gewählt ist. */
export function parseSearchKind(value: string | undefined): SearchKind | null {
  return SEARCH_KINDS.includes(value as SearchKind) ? (value as SearchKind) : null;
}

/** Die Eingabe, wie der Server sie liest: gekürzt, Leerraum zusammengezogen. */
export function cleanQuery(input: string | undefined): string {
  if (typeof input !== "string") return "";
  return Array.from(input.normalize("NFC")).slice(0, SEARCH_MAX_CHARS).join("").replace(/\s+/g, " ").trim();
}

/**
 * Lässt sich danach suchen? "empty": nichts eingegeben · "short": weniger als zwei Buchstaben
 * oder Ziffern · "ok". Dieselbe Regel wie `buildMatchExpression` auf dem Server.
 */
export function queryState(query: string): "empty" | "short" | "ok" {
  const clean = cleanQuery(query);
  if (!clean) return "empty";
  const letters = (clean.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).reduce((sum, word) => sum + Array.from(word).length, 0);
  return letters < 2 ? "short" : "ok";
}

/** `?vor=`: Zahl der schon gezeigten Beiträge (Cursor von `searchPosts`), auf ganze Seiten gerundet. */
export function parseSearchOffset(value: string | undefined): number {
  if (!value || !/^\d{1,5}$/.test(value)) return 0;
  const offset = Math.floor(Number(value) / SEARCH_PAGE_SIZE) * SEARCH_PAGE_SIZE;
  return Math.min(offset, SEARCH_MAX_HITS - SEARCH_PAGE_SIZE);
}

/** Adresse der Suchseite. Ohne `kind` wählt die Seite selbst die Art mit Treffern. */
export function searchHref(query: string, kind?: SearchKind | null, cursor?: string | null): string {
  const params = new URLSearchParams();
  const clean = cleanQuery(query);
  if (clean) params.set("q", clean);
  if (kind) params.set("art", kind);
  if (cursor) params.set("vor", cursor);
  const search = params.toString();
  return search ? `/suche?${search}` : "/suche";
}

/**
 * Welche Art die Seite zeigt: die gewählte; sonst die erste, die Treffer hat (Beiträge, Themen,
 * Köpfe) – wer nach einem Namen sucht, landet so gleich beim Kopf.
 */
export function chooseKind(wanted: SearchKind | null, counts: Record<SearchKind, number>): SearchKind {
  if (wanted) return wanted;
  return SEARCH_KINDS.find((kind) => counts[kind] > 0) ?? "beitraege";
}

/* ─────────────────────────────── Schnellsuche ─────────────────────────────── */

/** Ein Vorschlag von GET /api/search (siehe `Suggestion` in src/server/search/query.ts). */
export type PaletteSuggestion =
  | { type: "topic"; id: string; label: string; href: string; hue: number }
  | { type: "person"; id: string; label: string; detail: string; href: string; avatarVersion: number | null; isDemo: boolean }
  | {
      type: "post";
      id: string;
      kind: "text" | "audio" | "video" | "essay";
      label: string;
      detail: string;
      href: string;
      /** der Text stammt von einem KI-Agenten: die Zeile trägt das Zeichen „KI“ */
      ki: boolean;
      /** das Profil dahinter gehört zu den Beispielinhalten */
      isDemo: boolean;
    };

/** Eine Zeile der Liste: ein Vorschlag, ein Ziel der Navigation oder „Alle Ergebnisse für …“. */
export type PaletteOption =
  | { key: string; type: "suggestion"; suggestion: PaletteSuggestion; label: string; detail: string; tag: string; href: string }
  | { key: string; type: "place"; icon: PlaceIcon; label: string; detail: string; tag: string; href: string }
  | { key: string; type: "all"; label: string; detail: string; tag: string; href: string };

type PlaceIcon = "start" | "themen" | "koepfe" | "mitteilungen" | "bibliothek" | "entwuerfe";

const PLACES: { icon: PlaceIcon; label: string; href: string; member?: boolean }[] = [
  { icon: "start", label: "Denkraum", href: "/" },
  { icon: "themen", label: "Themen", href: "/themen" },
  { icon: "koepfe", label: "Köpfe", href: "/koepfe" },
  { icon: "mitteilungen", label: "Mitteilungen", href: "/mitteilungen", member: true },
  { icon: "bibliothek", label: "Bibliothek", href: "/bibliothek", member: true },
  { icon: "entwuerfe", label: "Entwürfe", href: "/entwuerfe", member: true },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Nur eigene Pfade – ein Vorschlag führt nie aus der Plattform hinaus. */
function ownPath(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.includes("\\");
}

/**
 * Liest die Antwort von GET /api/search. Alles Unerwartete fällt weg, statt die Liste zu
 * stören; `null`, wenn die Antwort gar nicht die erwartete Form hat.
 */
export function parseSuggestions(data: unknown): { query: string; items: PaletteSuggestion[] } | null {
  if (!isRecord(data) || typeof data.query !== "string" || !Array.isArray(data.items)) return null;
  const items: PaletteSuggestion[] = [];
  for (const item of data.items) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.label !== "string" || !ownPath(item.href)) continue;
    if (item.type === "topic" && typeof item.hue === "number") {
      items.push({ type: "topic", id: item.id, label: item.label, href: item.href, hue: item.hue });
    } else if (item.type === "person" && typeof item.detail === "string") {
      items.push({ type: "person", id: item.id, label: item.label, detail: item.detail, href: item.href, avatarVersion: typeof item.avatarVersion === "number" ? item.avatarVersion : null, isDemo: item.isDemo === true });
    } else if (item.type === "post" && typeof item.detail === "string" && (item.kind === "text" || item.kind === "audio" || item.kind === "video" || item.kind === "essay")) {
      items.push({ type: "post", id: item.id, kind: item.kind, label: item.label, detail: item.detail, href: item.href, ki: typeof item.agentRole === "string" && item.agentRole !== "", isDemo: item.isDemo === true });
    }
  }
  return { query: data.query, items };
}

/** Das Wort rechts in der Zeile: was für ein Treffer das ist. */
export function suggestionTag(suggestion: PaletteSuggestion): string {
  if (suggestion.type === "topic") return "Thema";
  if (suggestion.type === "person") return "Kopf";
  if (suggestion.ki) return "KI-Beitrag";
  if (suggestion.kind === "essay") return "Essay";
  if (suggestion.kind === "audio") return "Audio";
  if (suggestion.kind === "video") return "Video";
  return "Thinkle";
}

/**
 * Die Liste der Schnellsuche. Ohne Eingabe: die Ziele der Navigation. Mit Eingabe: die
 * Vorschläge (Themen, Köpfe, Beiträge) und zuletzt „Alle Ergebnisse für …“.
 */
export function buildOptions(query: string, suggestions: PaletteSuggestion[], signedIn: boolean): PaletteOption[] {
  const clean = cleanQuery(query);
  if (queryState(clean) !== "ok") {
    if (clean) return [];
    return PLACES.filter((place) => signedIn || !place.member).map((place) => ({ key: `ort:${place.href}`, type: "place", icon: place.icon, label: place.label, detail: "", tag: "Gehe zu", href: place.href }));
  }
  const options: PaletteOption[] = suggestions.map((suggestion) => ({
    key: `${suggestion.type}:${suggestion.id}`,
    type: "suggestion",
    suggestion,
    label: suggestion.label,
    detail: suggestion.type === "topic" ? "" : suggestion.detail,
    tag: suggestionTag(suggestion),
    href: suggestion.href,
  }));
  options.push({ key: "alle", type: "all", label: `Alle Ergebnisse für „${clean}“`, detail: "", tag: "Suche", href: searchHref(clean) });
  return options;
}

/** Pfeiltasten: einen Schritt weiter oder zurück, am Ende wieder von vorn. -1 = nichts gewählt. */
export function moveActive(current: number, count: number, step: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0) return step === 1 ? 0 : count - 1;
  return (current + step + count) % count;
}

/** Was die Liste vorliest, wenn sich die Vorschläge ändern. */
export function resultAnnouncement(query: string, count: number): string {
  if (queryState(query) !== "ok") return "";
  if (count === 0) return `Keine Vorschläge für „${cleanQuery(query)}“. Mit Enter suchst du überall.`;
  return count === 1 ? "1 Vorschlag." : `${count} Vorschläge.`;
}

type KeyLike = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey?: boolean };

/**
 * Öffnet diese Taste die Schnellsuche? ⌘K / Strg+K überall; „/“ nur, wenn gerade nicht
 * geschrieben wird (`typing`).
 */
export function isPaletteShortcut(event: KeyLike, typing: boolean): boolean {
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") return true;
  return event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !typing;
}

/* ─────────────────────────────── Fundstellen ─────────────────────────────── */

/** Ein Stück Text der Suche; `hit` markiert eine Fundstelle (siehe `Segment` auf dem Server). */
export type TextSegment = { text: string; hit: boolean };

/**
 * Der Suchindex führt Titel und Untertitel eines Essays als einen Text („Titel – Untertitel“).
 * Teilt die markierten Abschnitte wieder: `title` deckt genau den Titel, `rest` den Untertitel
 * ohne das Trennzeichen. Passt der Text nicht zum Titel, bleibt alles im Titel.
 */
export function splitTitleSegments(segments: TextSegment[], title: string): { title: TextSegment[]; rest: TextSegment[] } {
  const whole = segments.map((segment) => segment.text).join("");
  if (!title || whole === title || !whole.startsWith(title)) return { title: segments, rest: [] };
  const head: TextSegment[] = [];
  const rest: TextSegment[] = [];
  let left = title.length;
  for (const segment of segments) {
    if (left >= segment.text.length) {
      head.push(segment);
      left -= segment.text.length;
    } else {
      if (left > 0) head.push({ text: segment.text.slice(0, left), hit: segment.hit });
      rest.push({ text: segment.text.slice(left), hit: segment.hit });
      left = 0;
    }
  }
  // Das Trennzeichen zwischen Titel und Untertitel gehört zu keinem von beiden.
  const first = rest[0];
  if (first && !first.hit) {
    const trimmed = first.text.replace(/^[\s–—:·|-]+/, "");
    if (trimmed) rest[0] = { text: trimmed, hit: false };
    else rest.shift();
  }
  return { title: head, rest };
}
