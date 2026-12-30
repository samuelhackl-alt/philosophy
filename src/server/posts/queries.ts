import "server-only";

import { and, asc, count, desc, eq, gt, inArray, isNotNull, lt, lte, ne, or, type SQL, sql } from "drizzle-orm";

import { db, schema } from "@/db";
import { forgetShared, remember } from "@/server/shared-memory";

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
 * Woher die Reihenfolge nach Resonanz ihre Beiträge nimmt. `CROSS JOIN` legt für SQLite die
 * Reihenfolge fest, in der es die Tabellen liest (es stellt sie sonst selbst um – ohne Statistik
 * nicht immer klug): Der Strom beginnt bei den Beiträgen, ein Thema bei seinen eigenen Zeilen in
 * `post_topics`. So kostet die Liste eines Themas, was das Thema groß ist, nicht was die Plattform groß ist.
 */
const FROM_STREAM = sql`${posts} CROSS JOIN ${users} ON ${users.id} = ${posts.authorId}`;
const FROM_TOPIC = sql`${postTopics} CROSS JOIN ${posts} ON ${posts.id} = ${postTopics.postId} CROSS JOIN ${users} ON ${users.id} = ${posts.authorId}`;

/** Die Reihenfolge nach Resonanz schaut zuerst auf einen Monat; ist dort zu wenig los, weiter zurück. */
const RESONANCE_WINDOW_DAYS = [30, 90, 365];

/**
 * Das Zeitfenster für die Reihenfolge nach Resonanz: das kleinste, in dem es eine volle Seite gibt.
 * Ohne Fenster müsste jede Anfrage die Resonanz aller Beiträge zählen, um die ersten zwanzig zu
 * finden. Nur solange es im ganzen letzten Jahr keine volle Seite gibt (junge Plattform, stilles
 * Thema), gilt alles – dann ist es auch wenig.
 */
function resonanceWindow(from: SQL, where: SQL | undefined, size: number, now: number): SQL | undefined {
  for (const days of RESONANCE_WINDOW_DAYS) {
    const recent = gt(posts.publishedAt, now - days * DAY);
    // Gefragt ist nur „mindestens eine Seite?“ – gezählt wird deshalb höchstens bis dorthin.
    const found = db.all<{ hit: number }>(sql`SELECT 1 AS hit FROM ${from} WHERE ${and(where, recent)} LIMIT ${size}`);
    if (found.length >= size) return recent;
  }
  return undefined;
}

/**
 * Seiten nach Resonanz: der Cursor ist „<Resonanz>_<Zeitpunkt>_<Kennung>“ des letzten gezeigten
 * Beitrags. Es geht mit dem weiter, was in der Reihenfolge danach kommt – so erscheint nichts
 * doppelt, auch wenn sich die Resonanz zwischen zwei Seiten ändert. (Ein Beitrag, der inzwischen
 * nach vorn gerückt ist, fehlt dann auf der nächsten Seite; er steht beim nächsten Besuch oben.)
 *
 * Zwei Schritte: zuerst nur die Kennungen in der richtigen Reihenfolge (aus `from`, im Zeitfenster),
 * dann die Beiträge dazu.
 */
