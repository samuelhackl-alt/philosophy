import "server-only";

import { inArray, sql } from "drizzle-orm";

import type { AgentRole } from "@/config/site";
import { db, getSqlite, schema } from "@/db";
import type { PostKind } from "@/db/schema";
import { excerpt } from "@/lib/text";
import type { PersonView } from "@/server/people";
import { hydratePosts, selectPosts } from "@/server/posts/hydrate";
import type { PostView, ViewerRef } from "@/server/posts/types";
import { listTopics, type TopicView } from "@/server/topics";

/**
 * Suche über Beiträge (Volltext, posts_fts), Themen und Köpfe.
 *
 * Sicherheit: Die Eingabe erreicht den MATCH-Ausdruck von SQLite nie im Rohzustand. Aus ihr
 * werden nur Wörter (Buchstaben und Ziffern) herausgelesen; jedes Wort steht in Anführungszeichen
 * und ist damit für FTS5 ein reiner Suchbegriff – Operatoren wie AND, OR, NOT, NEAR, Spaltenfilter
 * („title:“), Klammern, ^ und * verlieren ihre Bedeutung.
 */

export const SEARCH_MAX_CHARS = 100;
const MIN_QUERY_CHARS = 2;
const MAX_TOKENS = 8;
const MAX_TOKEN_CHARS = 40;

/* ─────────────────────────────── Eingabe aufbereiten ─────────────────────────────── */

/** Kürzt die Eingabe auf die erlaubte Länge und entfernt Leerraum an den Rändern. */
export function normalizeQuery(input: unknown): string {
  if (typeof input !== "string") return "";
  return Array.from(input.normalize("NFC")).slice(0, SEARCH_MAX_CHARS).join("").replace(/\s+/g, " ").trim();
}

/** Die Wörter der Eingabe: nur Buchstaben, Ziffern und verbindende Zeichen (Akzente). */
function tokenize(query: string): string[] {
  const words = normalizeQuery(query).match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  return words.slice(0, MAX_TOKENS).map((word) => Array.from(word).slice(0, MAX_TOKEN_CHARS).join(""));
}

/**
 * Baut den MATCH-Ausdruck: jedes Wort in Anführungszeichen, alle müssen vorkommen, das letzte
 * gilt als Wortanfang („zuk“ findet „Zukunft“). Liefert null, wenn es nichts zu suchen gibt.
 */
export function buildMatchExpression(input: unknown): string | null {
  const tokens = tokenize(typeof input === "string" ? input : "");
  if (tokens.reduce((sum, token) => sum + Array.from(token).length, 0) < MIN_QUERY_CHARS) return null;
  // Ein Anführungszeichen kann in einem Wort nicht vorkommen; das Verdoppeln ist die zweite Sicherung.
  const quoted = tokens.map((token) => `"${token.replace(/"/g, '""')}"`);
  quoted[quoted.length - 1] += "*";
  return quoted.join(" ");
}

/**
 * Vergleichsform ohne Groß-/Kleinschreibung und ohne diakritische Zeichen:
 * „Ästhetik“ → „asthetik“, „Straße“ → „strasse“.
 */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Wie `foldText`, aber mit deutscher Umschrift: „Müller“ → „mueller“. */
