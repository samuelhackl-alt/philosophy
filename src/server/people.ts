import "server-only";

import { and, count, eq, sql } from "drizzle-orm";

import { db, schema } from "@/db";
import { notify } from "@/server/notifications";
import { reindexPostsOfAuthor } from "@/server/search/indexer";

import type { Result } from "./posts/mutations";
import type { TopicRef } from "./posts/types";

const { users, userAvatars, follows, posts } = schema;

/* ─────────────────────────────── Profil ─────────────────────────────── */

export type ProfileView = {
  id: string;
  username: string;
  displayName: string;
  tagline: string;
  bio: string;
  website: string;
  avatarVersion: number | null;
  isDemo: boolean;
  createdAt: number;
  followerCount: number;
  followingCount: number;
  thinkleCount: number;
  essayCount: number;
  replyCount: number;
  viewer: { isSelf: boolean; follows: boolean; followedBy: boolean };
  /** die Themen, zu denen dieser Kopf am meisten beiträgt */
  topics: Array<TopicRef & { postCount: number }>;
};

export function getProfile(username: string, viewerId: string | null): ProfileView | null {
  const user = db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      tagline: users.tagline,
      bio: users.bio,
      website: users.website,
      isDemo: users.isDemo,
      createdAt: users.createdAt,
      status: users.status,
      avatarVersion: userAvatars.updatedAt,
    })
    .from(users)
    .leftJoin(userAvatars, eq(userAvatars.userId, users.id))
    .where(eq(users.username, username.toLowerCase()))
    .get();
  if (!user || user.status !== "active") return null;

  const totals = db.get<{ followers: number; following: number; thinkles: number; essays: number; replies: number }>(sql`
    SELECT
      (SELECT count(*) FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.followee_id = ${user.id} AND u.status = 'active') AS followers,
      (SELECT count(*) FROM follows f JOIN users u ON u.id = f.followee_id WHERE f.follower_id = ${user.id} AND u.status = 'active') AS following,
      (SELECT count(*) FROM posts WHERE author_id = ${user.id} AND status = 'published' AND kind <> 'essay' AND is_reply = 0) AS thinkles,
      (SELECT count(*) FROM posts WHERE author_id = ${user.id} AND status = 'published' AND kind = 'essay') AS essays,
      (SELECT count(*) FROM posts WHERE author_id = ${user.id} AND status = 'published' AND kind <> 'essay' AND is_reply = 1) AS replies
  `);

  const topicRows = db.all<TopicRef & { postCount: number }>(sql`
    SELECT t.id, t.slug, t.name, t.hue, count(*) AS postCount
      FROM post_topics pt
      JOIN posts p ON p.id = pt.post_id
      JOIN topics t ON t.id = pt.topic_id
     WHERE p.author_id = ${user.id} AND p.status = 'published' AND p.is_reply = 0
     GROUP BY t.id
     ORDER BY postCount DESC, t.position ASC
     LIMIT 8
  `);

  const isSelf = viewerId === user.id;
  const followsRow = viewerId && !isSelf ? isFollowing(viewerId, user.id) : false;
  const followedBy = viewerId && !isSelf ? isFollowing(user.id, viewerId) : false;

  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    tagline: user.tagline,
    bio: user.bio,
    website: user.website,
    avatarVersion: user.avatarVersion ?? null,
    isDemo: user.isDemo,
    createdAt: user.createdAt,
    followerCount: totals?.followers ?? 0,
    followingCount: totals?.following ?? 0,
    thinkleCount: totals?.thinkles ?? 0,
    essayCount: totals?.essays ?? 0,
    replyCount: totals?.replies ?? 0,
    viewer: { isSelf, follows: followsRow, followedBy },
    topics: topicRows,
  };
}

export function isFollowing(followerId: string, followeeId: string): boolean {
  return Boolean(
    db
      .select({ followerId: follows.followerId })
      .from(follows)
      .where(and(eq(follows.followerId, followerId), eq(follows.followeeId, followeeId)))
      .get(),
  );
}

/* ─────────────────────────────── Köpfe: Listen und Vorschläge ─────────────────────────────── */

export type PersonView = {
  id: string;
  username: string;
  displayName: string;
  tagline: string;
  avatarVersion: number | null;
  isDemo: boolean;
  followerCount: number;
  postCount: number;
  viewerFollows: boolean;
  isSelf: boolean;
};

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

function toPerson(row: PersonRow, viewerId: string | null): PersonView {
  return {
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
  };
}

/**
 * Die gemeinsamen Spalten jeder Personenliste. `viewer` darf null sein. Gezählt werden nur
 * Folgende mit aktivem Konto – dieselben, die die Liste „Folgende“ zeigt.
 */
function personColumns(viewerId: string | null) {
  return sql`
    u.id, u.username, u.display_name AS displayName, u.tagline, a.updated_at AS avatarVersion, u.is_demo AS isDemo,
    (SELECT count(*) FROM follows f JOIN users fu ON fu.id = f.follower_id WHERE f.followee_id = u.id AND fu.status = 'active') AS followerCount,
    (SELECT count(*) FROM posts p WHERE p.author_id = u.id AND p.status = 'published' AND p.is_reply = 0) AS postCount,
    EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewerId} AND f.followee_id = u.id) AS viewerFollows
  `;
}

