import "server-only";

import { and, asc, count, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";

import { topicSeeds } from "@/config/topics";
import { db, schema } from "@/db";
import { newId } from "@/lib/ids";
import { forgetShared, remember } from "@/server/shared-memory";

import { isPublic } from "./posts/queries";
import type { Result } from "./posts/mutations";
import type { TopicRef } from "./posts/types";

const { topics, topicFollows, postTopics, posts, users, userAvatars } = schema;

/* ─────────────────────────────── Grundbestand ─────────────────────────────── */

type Store = { seeded?: boolean };
const globalStore = globalThis as typeof globalThis & { __thinkleTopics?: Store };
const store = (globalStore.__thinkleTopics ??= {});

/**
 * Legt die kuratierten Themen an, die es noch nicht gibt, und hält Reihenfolge und Farbton
 * aktuell. Name und Beschreibung bestehender Themen bleiben unangetastet, damit Änderungen der
 * Moderation nicht überschrieben werden. Läuft einmal pro Serverprozess.
 */
export function ensureTopics(): void {
  if (store.seeded) return;
  db.transaction((tx) => {
    const existing = new Map(tx.select({ slug: topics.slug, id: topics.id }).from(topics).all().map((row) => [row.slug, row.id]));
    topicSeeds.forEach((seed, position) => {
      if (existing.has(seed.slug)) return;
      tx.insert(topics)
        .values({ id: newId(10), slug: seed.slug, name: seed.name, description: seed.description, hue: seed.hue, position, createdAt: Date.now() })
        .run();
    });
  });
  store.seeded = true;
}

/* ─────────────────────────────── Lesen ─────────────────────────────── */

export type TopicView = TopicRef & {
  description: string;
  postCount: number;
  followerCount: number;
  /** Zahl der Beiträge der letzten 14 Tage – bestimmt die Größe der Themen-Blase */
  recentCount: number;
  viewerFollows: boolean;
};

const DAY = 24 * 60 * 60 * 1000;

/** Was die Liste eines Themas zeigt: öffentlich sichtbare Beiträge, die ein Gespräch eröffnen (braucht `users`). */
function publishedTopLevel() {
  return and(isPublic, eq(posts.isReply, false));
}

export function listTopicRefs(): TopicRef[] {
  ensureTopics();
  return db
    .select({ id: topics.id, slug: topics.slug, name: topics.name, hue: topics.hue })
    .from(topics)
    .orderBy(asc(topics.position), asc(topics.name))
    .all();
}

const TOPIC_POST_COUNTS = "topics:posts";
const TOPIC_FOLLOWER_COUNTS = "topics:followers";

/**
 * Wie viele Beiträge jedes Thema hat (insgesamt und in den letzten 14 Tagen). Für alle gleich und
 * über den ganzen Bestand gezählt – deshalb kurz gemerkt (`remember`), statt bei jeder Seite neu.
 */
export function topicPostCounts(): { total: Map<string, number>; recent: Map<string, number> } {
  return remember(TOPIC_POST_COUNTS, () => {
    const counted = (recentOnly: boolean) =>
      new Map(
        db
          .select({ topicId: postTopics.topicId, total: count() })
          .from(postTopics)
          .innerJoin(posts, eq(posts.id, postTopics.postId))
          .innerJoin(users, eq(users.id, posts.authorId))
          .where(recentOnly ? and(publishedTopLevel(), gt(posts.publishedAt, Date.now() - 14 * DAY)) : publishedTopLevel())
          .groupBy(postTopics.topicId)
          .all()
          .map((row) => [row.topicId, row.total]),
      );
    return { total: counted(false), recent: counted(true) };
  });
}

/** Wie viele Mitglieder jedem Thema folgen – ebenfalls für alle gleich; `setTopicFollow` leert genau das. */
function topicFollowerCounts(): Map<string, number> {
  return remember(
    TOPIC_FOLLOWER_COUNTS,
    () =>
      new Map(
        db
          .select({ topicId: topicFollows.topicId, total: count() })
          .from(topicFollows)
          .innerJoin(users, eq(users.id, topicFollows.userId))
          .where(eq(users.status, "active"))
          .groupBy(topicFollows.topicId)
          .all()
          .map((row) => [row.topicId, row.total]),
      ),
  );
}

export function listTopics(viewerId: string | null): TopicView[] {
  ensureTopics();
  const rows = db.select().from(topics).orderBy(asc(topics.position), asc(topics.name)).all();
  const postCounts = topicPostCounts();
  const followerCounts = topicFollowerCounts();
  // Wem die schauende Person folgt, liest jede Anfrage selbst.
  const followed = new Set(viewerId ? followedTopicIds(viewerId) : []);

  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    hue: row.hue,
    description: row.description,
    postCount: postCounts.total.get(row.id) ?? 0,
    recentCount: postCounts.recent.get(row.id) ?? 0,
    followerCount: followerCounts.get(row.id) ?? 0,
    viewerFollows: followed.has(row.id),
  }));
}

export function getTopicBySlug(slug: string, viewerId: string | null): TopicView | null {
  return listTopics(viewerId).find((topic) => topic.slug === slug) ?? null;
}