function pageByResonance(from: SQL, where: SQL | undefined, viewer: ViewerRef, limit: number, cursor?: string | null): PostPage {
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
  const window = resonanceWindow(from, where, limit, Date.now());
  const ids = db
    .all<{ id: string }>(
      sql`SELECT ${posts.id} AS id FROM ${from} WHERE ${and(where, window, after)} ORDER BY ${resonanceTotal} DESC, ${posts.publishedAt} DESC, ${posts.id} DESC LIMIT ${limit + 1}`,
    )
    .map((row) => row.id);
  const pageIds = ids.slice(0, limit);
  const byId = new Map((pageIds.length > 0 ? selectPosts().where(inArray(posts.id, pageIds)).all() : []).map((row) => [row.id, row]));
  const page = hydratePosts(pageIds.flatMap((id) => byId.get(id) ?? []), viewer);
  const last = page[page.length - 1];
  return {
    posts: page,
    nextCursor: ids.length > limit && last ? `${last.resonanceCount}_${last.publishedAt}_${last.id}` : null,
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

/**
 * Welche dieser Beiträge öffentlich zu sehen sind (`isPublic`): Eine Liste, die der Browser sich für
 * „Zurück“ gemerkt hatte, fragt damit nach, was inzwischen ausgeblendet, zurückgezogen oder gelöscht
 * wurde oder zu einem gesperrten Konto gehört.
 */
export function publicPostIds(ids: string[]): string[] {
  if (ids.length === 0) return [];
  // Gesucht wird über die Kennungen; was öffentlich ist, entscheidet danach dieselbe Regel wie für
  // Gäste auf der Seite eines Beitrags (`canSeePost` ohne schauende Person). Stünde die Bedingung
  // in der Abfrage, begänne die Datenbank bei allen veröffentlichten Beiträgen (siehe plaene.test.ts).
  return db
    .select({ id: posts.id, status: posts.status, authorId: posts.authorId, authorStatus: users.status })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(inArray(posts.id, ids))
    .all()
    .filter((row) => canSeePost(row, null))
    .map((row) => row.id);
}

export type Thread = {
  post: PostView;
  /** vom Anfang des Gesprächs bis zum direkt beantworteten Beitrag */
  ancestors: PostView[];
  /** direkte Antworten, älteste zuerst – eine Seite davon (siehe `ThreadOptions`) */
  replies: PostView[];
  /** Cursor für die Antworten nach dieser Seite (`listReplies`); `null`: mit dieser Seite endet das Gespräch */
  replyCursor: string | null;
  /** true, wenn die Seite nicht mit der ersten Antwort beginnt (ein Cursor aus `?vor=` galt und davor steht etwas) */
  repliesContinued: boolean;
  /**
   * Eigene Antworten der schauenden Person aus den letzten 24 Stunden, die erst hinter dieser Seite
   * kämen (im Verlauf, höchstens fünf): Wer gerade geantwortet hat, sieht seine Antwort sofort.
   */
  ownReplies: PostView[];
  /** So viele direkte Antworten gibt es insgesamt – die Zahl, die über dem Gespräch steht. */
  replyTotal: number;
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

/** So viele Antworten zeigt ein Gespräch je Seite; „Mehr laden“ holt die nächste. */
export const REPLY_PAGE_SIZE = 50;
/** So viele eigene neue Antworten stehen höchstens schon da, bevor ihre Seite geladen ist. */
const OWN_REPLY_LIMIT = 5;

/** Direkte, öffentlich sichtbare Antworten auf einen Beitrag; auf Wunsch ohne Repliken (Essays als Antwort). */
function repliesTo(postId: string, withoutEssays: boolean | undefined): SQL | undefined {
  return and(eq(posts.replyToId, postId), isPublic, withoutEssays ? ne(posts.kind, "essay") : undefined);
}

/** Die Form des Cursors nach Zeit: „<Zeitpunkt>_<Kennung>“. */
const TIME_CURSOR = /^(\d{1,16})_([a-z0-9]{6,40})$/;

/** „später im Verlauf als …“: nach Zeitpunkt, bei gleichem Zeitpunkt nach Kennung. */
function laterThan(time: number, id: string): SQL | undefined {
  return or(gt(posts.publishedAt, time), and(eq(posts.publishedAt, time), gt(posts.id, id)));
}

/**
 * Ob im Verlauf bis zu dieser Stelle (sie eingeschlossen) überhaupt eine sichtbare Antwort steht.
 * Sonst beginnt die Seite hinter dem Cursor am Anfang des Gesprächs – und ist nicht „weiter hinten“.
 */
function hasRepliesUpTo(postId: string, withoutEssays: boolean | undefined, time: number, id: string): boolean {
  const row = db
    .select({ id: posts.id })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(repliesTo(postId, withoutEssays), or(lt(posts.publishedAt, time), and(eq(posts.publishedAt, time), lte(posts.id, id)))))
    .limit(1)
    .get();
  return row !== undefined;
}

type ReplyListOptions = {
  postId: string;
  viewer: ViewerRef;
  /** Cursor der vorigen Seite; ohne Angabe (oder in anderer Form) beginnt die Liste bei der ersten Antwort */
  cursor?: string | null;
  limit?: number;
  /** Repliken weglassen – die Leseansicht eines Essays führt sie in einer eigenen Liste */
  withoutEssays?: boolean;
};

/**
 * Eine Seite der direkten Antworten auf einen Beitrag, im Verlauf (älteste zuerst). Der Cursor ist
 * „<Zeitpunkt>_<Kennung>“ der letzten gezeigten Antwort – dieselbe Form wie bei den Strömen, nur
 * geht es hier vorwärts in der Zeit.
 */
export function listReplies(options: ReplyListOptions): PostPage {
  const size = clampLimit(options.limit ?? REPLY_PAGE_SIZE);
  const match = options.cursor?.match(TIME_CURSOR);
  const rows = selectPosts()
    .where(and(repliesTo(options.postId, options.withoutEssays), match ? laterThan(Number(match[1]), match[2]!) : undefined))
    .orderBy(asc(posts.publishedAt), asc(posts.id))
    .limit(size + 1)
    .all();
  const page = rows.slice(0, size);
  const last = page[page.length - 1];
  return {
    posts: hydratePosts(page, options.viewer),
    nextCursor: rows.length > size && last ? `${last.publishedAt ?? last.createdAt}_${last.id}` : null,
  };
}

/** Die neuesten direkten Antworten, trotzdem im Verlauf (älteste zuerst) – das liest der KI-Agent. */
function listLatestReplies(postId: string, viewer: ViewerRef, limit: number, withoutEssays: boolean | undefined): PostView[] {
  const rows = selectPosts()
    .where(repliesTo(postId, withoutEssays))
    .orderBy(desc(posts.publishedAt), desc(posts.id))
    .limit(limit)
    .all();
  return hydratePosts(rows.reverse(), viewer);
}

/**
 * Eigene Antworten aus den letzten 24 Stunden, die im Verlauf erst nach `last` kommen (höchstens
 * fünf, älteste zuerst). Ein langes Gespräch zeigt sie unter „Mehr laden“: Die Antwort, die jemand
 * gerade gesendet hat, steht sonst auf einer Seite, die noch nicht geladen ist.
 */
function listOwnRepliesAfter(postId: string, viewer: NonNullable<ViewerRef>, last: PostView, withoutEssays: boolean | undefined, now: number): PostView[] {
  const rows = selectPosts()
    .where(and(repliesTo(postId, withoutEssays), eq(posts.authorId, viewer.id), gt(posts.publishedAt, now - DAY), laterThan(last.publishedAt, last.id)))
    .orderBy(desc(posts.publishedAt), desc(posts.id))
    .limit(OWN_REPLY_LIMIT)
    .all();
  return hydratePosts(rows.reverse(), viewer);
}

export type ThreadOptions = {
  /**
   * Welche Antworten mitkommen: `first` (Standard) – die erste Seite im Verlauf bzw. die Seite nach
   * `replyCursor`; `latest` – die neuesten (für den KI-Agenten, der an das Ende des Gesprächs
   * anschließt); `none` – keine (wer nur wissen will, ob es den Beitrag gibt).
   */
  replies?: "first" | "latest" | "none";
  /** Cursor aus `?vor=` bzw. von „Mehr laden“ */
  replyCursor?: string | null;
  /** so viele Antworten höchstens (Standard: `REPLY_PAGE_SIZE`) */
  replyLimit?: number;
  /** Repliken weglassen (Leseansicht eines Essays) */
  withoutEssays?: boolean;
  now?: number;
};

export function getThread(postId: string, viewer: ViewerRef, options: ThreadOptions = {}): Thread | null {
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

  const mode = options.replies ?? "first";
  const { withoutEssays } = options;
  let page: PostPage = { posts: [], nextCursor: null };
  let repliesContinued = false;
  let ownReplies: PostView[] = [];
  if (mode === "latest") {
    page = { posts: listLatestReplies(postId, viewer, clampLimit(options.replyLimit ?? REPLY_PAGE_SIZE), withoutEssays), nextCursor: null };
  } else if (mode === "first") {
    const list = (cursor: string | null) => listReplies({ postId, viewer, cursor, limit: options.replyLimit, withoutEssays });
    const at = options.replyCursor?.match(TIME_CURSOR);
    if (options.replyCursor && at) {
      page = list(options.replyCursor);
      // „Weiter hinten“ ist die Seite nur, wenn vor dem Cursor etwas steht – ein Cursor vor dem Anfang
      // (ausgedachter oder alter Link) zeigt schlicht die erste Seite.
      repliesContinued = page.posts.length > 0 && hasRepliesUpTo(postId, withoutEssays, Number(at[1]), at[2]!);
      if (!repliesContinued && page.posts.length === 0) page = list(null);
    } else {
      page = list(null);
    }
    const last = page.posts[page.posts.length - 1];
    // Nur wenn es hinter dieser Seite weitergeht, kann dort etwas Eigenes verborgen sein.
    if (viewer && last && page.nextCursor) ownReplies = listOwnRepliesAfter(postId, viewer, last, withoutEssays, options.now ?? Date.now());
  }

  const firstKnown = ancestors[0] ?? post;
  const root =
    chainBroken && firstKnown.rootId && firstKnown.rootId !== firstKnown.id ? getPost(firstKnown.rootId, viewer) : null;

  return {
    post,
    ancestors,
    replies: page.posts,
    replyCursor: page.nextCursor,
    repliesContinued,
    ownReplies,
    // Dieselbe Zahl wie am Beitrag selbst (`replyCount`); ohne Repliken, wenn sie hier nicht mitzählen.
    replyTotal: Math.max(0, post.replyCount - (withoutEssays ? countRepliken(postId) : 0)),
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

  if (tab === "resonanz") return pageByResonance(FROM_STREAM, base, viewer, size, cursor);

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
  if (options.sort === "resonanz") {
    const ofTopic = and(eq(postTopics.topicId, options.topicId), isPublic, isTopLevel);
    return pageByResonance(FROM_TOPIC, ofTopic, options.viewer, clampLimit(options.limit), options.cursor);
  }
  const inTopic = inArray(posts.id, db.select({ id: postTopics.postId }).from(postTopics).where(eq(postTopics.topicId, options.topicId)));
  return pageByTime(and(isPublic, isTopLevel, inTopic), options.viewer, clampLimit(options.limit), options.cursor);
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

const FEATURED_ESSAY = "essay:featured";

/**
 * Welcher Essay „Essay der Woche“ ist: der zuletzt von der Moderation ausgewählte; sonst der mit
 * der meisten Resonanz aus den letzten 14 Tagen; sonst der neueste. Die Abfrage beginnt bei den
 * Essays (`CROSS JOIN` hält die Reihenfolge fest) – es gibt hundertmal weniger davon als Beiträge.
 */
function featuredEssayId(): string | null {
  const pick = (extra: SQL, order: SQL) =>
    db.get<{ id: string } | undefined>(sql`
      SELECT ${essays.postId} AS id
        FROM ${essays}
        CROSS JOIN ${posts} ON ${posts.id} = ${essays.postId}
        CROSS JOIN ${users} ON ${users.id} = ${posts.authorId}
       WHERE ${and(isPublic, eq(posts.kind, "essay"), isNotNull(essays.slug), extra)}
       ORDER BY ${order}
       LIMIT 1
    `);
  const chosen =
    pick(isNotNull(essays.featuredAt), sql`${essays.featuredAt} DESC`) ??
    pick(and(gt(posts.publishedAt, Date.now() - 14 * DAY), gt(resonanceTotal, 0))!, sql`${resonanceTotal} DESC, ${posts.publishedAt} DESC`) ??
    pick(sql`1`, sql`${posts.publishedAt} DESC`);
  return chosen?.id ?? null;
}

/**
 * „Essay der Woche“ für die schauende Person. Welcher es ist, gilt für alle und wird kurz gemerkt
 * (`remember`); der Beitrag selbst – mit eigener Resonanz und Bibliothek – wird jedes Mal gelesen.
 */
export function getFeaturedEssay(viewer: ViewerRef): PostView | null {
  const read = (id: string | null) => (id ? selectPosts().where(and(eq(posts.id, id), isPublic)).get() : undefined);
  let row = read(remember(FEATURED_ESSAY, featuredEssayId));
  if (!row) {
    // Der gemerkte Essay ist nicht mehr öffentlich (oder es war keiner gemerkt): neu bestimmen.
    forgetShared(FEATURED_ESSAY);
    row = read(remember(FEATURED_ESSAY, featuredEssayId));
  }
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