export type PeopleSort = "aktiv" | "folgende" | "neu";

export function listPeople(options: { viewerId: string | null; sort?: PeopleSort; limit?: number; offset?: number }): PersonView[] {
  const limit = Math.min(Math.max(1, options.limit ?? 30), 60);
  const offset = Math.max(0, options.offset ?? 0);
  const order =
    options.sort === "neu"
      ? sql`u.created_at DESC`
      : options.sort === "folgende"
        ? sql`followerCount DESC, postCount DESC, u.display_name ASC`
        : sql`(SELECT max(p.published_at) FROM posts p WHERE p.author_id = u.id AND p.status = 'published') DESC NULLS LAST, followerCount DESC`;
  const rows = db.all<PersonRow>(sql`
    SELECT ${personColumns(options.viewerId)}
      FROM users u
      LEFT JOIN user_avatars a ON a.user_id = u.id
     WHERE u.status = 'active'
     ORDER BY ${order}
     LIMIT ${limit} OFFSET ${offset}
  `);
  return rows.map((row) => toPerson(row, options.viewerId));
}

export function listFollowers(userId: string, viewerId: string | null, limit = 100): PersonView[] {
  const rows = db.all<PersonRow>(sql`
    SELECT ${personColumns(viewerId)}
      FROM follows rel
      JOIN users u ON u.id = rel.follower_id
      LEFT JOIN user_avatars a ON a.user_id = u.id
     WHERE rel.followee_id = ${userId} AND u.status = 'active'
     ORDER BY rel.created_at DESC
     LIMIT ${limit}
  `);
  return rows.map((row) => toPerson(row, viewerId));
}

export function listFollowing(userId: string, viewerId: string | null, limit = 100): PersonView[] {
  const rows = db.all<PersonRow>(sql`
    SELECT ${personColumns(viewerId)}
      FROM follows rel
      JOIN users u ON u.id = rel.followee_id
      LEFT JOIN user_avatars a ON a.user_id = u.id
     WHERE rel.follower_id = ${userId} AND u.status = 'active'
     ORDER BY rel.created_at DESC
     LIMIT ${limit}
  `);
  return rows.map((row) => toPerson(row, viewerId));
}

/**
 * „Köpfe mit ähnlichen Themen“: Menschen, denen man noch nicht folgt, geordnet nach der Zahl der
 * gemeinsamen Themen (eigene gefolgte und verwendete Themen gegen die Themen ihrer Beiträge).
 * Für Gäste und wenn es zu wenige Treffer gibt: die Köpfe mit den meisten Folgenden.
 */
export function suggestPeople(viewerId: string | null, limit = 3): PersonView[] {
  const picked: PersonRow[] = [];
  if (viewerId) {
    picked.push(
      ...db.all<PersonRow>(sql`
        WITH mine AS (
          SELECT topic_id FROM topic_follows WHERE user_id = ${viewerId}
          UNION
          SELECT pt.topic_id FROM post_topics pt JOIN posts p ON p.id = pt.post_id WHERE p.author_id = ${viewerId}
        )
        SELECT ${personColumns(viewerId)}, count(DISTINCT pt.topic_id) AS shared
          FROM users u
          LEFT JOIN user_avatars a ON a.user_id = u.id
          JOIN posts p ON p.author_id = u.id AND p.status = 'published'
          JOIN post_topics pt ON pt.post_id = p.id
         WHERE u.status = 'active'
           AND u.id <> ${viewerId}
           AND pt.topic_id IN (SELECT topic_id FROM mine)
           AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewerId} AND f.followee_id = u.id)
         GROUP BY u.id
         ORDER BY shared DESC, followerCount DESC, u.display_name ASC
         LIMIT ${limit}
      `),
    );
  }
  if (picked.length < limit) {
    const have = new Set(picked.map((row) => row.id));
    const filler = db.all<PersonRow>(sql`
      SELECT ${personColumns(viewerId)}
        FROM users u
        LEFT JOIN user_avatars a ON a.user_id = u.id
       WHERE u.status = 'active'
         AND u.id IS NOT ${viewerId}
         AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewerId} AND f.followee_id = u.id)
         AND EXISTS (SELECT 1 FROM posts p WHERE p.author_id = u.id AND p.status = 'published')
       ORDER BY followerCount DESC, postCount DESC, u.display_name ASC
       LIMIT ${limit + picked.length}
    `);
    for (const row of filler) {
      if (picked.length >= limit) break;
      if (!have.has(row.id)) picked.push(row);
    }
  }
  return picked.map((row) => toPerson(row, viewerId));
}

/* ─────────────────────────────── Folgen ─────────────────────────────── */