export function followedTopicIds(userId: string): string[] {
  return db
    .select({ topicId: topicFollows.topicId })
    .from(topicFollows)
    .where(eq(topicFollows.userId, userId))
    .orderBy(asc(topicFollows.createdAt))
    .all()
    .map((row) => row.topicId);
}

/** Themen, die oft zusammen mit diesem Thema gewählt werden. */
export function relatedTopics(topicId: string, limit = 6): TopicRef[] {
  const rows = db.all<TopicRef>(sql`
    SELECT t.id, t.slug, t.name, t.hue
      FROM post_topics mine
      JOIN post_topics other ON other.post_id = mine.post_id AND other.topic_id <> mine.topic_id
      JOIN topics t ON t.id = other.topic_id
     WHERE mine.topic_id = ${topicId}
     GROUP BY t.id
     ORDER BY count(*) DESC, t.position ASC
     LIMIT ${limit}
  `);
  if (rows.length >= Math.min(3, limit)) return rows;
  // Für junge Themen ohne gemeinsame Beiträge: die Nachbarn in der kuratierten Reihenfolge.
  const have = new Set([topicId, ...rows.map((row) => row.id)]);
  const filler = listTopicRefs().filter((topic) => !have.has(topic.id)).slice(0, limit - rows.length);
  return [...rows, ...filler];
}

export type ActivePerson = { id: string; username: string; displayName: string; tagline: string; avatarVersion: number | null; isDemo: boolean; postCount: number };

/**
 * Wer zu einem Thema am meisten beiträgt. Die Rangfolge (Kennungen und Zahlen) gilt für alle und
 * wird kurz gemerkt; Name, Bild und ob das Konto noch aktiv ist, liest jede Anfrage frisch.
 *
 * Die Abfrage beginnt bei den Zeilen des Themas (`CROSS JOIN` hält die Reihenfolge fest): Sie
 * kostet, was das Thema groß ist. Ohne das ging SQLite über alle veröffentlichten Beiträge.
 */
export function mostActiveInTopic(topicId: string, limit = 5): ActivePerson[] {
  const ranking = remember(`topics:active:${topicId}:${limit}`, () =>
    db.all<{ id: string; postCount: number }>(sql`
      SELECT ${posts.authorId} AS id, count(*) AS postCount
        FROM ${postTopics}
        CROSS JOIN ${posts} ON ${posts.id} = ${postTopics.postId}
        CROSS JOIN ${users} ON ${users.id} = ${posts.authorId}
       WHERE ${and(eq(postTopics.topicId, topicId), eq(posts.status, "published"), eq(users.status, "active"))}
       GROUP BY ${posts.authorId}
       ORDER BY postCount DESC, ${users.displayName} ASC
       LIMIT ${limit}
    `),
  );
  if (ranking.length === 0) return [];
  const people = new Map(
    db
      .select({ id: users.id, username: users.username, displayName: users.displayName, tagline: users.tagline, avatarVersion: userAvatars.updatedAt, isDemo: users.isDemo })
      .from(users)
      .leftJoin(userAvatars, eq(userAvatars.userId, users.id))
      .where(and(inArray(users.id, ranking.map((entry) => entry.id)), eq(users.status, "active")))
      .all()
      .map((row) => [row.id, row]),
  );
  return ranking.flatMap((entry) => {
    const person = people.get(entry.id);
    return person ? [{ ...person, avatarVersion: person.avatarVersion ?? null, postCount: entry.postCount }] : [];
  });
}

/* ─────────────────────────────── Vorschläge beim Erstellen ─────────────────────────────── */

/**
 * Wörter, an denen ein Thema im Text erkannt wird: klein geschrieben, als Wortanfang gemeint.
 * Ein Leerzeichen am Ende bedeutet „genau dieses Wort“.
 */
