import "server-only";

import { and, asc, count, desc, eq, gt, inArray, isNotNull, lt, ne, or, type SQL, sql } from "drizzle-orm";

import { db, schema } from "@/db";

import { canSeePost, hydratePosts, isPublic, selectPosts } from "./hydrate";
import type { PostPage, PostView, StreamTab, ViewerRef } from "./types";

const { posts, users, essays, postTopics, follows, topicFollows, bookmarks } = schema;

const DAY = 24 * 60 * 60 * 1000;
export const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

/** Öffentlich sichtbar: veröffentlicht und von einem aktiven Konto – auch für Zähler anderer Module. */
export { isPublic };
/** Für Ströme: nur Beiträge, die ein Gespräch eröffnen. */
const isTopLevel = eq(posts.isReply, false);

/** Anzahl der Resonanz als Ausdruck für Sortierungen. */
const resonanceTotal = sql<number>`(SELECT count(*) FROM resonances WHERE resonances.post_id = ${posts.id})`;

function clampLimit(limit: number | undefined): number {
  return Math.min(Math.max(1, Math.floor(limit ?? DEFAULT_PAGE_SIZE)), MAX_PAGE_SIZE);
}

/* ─────────────────────────────── Blättern ─────────────────────────────── */

/** Seiten nach Zeit: der Cursor ist „<Zeitpunkt>_<Kennung>“ des letzten gezeigten Beitrags. */
function pageByTime(where: SQL | undefined, viewer: ViewerRef, limit: number, cursor?: string | null): PostPage {
  let after: SQL | undefined;
  const match = cursor?.match(/^(\d{1,16})_([a-z0-9]{6,40})$/);
  if (match) {
    const time = Number(match[1]);
    after = or(lt(posts.publishedAt, time), and(eq(posts.publishedAt, time), lt(posts.id, match[2]!)));
  }
  const rows = selectPosts()
    .where(and(where, after))
    .orderBy(desc(posts.publishedAt), desc(posts.id))
    .limit(limit + 1)
    .all();
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    posts: hydratePosts(page, viewer),
    nextCursor: rows.length > limit && last ? `${last.publishedAt ?? last.createdAt}_${last.id}` : null,
  };
}

/**
 * Seiten nach Resonanz: der Cursor ist „<Resonanz>_<Zeitpunkt>_<Kennung>“ des letzten gezeigten
 * Beitrags. Es geht mit dem weiter, was in der Reihenfolge danach kommt – so erscheint nichts
 * doppelt, auch wenn sich die Resonanz zwischen zwei Seiten ändert. (Ein Beitrag, der inzwischen
 * nach vorn gerückt ist, fehlt dann auf der nächsten Seite; er steht beim nächsten Besuch oben.)
 */
function pageByResonance(where: SQL | undefined, viewer: ViewerRef, limit: number, cursor?: string | null): PostPage {
  let after: SQL | undefined;
  const match = cursor?.match(/^(\d{1,9})_(\d{1,16})_([a-z0-9]{6,40})$/);
  if (match) {
    const total = Number(match[1]);
    const time = Number(match[2]);
    after = or(
      lt(resonanceTotal, total),
      and(eq(resonanceTotal, total), or(lt(posts.publishedAt, time), and(eq(posts.publishedAt, time), lt(posts.id, match[3]!)))),
    );
  }
  const rows = selectPosts()
    .where(and(where, after))
    .orderBy(desc(resonanceTotal), desc(posts.publishedAt), desc(posts.id))
    .limit(limit + 1)
    .all();
  const page = hydratePosts(rows.slice(0, limit), viewer);
  const last = page[page.length - 1];
  return {
    posts: page,
    nextCursor: rows.length > limit && last ? `${last.resonanceCount}_${last.publishedAt}_${last.id}` : null,
  };
}

/* ─────────────────────────────── Einzelner Beitrag und Gespräch ─────────────────────────────── */

export function getPost(id: string, viewer: ViewerRef): PostView | null {
  const row = selectPosts().where(eq(posts.id, id)).get();
  if (!row || !canSeePost(row, viewer)) return null;
  return hydratePosts([row], viewer)[0] ?? null;
}