function foldGerman(text: string): string {
  return foldText(text.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue"));
}

/**
 * Wie gut passt ein Name zur Suche? 0 = genau, 1 = beginnt so, 2 = ein Wort beginnt so,
 * 3 = kommt darin vor, null = passt nicht. `needle` ist bereits mit `foldText` aufbereitet.
 */
export function nameRank(name: string, needle: string): number | null {
  if (!needle) return null;
  let best: number | null = null;
  for (const form of new Set([foldText(name), foldGerman(name)])) {
    let rank: number | null = null;
    if (form === needle) rank = 0;
    else if (form.startsWith(needle)) rank = 1;
    else if (form.includes(` ${needle}`)) rank = 2;
    else if (form.includes(needle)) rank = 3;
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  return best;
}

function bestRank(names: string[], needle: string): number | null {
  let best: number | null = null;
  for (const name of names) {
    const rank = nameRank(name, needle);
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  return best;
}

/** Die aufbereitete Suche für Namen; null, wenn sie zu kurz ist. */
function nameNeedle(input: unknown): string | null {
  const needle = foldText(normalizeQuery(input));
  return needle.replace(/ /g, "").length >= MIN_QUERY_CHARS ? needle : null;
}

/* ─────────────────────────────── Beiträge ─────────────────────────────── */

/** Ein Stück Text; `hit` markiert eine Fundstelle. Die Oberfläche setzt daraus <mark> – nie HTML von hier. */
export type Segment = { text: string; hit: boolean };

export type PostHit = {
  post: PostView;
  /** Titel des Essays mit Fundstellen; null bei Thinkles */
  title: Segment[] | null;
  /** Ausschnitt aus dem Text mit Fundstellen */
  snippet: Segment[];
};

export type PostSearchPage = { query: string; hits: PostHit[]; nextCursor: string | null };

// Steuerzeichen als Markierung: sie kommen in gespeicherten Texten nicht vor (cleanText entfernt sie).
const MARK_START = "\u0001";
const MARK_END = "\u0002";

/** Zerlegt einen von FTS5 markierten Text in Abschnitte. */
function toSegments(marked: string | null): Segment[] {
  if (!marked) return [];
  const segments: Segment[] = [];
  let hit = false;
  let buffer = "";
  const flush = () => {
    if (buffer) segments.push({ text: buffer, hit });
    buffer = "";
  };
  for (const char of marked) {
    if (char === MARK_START || char === MARK_END) {
      flush();
      hit = char === MARK_START;
    } else {
      buffer += char;
    }
  }
  flush();
  return segments;
}

type FtsRow = { id: string; title: string | null; snippet: string | null };

/**
 * Volltextsuche über veröffentlichte Beiträge aktiver Konten. Reihenfolge: Treffergüte (bm25,
 * Titel zählt sechsfach, Name dreifach), bei gleicher Güte das Neuere zuerst. Der Cursor ist die
 * Zahl der bereits gezeigten Treffer.
 */
export function searchPosts(q: string, viewer: ViewerRef, options: { limit?: number; cursor?: string | null } = {}): PostSearchPage {
  const query = normalizeQuery(q);
  const match = buildMatchExpression(query);
  if (!match) return { query, hits: [], nextCursor: null };

  const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 20)), 50);
  const offset = options.cursor && /^\d{1,5}$/.test(options.cursor) ? Number(options.cursor) : 0;

  let rows: FtsRow[];
  try {
    rows = getSqlite()
      .prepare(
        `SELECT p.id AS id,
                highlight(posts_fts, 1, ?, ?) AS title,
                snippet(posts_fts, 2, ?, ?, ' … ', 30) AS snippet
           FROM posts_fts
           JOIN posts p ON p.id = posts_fts.post_id
           JOIN users u ON u.id = p.author_id
          WHERE posts_fts MATCH ?
            AND p.status = 'published'
            AND u.status = 'active'
          ORDER BY bm25(posts_fts, 0.0, 6.0, 1.0, 3.0) ASC, p.published_at DESC, p.id DESC
          LIMIT ? OFFSET ?`,
      )
      .all(MARK_START, MARK_END, MARK_START, MARK_END, match, limit + 1, offset) as FtsRow[];
  } catch (error) {
    // Sollte der Ausdruck trotz allem nicht lesbar sein, ist das ein leeres Ergebnis und kein Absturz.
    console.error("Suche: Abfrage fehlgeschlagen", error);
    return { query, hits: [], nextCursor: null };
  }

  const page = rows.slice(0, limit);
  const ids = page.map((row) => row.id);
  const postRows = ids.length > 0 ? selectPosts().where(inArray(schema.posts.id, ids)).all() : [];
  const views = new Map(hydratePosts(postRows, viewer).map((post) => [post.id, post]));

  const hits = page.flatMap((row): PostHit[] => {
    const post = views.get(row.id);
    if (!post) return [];
    const title = post.kind === "essay" ? toSegments(row.title) : null;
    return [{ post, title: title && title.length > 0 ? title : null, snippet: toSegments(row.snippet?.trim() ?? "") }];
  });
  return { query, hits, nextCursor: rows.length > limit ? String(offset + limit) : null };
}

/* ─────────────────────────────── Themen ─────────────────────────────── */

/** Themen nach Name oder Kurzform; Treffer am Wortanfang zuerst. */
export function searchTopics(q: string, viewerId: string | null = null, limit = 12): TopicView[] {
  const needle = nameNeedle(q);
  if (!needle) return [];
  return listTopics(viewerId)
    .map((topic, index) => ({ topic, index, rank: bestRank([topic.name, topic.slug], needle) }))
    .filter((entry): entry is { topic: TopicView; index: number; rank: number } => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, Math.max(1, limit))
    .map((entry) => entry.topic);
}

/* ─────────────────────────────── Köpfe ─────────────────────────────── */

type PersonRow = {
  id: string;
  username: string;
  displayName: string;
  tagline: string;
  avatarVersion: number | null;
  isDemo: number;
  followerCount: number;
  postCount: number;
  viewerFollows: number;
};