export function setFollow(followerId: string, followeeId: string, on?: boolean): Result<{ following: boolean; followerCount: number }> {
  if (followerId === followeeId) return { ok: false, error: "Dir selbst kannst du nicht folgen." };
  const target = db.select({ id: users.id, status: users.status }).from(users).where(eq(users.id, followeeId)).get();
  if (!target || target.status !== "active") return { ok: false, error: "Dieses Profil gibt es nicht mehr." };

  const key = and(eq(follows.followerId, followerId), eq(follows.followeeId, followeeId));
  const result = db.transaction((tx) => {
    const exists = Boolean(tx.select({ followerId: follows.followerId }).from(follows).where(key).get());
    const next = on ?? !exists;
    if (next && !exists) {
      tx.insert(follows).values({ followerId, followeeId, createdAt: Date.now() }).run();
      notify({ userId: followeeId, type: "follow", actorId: followerId }, tx);
    } else if (!next && exists) {
      tx.delete(follows).where(key).run();
    }
    // Dieselbe Zahl wie im Profil: nur Folgende mit aktivem Konto.
    const total = tx
      .select({ total: count() })
      .from(follows)
      .innerJoin(users, eq(users.id, follows.followerId))
      .where(and(eq(follows.followeeId, followeeId), eq(users.status, "active")))
      .get();
    return { following: next, followerCount: total?.total ?? 0 };
  });
  return { ok: true, ...result };
}

/* ─────────────────────────────── Profil bearbeiten ─────────────────────────────── */

export type ProfileInput = { displayName: string; tagline: string; bio: string; website: string };

export function updateProfile(userId: string, input: ProfileInput): void {
  db.update(users)
    .set({ displayName: input.displayName, tagline: input.tagline, bio: input.bio, website: input.website, updatedAt: Date.now() })
    .where(eq(users.id, userId))
    .run();
  // Der Name steht im Suchindex bei jedem Beitrag.
  reindexPostsOfAuthor(userId);
}

export function getOwnProfile(userId: string) {
  return db
    .select({
      email: users.email,
      emailVerifiedAt: users.emailVerifiedAt,
      username: users.username,
      displayName: users.displayName,
      tagline: users.tagline,
      bio: users.bio,
      website: users.website,
      createdAt: users.createdAt,
      avatarVersion: userAvatars.updatedAt,
    })
    .from(users)
    .leftJoin(userAvatars, eq(userAvatars.userId, users.id))
    .where(eq(users.id, userId))
    .get();
}

/* ─────────────────────────────── Profilbild ─────────────────────────────── */

const AVATAR_TYPES = new Map<string, (bytes: Buffer) => boolean>([
  ["image/jpeg", (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff],
  ["image/png", (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ["image/webp", (bytes) => bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP"],
]);

/** Erkennt den Bildtyp am Dateianfang – der vom Browser gemeldete Typ wird nicht geglaubt. */
export function sniffAvatarType(bytes: Buffer): string | null {
  for (const [mime, matches] of AVATAR_TYPES) if (matches(bytes)) return mime;
  return null;
}

export function setAvatar(userId: string, bytes: Buffer, mime: string): void {
  const now = Date.now();
  db.insert(userAvatars)
    .values({ userId, mime, bytes, updatedAt: now })
    .onConflictDoUpdate({ target: userAvatars.userId, set: { mime, bytes, updatedAt: now } })
    .run();
}

export function removeAvatar(userId: string): void {
  db.delete(userAvatars).where(eq(userAvatars.userId, userId)).run();
}

/**
 * Das Profilbild samt der Angabe, ob das Konto aktiv ist. Öffentlich ausgeliefert wird nur das
 * Bild eines aktiven Kontos: Mit einem gesperrten Profil verschwindet auch sein Bild.
 */
export function getAvatar(userId: string): { mime: string; bytes: Buffer; updatedAt: number; active: boolean } | undefined {
  const row = db
    .select({ mime: userAvatars.mime, bytes: userAvatars.bytes, updatedAt: userAvatars.updatedAt, status: users.status })
    .from(userAvatars)
    .innerJoin(users, eq(users.id, userAvatars.userId))
    .where(eq(userAvatars.userId, userId))
    .get();
  return row ? { mime: row.mime, bytes: row.bytes, updatedAt: row.updatedAt, active: row.status === "active" } : undefined;
}

/** Gibt es gerade Beispielinhalte – also erfundene Profile, die öffentlich zu sehen sind? */
export function hasDemoProfiles(): boolean {
  return Boolean(
    db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.isDemo, true), eq(users.status, "active")))
      .limit(1)
      .get(),
  );
}

/** Für Listen von Beiträgen eines Kopfes: gibt es das Konto und ist es aktiv? */
export function findActiveUserId(username: string): string | null {
  const row = db
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(eq(users.username, username.toLowerCase()))
    .get();
  return row && row.status === "active" ? row.id : null;
}

/** Zahl der veröffentlichten Beiträge – z. B. für die Begrüßung neuer Mitglieder. */
export function publishedPostCount(userId: string): number {
  const row = db
    .select({ total: count() })
    .from(posts)
    .where(and(eq(posts.authorId, userId), eq(posts.status, "published")))
    .get();
  return row?.total ?? 0;
}