export function getPostsByIds(ids: string[], viewer: ViewerRef): PostView[] {
  if (ids.length === 0) return [];
  const rows = selectPosts().where(inArray(posts.id, ids)).all().filter((row) => canSeePost(row, viewer));
  const byId = new Map(hydratePosts(rows, viewer).map((post) => [post.id, post]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export type Thread = {
  post: PostView;
  /** vom Anfang des Gesprächs bis zum direkt beantworteten Beitrag */
  ancestors: PostView[];
  /** direkte Antworten, älteste zuerst */
  replies: PostView[];
  /** true, wenn dies eine Antwort ist, deren Bezug gelöscht wurde */
  parentRemoved: boolean;
  /**
   * true, wenn der Weg nach oben an einem Beitrag endet, den es gibt, den diese Person aber nicht
   * sehen darf (ausgeblendet, zurückgezogen, Konto gesperrt). Warum, bleibt offen.
   */
  parentHidden: boolean;
  /** Anfang des Gesprächs, falls er nicht ohnehin unter den Vorgängern ist */
  root: PostView | null;
};

export function getThread(postId: string, viewer: ViewerRef, replyLimit = 200): Thread | null {
  const post = getPost(postId, viewer);
  if (!post) return null;

  const ancestors: PostView[] = [];
  let parentId = post.replyToId;
  let chainBroken = post.isReply && post.replyToId === null;
  let parentHidden = false;
  for (let depth = 0; parentId && depth < 40; depth++) {
    const parent = getPost(parentId, viewer);
    if (!parent) {
      chainBroken = true;
      parentHidden = true;
      break;
    }
    ancestors.unshift(parent);
    if (parent.isReply && parent.replyToId === null) chainBroken = true;
    parentId = parent.replyToId;
  }

  const replyRows = selectPosts()
    .where(and(eq(posts.replyToId, postId), isPublic))
    .orderBy(asc(posts.publishedAt), asc(posts.id))
    .limit(replyLimit)
    .all();

  const firstKnown = ancestors[0] ?? post;
  const root =
    chainBroken && firstKnown.rootId && firstKnown.rootId !== firstKnown.id ? getPost(firstKnown.rootId, viewer) : null;

  return {
    post,
    ancestors,
    replies: hydratePosts(replyRows, viewer),
    parentRemoved: post.isReply && post.replyToId === null,
    parentHidden,
    root,
  };
}

/* ─────────────────────────────── Ströme ─────────────────────────────── */

type StreamOptions = { tab: StreamTab; viewer: ViewerRef; limit?: number; cursor?: string | null };

/**
 * Der Strom im Denkraum. Die Blasenansicht zeigt dieselbe Auswahl (erste Seite).
 * - „neu“: alles, Neuestes zuerst
 * - „resonanz“: was in den letzten 30 Tagen am meisten Resonanz bekam
 * - „fuer-dich“: Beiträge von Köpfen und zu Themen, denen man folgt (leer für Gäste)
 */
export function listStream({ tab, viewer, limit, cursor }: StreamOptions): PostPage {
  const size = clampLimit(limit);
  const base = and(isPublic, isTopLevel);

  if (tab === "resonanz") {
    const since = Date.now() - 30 * DAY;
    const recent = db
      .select({ total: count() })
      .from(posts)
      .innerJoin(users, eq(users.id, posts.authorId))
      .where(and(base, gt(posts.publishedAt, since)))
      .get();
    // Solange die Plattform jung ist, reicht ein Monat nicht für eine volle Seite.
    const window = (recent?.total ?? 0) >= size ? gt(posts.publishedAt, since) : undefined;
    return pageByResonance(and(base, window), viewer, size, cursor);
  }

  if (tab === "fuer-dich") {
    if (!viewer) return { posts: [], nextCursor: null };
    const followedPeople = db.select({ id: follows.followeeId }).from(follows).where(eq(follows.followerId, viewer.id));
    const followedTopicPosts = db
      .select({ id: postTopics.postId })
      .from(postTopics)
      .innerJoin(topicFollows, eq(topicFollows.topicId, postTopics.topicId))
      .where(eq(topicFollows.userId, viewer.id));
    return pageByTime(
      and(base, ne(posts.authorId, viewer.id), or(inArray(posts.authorId, followedPeople), inArray(posts.id, followedTopicPosts))),
      viewer,
      size,
      cursor,
    );
  }

  return pageByTime(base, viewer, size, cursor);
}

/** So viel Eigenes steht höchstens vorn. */
const OWN_RECENT_LIMIT = 5;

/**
 * Eigene Beiträge der obersten Ebene aus den letzten 24 Stunden, Neuestes zuerst (höchstens fünf).
 * Der Denkraum stellt sie auf „Für dich“ der Auswahl voran: wer gerade etwas geteilt hat, sieht
 * es dort als Blase und im Strom. `listStream` selbst bleibt ohne Eigenes.
 */
export function listOwnRecent(options: { viewer: NonNullable<ViewerRef>; now?: number }): PostView[] {
  const since = (options.now ?? Date.now()) - DAY;
  const rows = selectPosts()
    .where(and(isPublic, isTopLevel, eq(posts.authorId, options.viewer.id), gt(posts.publishedAt, since)))
    .orderBy(desc(posts.publishedAt), desc(posts.id))
    .limit(OWN_RECENT_LIMIT)
    .all();
  return hydratePosts(rows, options.viewer);
}

/**
 * Stellt Eigenes einer Seite voran, ohne etwas doppelt zu zeigen. Der Cursor bleibt der der Seite:
 * „Mehr laden“ geht dort weiter, wo die Auswahl endet.
 */
export function withOwnFirst(page: PostPage, own: PostView[]): PostPage {
  if (own.length === 0) return page;
  const ownIds = new Set(own.map((post) => post.id));
  return { posts: [...own, ...page.posts.filter((post) => !ownIds.has(post.id))], nextCursor: page.nextCursor };
}

export type AuthorTab = "thinkles" | "essays" | "antworten";

export function listByAuthor(options: { authorId: string; tab: AuthorTab; viewer: ViewerRef; limit?: number; cursor?: string | null }): PostPage {
  const kindFilter =
    options.tab === "essays"
      ? eq(posts.kind, "essay")
      : and(ne(posts.kind, "essay"), eq(posts.isReply, options.tab === "antworten"));
  return pageByTime(and(isPublic, eq(posts.authorId, options.authorId), kindFilter), options.viewer, clampLimit(options.limit), options.cursor);
}

export function listByTopic(options: { topicId: string; sort: "neu" | "resonanz"; viewer: ViewerRef; limit?: number; cursor?: string | null }): PostPage {
  const inTopic = inArray(posts.id, db.select({ id: postTopics.postId }).from(postTopics).where(eq(postTopics.topicId, options.topicId)));
  const where = and(isPublic, isTopLevel, inTopic);
  return options.sort === "resonanz"
    ? pageByResonance(where, options.viewer, clampLimit(options.limit), options.cursor)
    : pageByTime(where, options.viewer, clampLimit(options.limit), options.cursor);
}

/**
 * Die Bibliothek: Gemerktes, zuletzt Gemerktes zuerst. Der Cursor ist „<Zeitpunkt des Merkens>_<Beitrag>“
 * des letzten Eintrags; die Kennung entscheidet, wenn zwei Einträge dieselbe Millisekunde tragen.
 */
export function listBookmarks(options: { viewer: NonNullable<ViewerRef>; limit?: number; cursor?: string | null }): PostPage {
  const size = clampLimit(options.limit);
  let after: SQL | undefined;
  const match = options.cursor?.match(/^(\d{1,16})(?:_([a-z0-9]{6,40}))?$/);
  if (match) {
    const time = Number(match[1]);
    after = match[2] ? or(lt(bookmarks.createdAt, time), and(eq(bookmarks.createdAt, time), lt(bookmarks.postId, match[2]))) : lt(bookmarks.createdAt, time);
  }
  const marks = db
    .select({ postId: bookmarks.postId, createdAt: bookmarks.createdAt })
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, options.viewer.id), after))
    .orderBy(desc(bookmarks.createdAt), desc(bookmarks.postId))
    .limit(size + 1)
    .all();
  const page = marks.slice(0, size);
  const last = page[page.length - 1];
  return {
    posts: getPostsByIds(page.map((mark) => mark.postId), options.viewer),
    nextCursor: marks.length > size && last ? `${last.createdAt}_${last.postId}` : null,
  };
}

