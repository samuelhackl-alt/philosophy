import "server-only";

import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";

import { db, type DbOrTx, schema } from "@/db";
import type { Essay, Post } from "@/db/schema";
import { docToText, emptyEssayDoc, type EssayDoc, essayStats, parseEssayDoc, renderEssayHtml } from "@/lib/essay";
import { excerpt } from "@/lib/text";
import { canSeePost, hydratePosts, selectPosts } from "@/server/posts/hydrate";
import { getPost } from "@/server/posts/queries";
import type { PostView, ViewerRef } from "@/server/posts/types";
import { listTopicRefs } from "@/server/topics";

import type { EssayEditState, EssayReadView, OwnEssayItem } from "./types";

const { posts, users, essays, postTopics, topics } = schema;

/** Öffentlich sichtbare Essays: veröffentlicht, von einem aktiven Konto, mit Adresse. */
const isPublicEssay = and(eq(posts.kind, "essay"), eq(posts.status, "published"), eq(users.status, "active"), isNotNull(essays.slug));

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/* ─────────────────────────────── Arbeitsfassung ─────────────────────────────── */

/** Liest ein gespeichertes Dokument. Gespeichert wird nur Geprüftes; trotzdem wird hier nichts vorausgesetzt. */
export function readStoredDoc(json: string): EssayDoc {
  if (!json) return emptyEssayDoc();
  const parsed = parseEssayDoc(json);
  return parsed.ok ? parsed.doc : emptyEssayDoc();
}

/**
 * Umfang und Textanfang einer gespeicherten Fassung – für Listen, in denen viele Essays stehen.
 * Liest das JSON ohne die volle Prüfung: es wird nur Text entnommen, nichts davon gerendert.
 */
function storedDocSummary(json: string): { excerpt: string; wordCount: number; readingMinutes: number } {
  let doc = emptyEssayDoc();
  try {
    if (json) doc = JSON.parse(json) as EssayDoc;
    return { excerpt: excerpt(docToText(doc), 180), ...essayStats(doc) };
  } catch {
    return { excerpt: "", ...essayStats(emptyEssayDoc()) };
  }
}

/** Beitrag und Essay-Zeile – nur, wenn der Essay diesem Konto gehört. */
export function findOwnEssay(postId: string, userId: string, tx: DbOrTx = db): { post: Post; essay: Essay } | undefined {
  return tx
    .select({ post: posts, essay: essays })
    .from(posts)
    .innerJoin(essays, eq(essays.postId, posts.id))
    .where(and(eq(posts.id, postId), eq(posts.authorId, userId), eq(posts.kind, "essay")))
    .get();
}

/** Von den gegebenen Themen die, die es gibt – in der gegebenen Reihenfolge, ohne Doppelte. */
export function existingTopicIds(ids: string[], tx: DbOrTx = db): string[] {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const known = new Set(tx.select({ id: topics.id }).from(topics).where(inArray(topics.id, unique)).all().map((row) => row.id));
  return unique.filter((id) => known.has(id));
}

/** Die Themen des veröffentlichten Stands, in ihrer Reihenfolge. */
export function publishedTopicIds(postId: string, tx: DbOrTx = db): string[] {
  return tx
    .select({ topicId: postTopics.topicId })
    .from(postTopics)
    .where(eq(postTopics.postId, postId))
    .orderBy(asc(postTopics.position))
    .all()
    .map((row) => row.topicId);
}

/**
 * Die Arbeitsfassung für den Editor. `null`, wenn es den Essay nicht gibt oder er jemand anderem
 * gehört – beides sieht von außen gleich aus.
 */