const TOPIC_HINTS: Record<string, string[]> = {
  zukunft: ["zukunft", "zukünft", "prognose", "utopie", "fortschritt", "jahrhundert", "generation"],
  menschheit: ["menschheit", "gattung", "zivilisation", "spezies", "anthropo"],
  "technik-ki": ["ki ", "künstliche intelligenz", "maschine", "algorithm", "technik", "technolog", "sprachmodell", "roboter", "software", "digital", "computer"],
  politik: ["politik", "politisch", "demokrat", "regierung", "wahl ", "wahlen ", "partei", "staat", "parlament"],
  wissenschaft: ["wissenschaft", "forschung", "studie", "experiment", "theorie", "hypothese", "physik", "biologie", "empirisch"],
  ethik: ["ethik", "ethisch", "moral", "pflicht", "tugend", "verantwortung", "dilemma", "gewissen "],
  gesellschaft: ["gesellschaft", "sozial", "zusammenleben", "arbeit", "ungleichheit", "gemeinschaft", "milieu"],
  gerechtigkeit: ["gerecht", "fairness", "fair ", "verteilung", "gleichheit", "privileg"],
  bewusstsein: ["bewusstsein", "geist ", "gehirn", "erleben", "qualia", "wahrnehmung"],
  "existenz-sinn": ["sinn", "existenz", "absurd", "dasein", "wozu "],
  freiheit: ["freiheit", "frei ", "freier wille", "freien willen", "willensfreiheit", "autonomie", "selbstbestimm", "zwang"],
  erkenntnis: ["erkenntnis", "wissen ", "irrtum", "zweifel", "evidenz", "urteil", "gewissheit", "begründ"],
  lebenskunst: ["lebenskunst", "gewohnheit", "muße", "gelassen", "glück", "freundschaft", "alltag", "zögern"],
  "natur-klima": ["klima", "natur ", "umwelt", "erde ", "ökolog", "nachhaltig", "ressource", "artensterben"],
  "medien-oeffentlichkeit": ["medien", "öffentlichkeit", "aufmerksamkeit", "plattform", "journalis", "debatte", "like ", "likes ", "netzwerk"],
  metaphysik: ["metaphysik", "wirklichkeit", "ursache", "kausal", "identität", "ontolog"],
  ideengeschichte: ["kant ", "kants ", "platon", "aristoteles", "hegel", "nietzsche", "arendt", "sokrates", "descartes", "aufklärung", "antike", "ideengeschichte"],
  aesthetik: ["ästhet", "schönheit", "schön", "kunst ", "geschmack", "erhaben", "musik", "literatur"],
  wahrheit: ["wahrheit", "wahr ", "lüge", "tatsache", "täuschung", "fakten", "wahrhaftig"],
  sprache: ["sprache", "wort ", "wörter", "worte ", "bedeutung", "begriff", "übersetz", "grammatik", "satz "],
  zeit: ["zeit", "dauer", "geduld", "beschleunig", "langsam", "augenblick", "warten "],
  logik: ["logik", "logisch", "argument", "paradox", "beweis", "widerspruch", "prämisse"],
  religion: ["religion", "religiös", "gott ", "gottes ", "gebet", "heilig", "säkular", "kirche", "spirituell"],
  "tod-endlichkeit": ["tod ", "todes ", "sterb", "endlich", "unsterblich", "trauer", "abschied", "vergänglich"],
};

/**
 * Themen, die beim Erstellen vorausgewählt bzw. vorgeschlagen werden: zuerst die, die zum Text
 * passen, dann die zuletzt selbst verwendeten, dann die gefolgten. Liefert Kennungen in dieser
 * Reihenfolge, ohne Doppelte.
 */
export function suggestTopicIds(userId: string, text: string, limit = 6): string[] {
  const all = listTopicRefs();
  const bySlug = new Map(all.map((topic) => [topic.slug, topic.id]));
  // Satzzeichen werden zu Leerzeichen, damit jedes Wort von Leerzeichen umgeben ist.
  const haystack = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;

  const matched = Object.entries(TOPIC_HINTS)
    .map(([slug, hints]) => ({
      id: bySlug.get(slug),
      score: hints.reduce((sum, hint) => sum + (haystack.includes(` ${hint}`) ? 1 : 0), 0),
    }))
    .filter((entry): entry is { id: string; score: number } => Boolean(entry.id) && entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.id);

  const recent = db
    .select({ topicId: postTopics.topicId })
    .from(postTopics)
    .innerJoin(posts, eq(posts.id, postTopics.postId))
    .where(and(eq(posts.authorId, userId), ne(posts.status, "hidden")))
    .groupBy(postTopics.topicId)
    .orderBy(desc(sql`max(${posts.publishedAt})`))
    .limit(4)
    .all()
    .map((row) => row.topicId);

  return [...new Set([...matched, ...recent, ...followedTopicIds(userId)])].slice(0, limit);
}

/* ─────────────────────────────── Folgen ─────────────────────────────── */

export function setTopicFollow(userId: string, topicId: string, on?: boolean): Result<{ following: boolean }> {
  const topic = db.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId)).get();
  if (!topic) return { ok: false, error: "Dieses Thema gibt es nicht mehr." };
  const key = and(eq(topicFollows.userId, userId), eq(topicFollows.topicId, topicId));
  const exists = Boolean(db.select({ topicId: topicFollows.topicId }).from(topicFollows).where(key).get());
  const target = on ?? !exists;
  if (target && !exists) db.insert(topicFollows).values({ userId, topicId, createdAt: Date.now() }).onConflictDoNothing().run();
  else if (!target && exists) db.delete(topicFollows).where(key).run();
  forgetShared(TOPIC_FOLLOWER_COUNTS);
  return { ok: true, following: target };
}

/** Für das Willkommen: setzt die gefolgten Themen auf genau diese Auswahl. */
export function replaceTopicFollows(userId: string, topicIds: string[]): void {
  const wanted = [...new Set(topicIds)];
  db.transaction((tx) => {
    const known = wanted.length > 0 ? tx.select({ id: topics.id }).from(topics).where(inArray(topics.id, wanted)).all().map((row) => row.id) : [];
    tx.delete(topicFollows).where(eq(topicFollows.userId, userId)).run();
    const now = Date.now();
    known.forEach((topicId, index) => {
      tx.insert(topicFollows).values({ userId, topicId, createdAt: now + index }).run();
    });
  });
  forgetShared(TOPIC_FOLLOWER_COUNTS);
}