/* ─────────────────────────────── Essays ─────────────────────────────── */

/**
 * „Essay der Woche“: der zuletzt von der Moderation ausgewählte; sonst der mit der meisten
 * Resonanz aus den letzten 14 Tagen; sonst der neueste.
 */
export function getFeaturedEssay(viewer: ViewerRef): PostView | null {
  const essayBase = and(isPublic, eq(posts.kind, "essay"), isNotNull(essays.slug));
  const row =
    selectPosts().where(and(essayBase, isNotNull(essays.featuredAt))).orderBy(desc(essays.featuredAt)).limit(1).get() ??
    selectPosts()
      .where(and(essayBase, gt(posts.publishedAt, Date.now() - 14 * DAY), gt(resonanceTotal, 0)))
      .orderBy(desc(resonanceTotal), desc(posts.publishedAt))
      .limit(1)
      .get() ??
    selectPosts().where(essayBase).orderBy(desc(posts.publishedAt)).limit(1).get();
  return row ? (hydratePosts([row], viewer)[0] ?? null) : null;
}

/** Repliken (Antworten in Essay-Länge) auf einen Beitrag. */
export function countRepliken(postId: string): number {
  const row = db
    .select({ total: count() })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(eq(posts.replyToId, postId), eq(posts.kind, "essay"), isPublic))
    .get();
  return row?.total ?? 0;
}