export function getEssayForEdit(postId: string, userId: string): EssayEditState | null {
  const row = findOwnEssay(postId, userId);
  if (!row) return null;
  const { post, essay } = row;
  const viewer: ViewerRef = { id: userId, isAdmin: false };
  const doc = readStoredDoc(essay.draftJson);
  const replyTo = post.replyToId ? getPost(post.replyToId, viewer) : null;

  return {
    id: post.id,
    status: post.status,
    slug: essay.slug,
    publicHref: post.status === "published" && essay.slug ? `/essay/${essay.slug}` : null,
    title: essay.draftTitle,
    subtitle: essay.draftSubtitle,
    doc,
    topicIds: existingTopicIds(essay.draftTopicIds),
    revision: essay.revision,
    savedAt: essay.draftUpdatedAt,
    hasUnpublishedChanges: post.status !== "draft" && essay.hasUnpublishedChanges,
    publishedAt: post.publishedAt,
    ...essayStats(doc),
    replyTo,
    parentRemoved: post.isReply && !replyTo,
    origin: post.originId ? getPost(post.originId, viewer) : null,
    hiddenReason: post.status === "hidden" ? (post.hiddenReason ?? "") : null,
  };
}

/* ─────────────────────────────── Leseansicht ─────────────────────────────── */

/**
 * Ein Essay zum Lesen. Entwürfe (auch zurückgezogene Essays) und Ausgeblendetes sehen nur die
 * Verfasserin oder der Verfasser und die Moderation; alle anderen bekommen `null`.
 * Gezeigt wird immer der veröffentlichte Stand, nie die Arbeitsfassung.
 */
export function getEssayBySlug(slug: string, viewer: ViewerRef): EssayReadView | null {
  if (slug.length > 120 || !SLUG_PATTERN.test(slug)) return null;
  const row = selectPosts()
    .where(and(eq(essays.slug, slug), eq(posts.kind, "essay")))
    .get();
  if (!row || !canSeePost(row, viewer)) return null;
  const post = hydratePosts([row], viewer)[0];
  if (!post) return null;

  const stored = db
    .select({
      contentJson: essays.contentJson,
      contentHtml: essays.contentHtml,
      wordCount: essays.wordCount,
      updatedAt: essays.updatedAt,
      featuredAt: essays.featuredAt,
      hasUnpublishedChanges: essays.hasUnpublishedChanges,
    })
    .from(essays)
    .where(eq(essays.postId, post.id))
    .get();
  if (!stored) return null;

  // Aus dem gespeicherten Dokument neu gerendert: so passen Text, Inhaltsverzeichnis und
  // Fußnoten immer zueinander. Das beim Veröffentlichen abgelegte HTML ist die Rückfallebene.
  const parsed = parseEssayDoc(stored.contentJson);
  const rendered = parsed.ok ? renderEssayHtml(parsed.doc) : { html: stored.contentHtml, toc: [], footnotes: [] };

  const replyTo = post.replyToId ? getPost(post.replyToId, viewer) : null;
  return {
    post,
    ...rendered,
    wordCount: stored.wordCount,
    revisedAt: stored.updatedAt > post.publishedAt ? stored.updatedAt : null,
    replyTo,
    parentRemoved: post.isReply && !replyTo,
    origin: post.originId ? getPost(post.originId, viewer) : null,
    isFeatured: stored.featuredAt !== null,
    hasUnpublishedChanges: post.viewer.isAuthor && post.status !== "draft" && stored.hasUnpublishedChanges,
  };
}

/* ─────────────────────────────── Eigene Essays ─────────────────────────────── */

/**
 * Alle eigenen Essays für „Entwürfe“: Entwürfe, Veröffentlichtes (mit Kennzeichen für
 * unveröffentlichte Änderungen) und Ausgeblendetes – zuletzt Bearbeitetes zuerst.
 */
