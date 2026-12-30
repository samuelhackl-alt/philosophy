import "server-only";

import { and, desc, eq, exists, isNotNull, ne } from "drizzle-orm";

import { db, schema } from "@/db";

import { hydratePosts, selectPosts } from "./posts/hydrate";
// Was öffentlich ist, sagt allein diese eine Bedingung – für Feed und Sitemap wie für Listen und Zähler.
import { isPublic } from "./posts/queries";
import type { PostView } from "./posts/types";

const { posts, users, essays, topics } = schema;

/**
 * Beispielprofile sind erfundene Köpfe. Solange ein Konto so gekennzeichnet ist, stehen weder das
 * Profil noch seine Beiträge in der Sitemap: Suchmaschinen sollen sie nicht als Personen führen.
 * (Die Seiten selbst bleiben erreichbar; der Feed nennt sie mit dem Zusatz „Beispielprofil“.)
 */
const notExample = eq(users.isDemo, false);

export type SitemapEntry = { path: string; lastModified?: number; priority: number };

/**
 * Alle öffentlichen Adressen für Suchmaschinen: feste Seiten, Themen, Essays, Thinkles (Text, Audio
 * und Video, die ein Gespräch eröffnen), Köpfe. Je Art höchstens `limitPerKind`, die neuesten zuerst.
 */
export function listSitemapEntries(limitPerKind = 2000): SitemapEntry[] {
  const entries: SitemapEntry[] = [
    { path: "/", priority: 1 },
    { path: "/themen", priority: 0.8 },
    { path: "/koepfe", priority: 0.6 },
    { path: "/ueber", priority: 0.4 },
    { path: "/ki", priority: 0.4 },
    { path: "/richtlinien", priority: 0.3 },
    { path: "/impressum", priority: 0.1 },
    { path: "/datenschutz", priority: 0.1 },
  ];

  for (const topic of db.select({ slug: topics.slug }).from(topics).orderBy(topics.position).all()) {
    entries.push({ path: `/themen/${topic.slug}`, priority: 0.7 });
  }

  const essayRows = db
    .select({ slug: essays.slug, updatedAt: essays.updatedAt })
    .from(essays)
    .innerJoin(posts, eq(posts.id, essays.postId))
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(isPublic, notExample, isNotNull(essays.slug)))
    .orderBy(desc(posts.publishedAt))
    .limit(limitPerKind)
    .all();
  for (const row of essayRows) entries.push({ path: `/essay/${row.slug}`, lastModified: row.updatedAt, priority: 0.9 });

  const thinkleRows = db
    .select({ id: posts.id, publishedAt: posts.publishedAt })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(isPublic, notExample, eq(posts.isReply, false), ne(posts.kind, "essay")))
    .orderBy(desc(posts.publishedAt))
    .limit(limitPerKind)
    .all();
  for (const row of thinkleRows) entries.push({ path: `/t/${row.id}`, lastModified: row.publishedAt ?? undefined, priority: 0.5 });

  const people = db
    .select({ username: users.username })
    .from(users)
    .where(
      and(
        eq(users.status, "active"),
        notExample,
        exists(db.select({ id: posts.id }).from(posts).where(and(eq(posts.authorId, users.id), eq(posts.status, "published")))),
      ),
    )
    // Die neuesten Köpfe zuerst – sonst nennte die Grenze, was zufällig vorn in der Tabelle steht.
    .orderBy(desc(users.createdAt), desc(users.id))
    .limit(limitPerKind)
    .all();
  for (const person of people) entries.push({ path: `/koepfe/${person.username}`, priority: 0.5 });

  return entries;
}

export type FeedEssay = { post: PostView; updatedAt: number };

/** Die neuesten Essays für den Feed. */
export function listFeedEssays(limit = 30): FeedEssay[] {
  const rows = selectPosts()
    .where(and(isPublic, eq(posts.kind, "essay"), isNotNull(essays.slug)))
    .orderBy(desc(posts.publishedAt), desc(posts.id))
    .limit(limit)
    .all();
  const updated = new Map(
    db
      .select({ postId: essays.postId, updatedAt: essays.updatedAt })
      .from(essays)
      .all()
      .map((row) => [row.postId, row.updatedAt]),
  );
  return hydratePosts(rows, null).map((post) => ({ post, updatedAt: Math.max(updated.get(post.id) ?? 0, post.publishedAt) }));
}
