import "server-only";

import { and, count, eq, inArray } from "drizzle-orm";

import { db, type DbOrTx, schema } from "@/db";

import type { PostView, ViewerRef } from "./types";

const { posts, users, userAvatars, media, essays, postTopics, topics, resonances, bookmarks } = schema;

/** Die Spalten, aus denen ein `PostView` entsteht. */
const postColumns = {
  id: posts.id,
  kind: posts.kind,
  status: posts.status,
  body: posts.body,
  isReply: posts.isReply,
  replyToId: posts.replyToId,
  rootId: posts.rootId,
  originId: posts.originId,
  agentRole: posts.agentRole,
  hiddenReason: posts.hiddenReason,
  createdAt: posts.createdAt,
  publishedAt: posts.publishedAt,
  isDemo: posts.isDemo,
  authorId: users.id,
  authorUsername: users.username,
  authorName: users.displayName,
  authorTagline: users.tagline,
  authorIsDemo: users.isDemo,
  authorStatus: users.status,
  authorAvatar: userAvatars.updatedAt,
  mediaId: media.id,
  mediaKind: media.kind,
  mediaDurationMs: media.durationMs,
  mediaWidth: media.width,
  mediaHeight: media.height,
  mediaPeaks: media.peaks,
  mediaPosterKey: media.posterKey,
  mediaStatus: media.status,
  essaySlug: essays.slug,
  essayTitle: essays.title,
  essaySubtitle: essays.subtitle,
  essayReadingMinutes: essays.readingMinutes,
};

/**
 * Grundabfrage für Beiträge samt Verfasser, Aufnahme und Essay-Daten. Bedingungen, Sortierung
 * und Begrenzung hängt der Aufrufer an; das Ergebnis geht durch `hydratePosts`.
 */
export function selectPosts(tx: DbOrTx = db) {
  return tx
    .select(postColumns)
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .leftJoin(userAvatars, eq(userAvatars.userId, users.id))
    .leftJoin(media, eq(media.id, posts.mediaId))
    .leftJoin(essays, eq(essays.postId, posts.id));
}

export type PostRow = ReturnType<ReturnType<typeof selectPosts>["all"]>[number];

/**
 * Öffentlich sichtbar: veröffentlicht und von einem aktiven Konto. Jede Liste und jeder Zähler
 * dazu benutzt diese eine Bedingung (die Abfrage muss `users` über `posts.authorId` verbinden) –
 * so zeigt eine Zahl nie mehr an, als die Liste darunter enthält.
 */
export const isPublic = and(eq(posts.status, "published"), eq(users.status, "active"));

/** Darf diese Person den Beitrag sehen? Öffentlich ist nur Veröffentlichtes aktiver Konten. */
export function canSeePost(row: Pick<PostRow, "status" | "authorId" | "authorStatus">, viewer: ViewerRef): boolean {
  if (row.status === "published" && row.authorStatus === "active") return true;
  if (!viewer) return false;
  return viewer.isAdmin || viewer.id === row.authorId;
}

export function postHref(row: Pick<PostRow, "id" | "kind" | "essaySlug">): string {
  if (row.kind === "essay") return row.essaySlug ? `/essay/${row.essaySlug}` : `/schreiben/${row.id}`;
  return `/t/${row.id}`;
}

/**
 * Ergänzt Themen, Zähler und den Bezug zur schauenden Person – mit wenigen Abfragen für die
 * ganze Liste statt einigen pro Beitrag. Die Reihenfolge der Zeilen bleibt erhalten.
 */
export function hydratePosts(rows: PostRow[], viewer: ViewerRef, tx: DbOrTx = db): PostView[] {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);

  const topicsByPost = new Map<string, PostView["topics"]>();
  const topicRows = tx
    .select({ postId: postTopics.postId, id: topics.id, slug: topics.slug, name: topics.name, hue: topics.hue })
    .from(postTopics)
    .innerJoin(topics, eq(topics.id, postTopics.topicId))
    .where(inArray(postTopics.postId, ids))
    .orderBy(postTopics.position, topics.position)
    .all();
  for (const { postId, ...topic } of topicRows) {
    const list = topicsByPost.get(postId);
    if (list) list.push(topic);
    else topicsByPost.set(postId, [topic]);
  }

  const resonanceByPost = new Map(
    tx
      .select({ postId: resonances.postId, total: count() })
      .from(resonances)
      .where(inArray(resonances.postId, ids))
      .groupBy(resonances.postId)
      .all()
      .map((row) => [row.postId, row.total]),
  );

  const repliesByPost = new Map(
    tx
      .select({ postId: posts.replyToId, total: count() })
      .from(posts)
      .innerJoin(users, eq(users.id, posts.authorId))
      .where(and(inArray(posts.replyToId, ids), isPublic))
      .groupBy(posts.replyToId)
      .all()
      .map((row) => [row.postId, row.total]),
  );

  const resonated = new Set<string>();
  const bookmarked = new Set<string>();
  if (viewer) {
    for (const row of tx
      .select({ postId: resonances.postId })
      .from(resonances)
      .where(and(eq(resonances.userId, viewer.id), inArray(resonances.postId, ids)))
      .all()) {
      resonated.add(row.postId);
    }
    for (const row of tx
      .select({ postId: bookmarks.postId })
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, viewer.id), inArray(bookmarks.postId, ids)))
      .all()) {
      bookmarked.add(row.postId);
    }
  }

  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    status: row.status,
    body: row.body,
    author: {
      id: row.authorId,
      username: row.authorUsername,
      displayName: row.authorName,
      tagline: row.authorTagline,
      avatarVersion: row.authorAvatar ?? null,
      isDemo: row.authorIsDemo,
    },
    topics: topicsByPost.get(row.id) ?? [],
    media:
      row.mediaId && row.mediaKind
        ? {
            id: row.mediaId,
            kind: row.mediaKind,
            durationMs: row.mediaDurationMs ?? 0,
            width: row.mediaWidth ?? null,
            height: row.mediaHeight ?? null,
            peaks: row.mediaPeaks ?? null,
            hasPoster: Boolean(row.mediaPosterKey),
            status: row.mediaStatus ?? "ready",
          }
        : null,
    essay:
      row.kind === "essay"
        ? {
            slug: row.essaySlug ?? null,
            title: row.essayTitle ?? "",
            subtitle: row.essaySubtitle ?? "",
            readingMinutes: row.essayReadingMinutes ?? 1,
          }
        : null,
    isReply: row.isReply,
    replyToId: row.replyToId,
    rootId: row.rootId,
    originId: row.originId,
    agentRole: row.agentRole,
    publishedAt: row.publishedAt ?? row.createdAt,
    resonanceCount: resonanceByPost.get(row.id) ?? 0,
    replyCount: repliesByPost.get(row.id) ?? 0,
    viewer: {
      resonated: resonated.has(row.id),
      bookmarked: bookmarked.has(row.id),
      isAuthor: viewer?.id === row.authorId,
    },
    href: postHref(row),
    hiddenReason: row.status === "hidden" ? (row.hiddenReason ?? "") : null,
    isDemo: row.isDemo,
  }));
}
