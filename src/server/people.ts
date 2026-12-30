import "server-only";

import { and, count, eq, sql } from "drizzle-orm";

import { PEOPLE_MAX_PAGE, PEOPLE_PAGE_SIZE } from "@/components/profile/logic";
import { db, schema } from "@/db";
import { notify } from "@/server/notifications";
import { reindexPostsOfAuthor } from "@/server/search/indexer";
import { remember } from "@/server/shared-memory";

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

/** Folgende mit aktivem Konto – dieselben, die die Liste „Folgende“ zeigt. Erwartet `users u`. */
const followerCountOf = sql`(SELECT count(*) FROM follows f JOIN users fu ON fu.id = f.follower_id WHERE f.followee_id = u.id AND fu.status = 'active')`;
/** Veröffentlichte Beiträge, die ein Gespräch eröffnen (zählt allein aus dem Index `posts_author_top_idx`). Erwartet `users u`. */
const postCountOf = sql`(SELECT count(*) FROM posts p WHERE p.author_id = u.id AND p.status = 'published' AND p.is_reply = 0)`;

/** Die gemeinsamen Spalten jeder Personenliste. `viewer` darf null sein. */
function personColumns(viewerId: string | null) {
  return sql`
    u.id, u.username, u.display_name AS displayName, u.tagline, a.updated_at AS avatarVersion, u.is_demo AS isDemo,
    ${followerCountOf} AS followerCount,
    ${postCountOf} AS postCount,
    EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewerId} AND f.followee_id = u.id) AS viewerFollows
  `;
}