/** Macht `nameRank` als SQL-Funktion verfügbar – einmal je Verbindung. */
const prepared = new WeakSet<object>();
function ensureRankFunction(): void {
  const sqlite = getSqlite();
  if (prepared.has(sqlite)) return;
  sqlite.function("thinkle_name_rank", { deterministic: true }, (name: unknown, needle: unknown) =>
    typeof name === "string" && typeof needle === "string" ? nameRank(name, needle) : null,
  );
  prepared.add(sqlite);
}

/**
 * Köpfe nach Anzeigename oder Benutzername (ein führendes @ stört nicht). Nur aktive Konten.
 * Reihenfolge: Treffer am Anfang zuerst, dann nach Folgenden.
 */
export function searchPeople(q: string, viewerId: string | null, limit = 12): PersonView[] {
  const needle = nameNeedle(q);
  if (!needle) return [];
  ensureRankFunction();
  const size = Math.min(Math.max(1, Math.floor(limit)), 50);
  const rows = db.all<PersonRow>(sql`
    SELECT * FROM (
      SELECT u.id, u.username, u.display_name AS displayName, u.tagline, a.updated_at AS avatarVersion, u.is_demo AS isDemo,
             (SELECT count(*) FROM follows f JOIN users fu ON fu.id = f.follower_id WHERE f.followee_id = u.id AND fu.status = 'active') AS followerCount,
             (SELECT count(*) FROM posts p WHERE p.author_id = u.id AND p.status = 'published' AND p.is_reply = 0) AS postCount,
             EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewerId} AND f.followee_id = u.id) AS viewerFollows,
             min(coalesce(thinkle_name_rank(u.username, ${needle}), 9), coalesce(thinkle_name_rank(u.display_name, ${needle}), 9)) AS matchRank
        FROM users u
        LEFT JOIN user_avatars a ON a.user_id = u.id
       WHERE u.status = 'active'
    )
    WHERE matchRank < 9
    ORDER BY matchRank ASC, followerCount DESC, postCount DESC, displayName ASC
    LIMIT ${size}
  `);
  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    tagline: row.tagline,
    avatarVersion: row.avatarVersion ?? null,
    isDemo: Boolean(row.isDemo),
    followerCount: row.followerCount,
    postCount: row.postCount,
    viewerFollows: Boolean(row.viewerFollows),
    isSelf: viewerId === row.id,
  }));
}

/* ─────────────────────────────── Vorschläge ─────────────────────────────── */

export type Suggestion =
  | { type: "topic"; id: string; label: string; href: string; hue: number }
  | { type: "person"; id: string; label: string; detail: string; href: string; avatarVersion: number | null; isDemo: boolean }
  | {
      type: "post";
      id: string;
      kind: PostKind;
      label: string;
      /** wer es verfasst hat – bei einem KI-Beitrag „KI-Agent · freigegeben von …“ */
      detail: string;
      href: string;
      /** gesetzt, wenn der Text von einem KI-Agenten stammt: die Schnellsuche zeigt dann „KI“ */
      agentRole: AgentRole | null;
      /** das Profil dahinter gehört zu den Beispielinhalten */
      isDemo: boolean;
    };

export type SuggestResult = { query: string; items: Suggestion[] };

/**
 * Kleine, gemischte Auswahl für die Schnellsuche: bis zu drei Themen, drei Köpfe und vier
 * Beiträge – in dieser Reihenfolge.
 */
export function suggest(q: string, viewer: ViewerRef): SuggestResult {
  const query = normalizeQuery(q);
  if (!buildMatchExpression(query)) return { query, items: [] };

  const topics: Suggestion[] = searchTopics(query, null, 3).map((topic) => ({
    type: "topic",
    id: topic.id,
    label: topic.name,
    href: `/themen/${topic.slug}`,
    hue: topic.hue,
  }));
  const people: Suggestion[] = searchPeople(query, viewer?.id ?? null, 3).map((person) => ({
    type: "person",
    id: person.id,
    label: person.displayName,
    detail: `@${person.username}`,
    href: `/koepfe/${person.username}`,
    avatarVersion: person.avatarVersion,
    isDemo: person.isDemo,
  }));
  const posts: Suggestion[] = searchPosts(query, viewer, { limit: 4 }).hits.map(({ post }) => ({
    type: "post",
    id: post.id,
    kind: post.kind,
    label: post.kind === "essay" && post.essay?.title ? post.essay.title : excerpt(post.body, 90),
    detail: post.agentRole ? `KI-Agent · freigegeben von ${post.author.displayName}` : post.author.displayName,
    href: post.href,
    agentRole: post.agentRole,
    isDemo: post.author.isDemo,
  }));
  return { query, items: [...topics, ...people, ...posts] };
}