export function listOwnEssays(userId: string, limit = 200): OwnEssayItem[] {
  const rows = db
    .select({ post: posts, essay: essays })
    .from(posts)
    .innerJoin(essays, eq(essays.postId, posts.id))
    .where(and(eq(posts.authorId, userId), eq(posts.kind, "essay")))
    .orderBy(desc(essays.draftUpdatedAt), desc(posts.id))
    .limit(Math.min(Math.max(1, Math.floor(limit)), 500))
    .all();
  if (rows.length === 0) return [];
  const topicById = new Map(listTopicRefs().map((topic) => [topic.id, topic]));

  return rows.map(({ post, essay }) => {
    const isPublished = post.status === "published";
    return {
      id: post.id,
      status: post.status,
      title: essay.draftTitle,
      subtitle: essay.draftSubtitle,
      ...storedDocSummary(essay.draftJson),
      topics: essay.draftTopicIds.flatMap((id) => topicById.get(id) ?? []),
      updatedAt: essay.draftUpdatedAt,
      publishedAt: post.status === "draft" ? null : post.publishedAt,
      editHref: `/schreiben/${post.id}`,
      publicHref: isPublished && essay.slug ? `/essay/${essay.slug}` : null,
      hasUnpublishedChanges: post.status !== "draft" && essay.hasUnpublishedChanges,
      wasPublished: post.status === "draft" && essay.slug !== null,
      isReplik: post.isReply,
      isExpandedThinkle: post.originId !== null,
    };
  });
}

/* ─────────────────────────────── Weiterlesen, Repliken, Herkunft ─────────────────────────────── */

/**
 * „Weiterlesen“: andere veröffentlichte Essays – zuerst die mit den meisten gemeinsamen Themen,
 * dann die derselben Person, dann die neuesten.
 */
export function listRelatedEssays(postId: string, limit = 3, viewer: ViewerRef = null): PostView[] {
  const base = db.select({ authorId: posts.authorId }).from(posts).where(eq(posts.id, postId)).get();
  if (!base) return [];
  const sharedTopics = sql<number>`(
    SELECT count(*) FROM post_topics mine
      JOIN post_topics theirs ON theirs.topic_id = mine.topic_id
     WHERE mine.post_id = ${postId} AND theirs.post_id = ${posts.id}
  )`;
  const sameAuthor = sql<number>`CASE WHEN ${posts.authorId} = ${base.authorId} THEN 1 ELSE 0 END`;
  const rows = selectPosts()
    .where(and(isPublicEssay, ne(posts.id, postId)))
    .orderBy(desc(sharedTopics), desc(sameAuthor), desc(posts.publishedAt), desc(posts.id))
    .limit(Math.min(Math.max(1, Math.floor(limit)), 12))
    .all();
  return hydratePosts(rows, viewer);
}

/** Repliken (Antworten als Essay) auf einen Beitrag, älteste zuerst. */
export function listRepliken(postId: string, viewer: ViewerRef, limit = 50): PostView[] {
  const rows = selectPosts()
    .where(and(isPublicEssay, eq(posts.replyToId, postId)))
    .orderBy(asc(posts.publishedAt), asc(posts.id))
    .limit(Math.min(Math.max(1, Math.floor(limit)), 100))
    .all();
  return hydratePosts(rows, viewer);
}

/**
 * Der Essay, zu dem eine Thinkle ausgebaut wurde – für den Hinweis an der Thinkle. Andere sehen
 * ihn erst, wenn er veröffentlicht ist; die Verfasserin oder der Verfasser sieht auch den Entwurf
 * (`href` führt dann in den Editor).
 */
export function getEssayExpandedFrom(thinkleId: string, viewer: ViewerRef): PostView | null {
  const rows = selectPosts()
    .where(and(eq(posts.originId, thinkleId), eq(posts.kind, "essay")))
    .orderBy(sql`CASE WHEN ${posts.status} = 'published' THEN 0 ELSE 1 END`, desc(posts.createdAt))
    .all()
    // Entwürfe führen in den Editor – den kann nur öffnen, wem der Essay gehört.
    .filter((row) => (row.status === "published" ? canSeePost(row, viewer) : viewer?.id === row.authorId));
  const first = rows[0];
  return first ? (hydratePosts([first], viewer)[0] ?? null) : null;
}