/** Die Zeilen zu diesen Konten, in dieser Reihenfolge. Was nicht (mehr) aktiv ist, fehlt. */
function loadPeople(ids: string[], viewerId: string | null): PersonRow[] {
  if (ids.length === 0) return [];
  const rows = db.all<PersonRow>(sql`
    SELECT ${personColumns(viewerId)}
      FROM users u
      LEFT JOIN user_avatars a ON a.user_id = u.id
     WHERE u.status = 'active' AND u.id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
  `);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export type PeopleSort = "aktiv" | "folgende" | "neu";

/** So viele Köpfe liefert eine Liste höchstens auf einmal: alle Seiten der Übersicht und einer mehr („gibt es weitere?“). */
const PEOPLE_LIST_MAX = PEOPLE_MAX_PAGE * PEOPLE_PAGE_SIZE + 1;

/**
 * Die Köpfe in einer der drei Reihenfolgen. Zwei Schritte: zuerst nur die Kennungen der Seite in
 * der richtigen Reihenfolge, dann die Zeilen dazu. So rechnet die Datenbank für alle Konten nur,
 * was die Reihenfolge braucht – und die Zahlen der Zeile nur für die, die gezeigt werden.
 */
export function listPeople(options: { viewerId: string | null; sort?: PeopleSort; limit?: number; offset?: number }): PersonView[] {
  const limit = Math.min(Math.max(1, options.limit ?? 30), PEOPLE_LIST_MAX);
  const offset = Math.max(0, options.offset ?? 0);
  const order =
    options.sort === "neu"
      ? sql`u.created_at DESC`
      : options.sort === "folgende"
        ? sql`${followerCountOf} DESC, ${postCountOf} DESC, u.display_name ASC`
        : sql`(SELECT max(p.published_at) FROM posts p WHERE p.author_id = u.id AND p.status = 'published') DESC NULLS LAST, ${followerCountOf} DESC`;
  const ids = db.all<{ id: string }>(sql`
    SELECT u.id
      FROM users u
     WHERE u.status = 'active'
     ORDER BY ${order}
     LIMIT ${limit} OFFSET ${offset}
  `);
  return loadPeople(ids.map((row) => row.id), options.viewerId).map((row) => toPerson(row, options.viewerId));
}

/** So viele Köpfe zeigen „Folgende“ und „Folgt“ je Seite. */
export const FOLLOW_PAGE_SIZE = 50;
const FOLLOW_PAGE_MAX = 100;

/** Eine Seite einer Personenliste; mit `nextCursor` geht es weiter, `null` heißt: das war alles. */
export type PeoplePage = { people: PersonView[]; nextCursor: string | null };

/**
 * Eine Seite von „Folgende“ / „Folgt“. `continued`: Die Seite beginnt nicht am Anfang der Liste – vor
 * dem Cursor steht jemand. Ein Cursor vor dem Anfang zeigt die erste Seite und ist nicht „weiter hinten“.
 */
export type FollowPage = PeoplePage & { continued: boolean };

type FollowPageOptions = { limit?: number; cursor?: string | null };

/**
 * Eine Seite von „Folgende“ (`followers`) oder „Folgt“ (`following`): wer zuletzt dazukam, zuerst.
 * Der Cursor ist „<Zeitpunkt des Folgens>_<Kennung des Kontos>“ der letzten gezeigten Zeile; die
 * Kennung entscheidet, wenn mehrere im selben Augenblick dazukamen. Ein Cursor in anderer Form
 * zählt als „von vorn“. Gesperrte Konten fehlen – wie in der Zahl, die das Profil nennt.
 */
function followPage(side: "followers" | "following", userId: string, viewerId: string | null, options: FollowPageOptions): FollowPage {
  const size = Math.min(Math.max(1, Math.floor(options.limit ?? FOLLOW_PAGE_SIZE)), FOLLOW_PAGE_MAX);
  // Die Seite der Beziehung, deren Liste es ist, und die andere, die gezeigt wird.
  const own = side === "followers" ? sql`rel.followee_id` : sql`rel.follower_id`;
  const other = side === "followers" ? sql`rel.follower_id` : sql`rel.followee_id`;
  const match = options.cursor?.match(/^(\d{1,16})_([a-z0-9]{6,40})$/);
  const after = match ? sql`AND (rel.created_at < ${Number(match[1])} OR (rel.created_at = ${Number(match[1])} AND ${other} < ${match[2]}))` : sql``;
  // Zwei Schritte wie in `listPeople`: zuerst nur die Kennungen der Seite, dann die Zeilen dazu – die
  // Zahlen einer Zeile rechnet die Datenbank so nur für die Köpfe, die gezeigt werden.
  const refs = db.all<{ id: string; followedAt: number }>(sql`
    SELECT ${other} AS id, rel.created_at AS followedAt
      FROM follows rel
      JOIN users u ON u.id = ${other}
     WHERE ${own} = ${userId} AND u.status = 'active' ${after}
     ORDER BY rel.created_at DESC, ${other} DESC
     LIMIT ${size + 1}
  `);
  const page = refs.slice(0, size);
  const last = page[page.length - 1];
  // Steht vor dem Cursor (seine Stelle eingeschlossen) jemand? Dieselben Zeilen, derselbe Index, eine genügt.
  const continued =
    match !== null && match !== undefined
      ? db.get<{ id: string }>(sql`
          SELECT ${other} AS id
            FROM follows rel
            JOIN users u ON u.id = ${other}
           WHERE ${own} = ${userId} AND u.status = 'active'
             AND (rel.created_at > ${Number(match[1])} OR (rel.created_at = ${Number(match[1])} AND ${other} >= ${match[2]}))
           LIMIT 1
        `) !== undefined
      : false;
  return {
    people: loadPeople(page.map((ref) => ref.id), viewerId).map((row) => toPerson(row, viewerId)),
    nextCursor: refs.length > size && last ? `${last.followedAt}_${last.id}` : null,
    continued,
  };
}

/** Wer diesem Konto folgt – seitenweise, die Neuesten zuerst. */
export function listFollowers(userId: string, viewerId: string | null, options: FollowPageOptions = {}): FollowPage {
  return followPage("followers", userId, viewerId, options);
}

/** Wem dieses Konto folgt – seitenweise, die Neuesten zuerst. */
export function listFollowing(userId: string, viewerId: string | null, options: FollowPageOptions = {}): FollowPage {
  return followPage("following", userId, viewerId, options);
}

const DAY = 24 * 60 * 60 * 1000;
/** Die Themen eines Kopfes sind die seiner Gesprächsanfänge aus diesem Zeitraum. */
const SUGGEST_WINDOW_DAYS = 30;

/**
 * Alle aktiven Köpfe mit mindestens einem veröffentlichten Beitrag – die mit den meisten Folgenden
 * zuerst, dann nach Beiträgen, dann nach Namen. Nur Kennungen: Die Reihenfolge gilt für alle und
 * wird kurz gemerkt (`remember`); sie zu rechnen heißt, die Folgenden jedes Kontos zu zählen.
 */
function rankedHeads(): string[] {
  return remember("people:ranked", () =>
    db
      .all<{ id: string }>(sql`
        SELECT u.id
          FROM users u
         WHERE u.status = 'active'
           AND EXISTS (SELECT 1 FROM posts p WHERE p.author_id = u.id AND p.status = 'published')
         ORDER BY ${followerCountOf} DESC, ${postCountOf} DESC, u.display_name ASC
      `)
      .map((row) => row.id),
  );
}

/**
 * Worüber jeder Kopf zuletzt Gespräche eröffnet hat: Konto → Themen seiner Gesprächsanfänge der
 * letzten 30 Tage. Für alle gleich, kurz gemerkt. Das Zeitfenster hält die Abfrage bei dem, was
 * gerade geschieht – ohne es ginge sie über jeden Beitrag, der je geschrieben wurde.
 */
function recentTopicsByHead(): Map<string, Set<string>> {
  return remember("people:topics", () => {
    const rows = db.all<{ id: string; topicId: string }>(sql`
      SELECT DISTINCT p.author_id AS id, pt.topic_id AS topicId
        FROM posts p
        CROSS JOIN post_topics pt ON pt.post_id = p.id
       WHERE p.status = 'published' AND p.is_reply = 0 AND p.published_at > ${Date.now() - SUGGEST_WINDOW_DAYS * DAY}
    `);
    const byHead = new Map<string, Set<string>>();
    for (const row of rows) {
      const topics = byHead.get(row.id);
      if (topics) topics.add(row.topicId);
      else byHead.set(row.id, new Set([row.topicId]));
    }
    return byHead;
  });
}

/**
 * „Köpfe mit ähnlichen Themen“: Menschen, denen man noch nicht folgt, geordnet nach der Zahl der
 * gemeinsamen Themen (eigene gefolgte und verwendete Themen gegen die Themen ihrer Gesprächsanfänge
 * der letzten 30 Tage); bei gleich vielen zuerst, wer mehr Folgende hat. Für Gäste und wenn es zu
 * wenige Treffer gibt: die Köpfe mit den meisten Folgenden.
 *
 * Was für alle gleich ist (die Rangfolge der Köpfe, ihre Themen), kommt aus dem kurzen Gedächtnis
 * des Servers. Was von der schauenden Person abhängt – eigene Themen, wem sie schon folgt –, liest
 * jede Anfrage selbst, ebenso die Zeilen der zwei, drei Köpfe, die am Ende gezeigt werden.
 */
export function suggestPeople(viewerId: string | null, limit = 3): PersonView[] {
  const heads = rankedHeads();
  const picked: string[] = [];
  const skip = new Set<string>();

  if (viewerId) {
    skip.add(viewerId);
    for (const row of db.select({ id: follows.followeeId }).from(follows).where(eq(follows.followerId, viewerId)).all()) skip.add(row.id);
    const mine = new Set(
      db
        .all<{ topicId: string }>(sql`
          SELECT topic_id AS topicId FROM topic_follows WHERE user_id = ${viewerId}
          UNION
          SELECT pt.topic_id FROM post_topics pt JOIN posts p ON p.id = pt.post_id WHERE p.author_id = ${viewerId}
        `)
        .map((row) => row.topicId),
    );
    if (mine.size > 0) {
      const topicsOf = recentTopicsByHead();
      const shared = (id: string) => {
        let total = 0;
        for (const topic of topicsOf.get(id) ?? []) if (mine.has(topic)) total++;
        return total;
      };
      // `heads` steht schon in der Reihenfolge, die bei gleich vielen gemeinsamen Themen entscheidet;
      // `sort` ist stabil und behält sie.
      const similar = heads
        .filter((id) => !skip.has(id))
        .map((id) => ({ id, shared: shared(id) }))
        .filter((entry) => entry.shared > 0)
        .sort((a, b) => b.shared - a.shared);
      for (const entry of similar.slice(0, limit)) picked.push(entry.id);
    }
  }
  if (picked.length < limit) {
    const have = new Set(picked);
    for (const id of heads) {
      if (picked.length >= limit) break;
      if (!skip.has(id) && !have.has(id)) picked.push(id);
    }
  }
  return loadPeople(picked, viewerId).map((row) => toPerson(row, viewerId));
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
  const before = db.select({ displayName: users.displayName }).from(users).where(eq(users.id, userId)).get();
  db.update(users)
    .set({ displayName: input.displayName, tagline: input.tagline, bio: input.bio, website: input.website, updatedAt: Date.now() })
    .where(eq(users.id, userId))
    .run();
  // Der Name steht im Suchindex bei jedem Beitrag – und nur er: Ändert sich etwas anderes
  // (Kurzbeschreibung, Biografie, Website), bleibt der Index unberührt.
  if (before && before.displayName !== input.displayName) reindexPostsOfAuthor(userId);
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
