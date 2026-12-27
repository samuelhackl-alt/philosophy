/**
 * Beispielinhalte einspielen und wieder entfernen.
 *
 *   npm run seed          legt die Beispielprofile mit ihren Thinkles, Gesprächen und Essays an
 *   npm run seed:remove   entfernt alles, was als Beispiel markiert ist – und nur das
 *
 * Die Inhalte stehen in scripts/seed-data/. Alle Personen sind erfunden; ihre Konten tragen
 * `isDemo`, haben kein Passwort ("!" = Anmeldung nicht möglich) und eine Adresse unter
 * beispiel.invalid. Beiträge entstehen über dieselben Funktionen wie auf der Plattform
 * (createThinkle, createEssayDraft → saveEssayDraft → publishEssay); nur die Zeitpunkte werden
 * danach auf die letzten vier Wochen verteilt.
 *
 * Mehrfach ausführbar: Was schon da ist, bleibt; es wird ergänzt, was fehlt. Wurde ein Beispieltext
 * in scripts/seed-data/ überarbeitet (eine Thinkle, eine Antwort, ein KI-Beitrag, eine Biografie),
 * zieht der nächste Lauf ihn an seiner Stelle nach – derselbe Beitrag mit seinen Antworten und seiner
 * Resonanz, nur mit dem neuen Text –, statt ihn ein zweites Mal anzulegen.
 * Echte Konten und ihre Beiträge werden nie angefasst.
 */
import path from "node:path";

import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";

import type { AgentRole } from "@/config/site";
import { db, schema } from "@/db";
import { htmlFragmentToDoc } from "@/lib/essay";
import { plural } from "@/lib/format";
import { newId } from "@/lib/ids";
import { cleanText } from "@/lib/text";
import { createEssayDraft, getEssayForEdit, publishEssay, saveEssayDraft, setEssayFeatured } from "@/server/essays";
import { removeMediaFiles } from "@/server/media/files";
import { isFollowing, setFollow } from "@/server/people";
import { createThinkle, setBookmark, setResonance } from "@/server/posts/mutations";
import { indexPost, unindexPost } from "@/server/search/indexer";
import { forgetShared } from "@/server/shared-memory";
import { followedTopicIds, listTopicRefs, setTopicFollow } from "@/server/topics";

import {
  demoDataIssues,
  demoEssays,
  demoPeople,
  type DemoMoment,
  type DemoReply,
  demoThinkles,
  flattenReplies,
  readEssayHtml,
} from "./seed-data";

const { users, posts, essays, follows, topicFollows, resonances, bookmarks, notifications, reports, media } = schema;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Domain der Beispielkonten: `.invalid` ist für Adressen reserviert, die es nie geben kann. */
export const DEMO_EMAIL_DOMAIN = "beispiel.invalid";

/** Ein Fehler, dessen Meldung für die Person am Terminal gedacht ist. */
export class SeedError extends Error {}

/* ─────────────────────────────── Zeit und feste Streuung ─────────────────────────────── */

const BERLIN_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Berlin",
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

/** Die Uhrzeit in Berlin zu einem Zeitpunkt, als wäre sie UTC – zum Rechnen mit Kalendertagen. */
function berlinWallClock(timestamp: number): number {
  const parts: Record<string, number> = {};
  for (const part of BERLIN_PARTS.formatToParts(timestamp)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return Date.UTC(parts.year ?? 1970, (parts.month ?? 1) - 1, parts.day ?? 1, parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0);
}

/** Die Uhrzeit in Berlin zu einem Zeitpunkt, in Sekunden seit Mitternacht. */
function berlinTimeOfDay(timestamp: number): number {
  return Math.floor((((berlinWallClock(timestamp) % DAY) + DAY) % DAY) / 1000);
}

/**
 * „Vor n Tagen um HH:MM Uhr“ (Berliner Zeit) als Zeitpunkt. Läge er in der Zukunft – etwa
 * „heute 21 Uhr“ am Vormittag –, gilt dieselbe Uhrzeit am Vortag.
 */
export function momentToTimestamp(now: number, moment: DemoMoment): number {
  const [hours, minutes] = moment.time.split(":").map(Number);
  const today = new Date(berlinWallClock(now));
  const wallClock = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - moment.daysAgo, hours ?? 12, minutes ?? 0);
  // Zwei Schritte, damit auch Tage mit Zeitumstellung stimmen.
  let timestamp = wallClock - (berlinWallClock(wallClock) - wallClock);
  timestamp = wallClock - (berlinWallClock(timestamp) - timestamp);
  while (timestamp > now - 5 * MINUTE) timestamp -= DAY;
  return timestamp;
}

/** Fester Streuwert aus einem Text (FNV-1a, 32 Bit): gleiche Eingabe, gleiche Zahl – bei jedem Lauf. */
export function stableHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/* ─────────────────────────────── Ergebnis ─────────────────────────────── */

type Tally = { total: number; created: number };

export type SeedSummary = {
  people: Tally;
  /** Thinkles von Menschen: Gesprächsanfänge und Antworten */
  thinkles: Tally;
  /** freigegebene KI-Beiträge */
  agentPosts: Tally;
  essays: Tally;
  /** neu angelegt in diesem Lauf */
  follows: number;
  topicFollows: number;
  resonances: number;
  bookmarks: number;
  /** Beispieltexte (Thinkles, Antworten, KI-Beiträge, Profile), die es schon gab und die auf den neuen Stand kamen */
  revised: number;
  /** Titel des Essays, der in diesem Lauf „Essay der Woche“ wurde */
  featured: string | null;
  /** Was nicht angelegt werden konnte, weil sein Bezug nicht mehr öffentlich ist */
  skipped: string[];
};

export type RemoveSummary = { people: number; thinkles: number; essays: number };

/* ─────────────────────────────── Einspielen ─────────────────────────────── */

/** Ein angelegter (oder vorgefundener) Beitrag – Grundlage für Resonanz und Bibliothek. */
type SeededPost = {
  id: string;
  /** stabiler Name für die feste Streuung, unabhängig von der zufälligen Kennung */
  key: string;
  authorId: string;
  author: string;
  topicSlugs: string[];
  publishedAt: number;
  kind: "thinkle" | "reply" | "agent" | "essay";
  resonance?: number;
  bookmarks?: number;
  created: boolean;
};

function must<T extends { ok: boolean }>(result: T, what: string): Extract<T, { ok: true }> {
  if (!result.ok) {
    const reason = "error" in result && typeof result.error === "string" ? result.error : "unbekannter Grund";
    throw new SeedError(`${what} ist fehlgeschlagen: ${reason}`);
  }
  return result as Extract<T, { ok: true }>;
}

/** Stimmt die Zeitpunkte eines neuen Beispielbeitrags aufeinander ab (angelegt = veröffentlicht). */
function alignTimestamps(postId: string, publishedAt: number): void {
  db.update(posts).set({ createdAt: publishedAt }).where(and(eq(posts.id, postId), eq(posts.isDemo, true))).run();
}

function isPublished(postId: string): boolean {
  return db.select({ status: posts.status }).from(posts).where(eq(posts.id, postId)).get()?.status === "published";
}

/**
 * Legt die Beispielinhalte an. `now` ist der Bezugspunkt für alle Zeitangaben (Standard: jetzt).
 * Wirft `SeedError`, wenn ein Benutzername der Beispielprofile schon einem echten Konto gehört –
 * dann wurde nichts geschrieben.
 */
export function seedDemoContent(options: { now?: number } = {}): SeedSummary {
  const now = Math.min(options.now ?? Date.now(), Date.now());

  const problems = demoDataIssues();
  if (problems.length > 0) {
    throw new SeedError(`Die Beispielinhalte in scripts/seed-data/ sind fehlerhaft. Es wurde nichts eingespielt.\n- ${problems.join("\n- ")}`);
  }

  const summary: SeedSummary = {
    people: { total: demoPeople.length, created: 0 },
    thinkles: { total: 0, created: 0 },
    agentPosts: { total: 0, created: 0 },
    essays: { total: demoEssays.length, created: 0 },
    follows: 0,
    topicFollows: 0,
    resonances: 0,
    bookmarks: 0,
    revised: 0,
    featured: null,
    skipped: [],
  };

  /* ── 1. Köpfe ── */
  const emailOf = (username: string) => `${username}@${DEMO_EMAIL_DOMAIN}`;
  const taken = db
    .select({ username: users.username, email: users.email, isDemo: users.isDemo })
    .from(users)
    .where(
      or(
        inArray(users.username, demoPeople.map((person) => person.username)),
        inArray(users.email, demoPeople.map((person) => emailOf(person.username))),
      ),
    )
    .all();
  const conflicts = taken.filter((row) => !row.isDemo).map((row) => `@${row.username}`);
  if (conflicts.length > 0) {
    throw new SeedError(
      `Diese Benutzernamen der Beispielprofile gehören schon echten Konten: ${conflicts.join(", ")}. ` +
        "Es wurde nichts eingespielt. Benenne die Beispielprofile in scripts/seed-data/people.ts um und versuch es noch einmal.",
    );
  }

  const userIds = new Map<string, string>();
  const joinedAt = new Map<string, number>();
  for (const person of demoPeople) {
    const existing = db
      .select({ id: users.id, createdAt: users.createdAt, tagline: users.tagline, bio: users.bio })
      .from(users)
      .where(eq(users.username, person.username))
      .get();
    if (existing) {
      userIds.set(person.username, existing.id);
      joinedAt.set(person.username, existing.createdAt);
      // Ein Beispielprofil kann sich nicht anmelden: Weichen Kurzzeile oder Biografie ab, sind sie hier
      // überarbeitet worden. (Der Anzeigename bleibt, wie er ist – er steht auch im Suchindex der Beiträge.)
      if (existing.tagline !== person.tagline || existing.bio !== person.bio) {
        db.update(users).set({ tagline: person.tagline, bio: person.bio }).where(and(eq(users.id, existing.id), eq(users.isDemo, true))).run();
        summary.revised++;
      }
      continue;
    }
    // Beitritt irgendwann zwischen 8 und 22 Uhr, fest je Person.
    const minuteOfDay = 8 * 60 + (stableHash(`beitritt|${person.username}`) % (14 * 60));
    const time = `${String(Math.floor(minuteOfDay / 60)).padStart(2, "0")}:${String(minuteOfDay % 60).padStart(2, "0")}`;
    const joined = momentToTimestamp(now, { daysAgo: person.joinedDaysAgo, time });
    const id = newId(16);
    db.insert(users)
      .values({
        id,
        email: emailOf(person.username),
        username: person.username,
        displayName: person.name,
        passwordHash: "!",
        tagline: person.tagline,
        bio: person.bio,
        isDemo: true,
        createdAt: joined,
        updatedAt: joined,
      })
      .run();
    userIds.set(person.username, id);
    joinedAt.set(person.username, joined);
    summary.people.created++;
  }
  const userId = (username: string): string => {
    const id = userIds.get(username);
    if (!id) throw new SeedError(`Unbekannter Kopf in den Beispielinhalten: ${username}`);
    return id;
  };

  /* ── 2. Folgen: Köpfe und Themen ── */
  const topicIdBySlug = new Map(listTopicRefs().map((topic) => [topic.slug, topic.id]));
  const topicId = (slug: string): string => {
    const id = topicIdBySlug.get(slug);
    if (!id) throw new SeedError(`Das Thema „${slug}“ gibt es in der Datenbank nicht.`);
    return id;
  };

  for (const person of demoPeople) {
    const followerId = userId(person.username);
    for (const other of person.follows) {
      const followeeId = userId(other);
      if (isFollowing(followerId, followeeId)) continue;
      must(setFollow(followerId, followeeId, true), `Folgen (${person.username} → ${other})`);
      // Gefolgt wird erst, wenn beide da sind – und dann innerhalb der ersten Tage.
      const since = Math.max(joinedAt.get(person.username) ?? now, joinedAt.get(other) ?? now);
      const createdAt = Math.min(since + HOUR + (stableHash(`folgt|${person.username}|${other}`) % (5 * DAY)), now - MINUTE);
      db.update(follows).set({ createdAt }).where(and(eq(follows.followerId, followerId), eq(follows.followeeId, followeeId))).run();
      summary.follows++;
    }

    const already = new Set(followedTopicIds(followerId));
    person.topics.forEach((slug, index) => {
      const id = topicId(slug);
      if (already.has(id)) return;
      must(setTopicFollow(followerId, id, true), `Thema folgen (${person.username} → ${slug})`);
      // Wie beim Willkommen: alle Themen kurz nach dem Beitritt, in der gewählten Reihenfolge.
      const createdAt = Math.min((joinedAt.get(person.username) ?? now) + 3 * MINUTE + index * 1000, now - MINUTE);
      db.update(topicFollows).set({ createdAt }).where(and(eq(topicFollows.userId, followerId), eq(topicFollows.topicId, id))).run();
      summary.topicFollows++;
    });
  }

  /* ── 3. Thinkles und Gespräche ── */
  const seeded: SeededPost[] = [];
  const thinkleByKey = new Map<string, SeededPost>();

  type ThinkleInput = {
    key: string;
    author: string;
    text: string;
    topicSlugs: string[];
    replyToId: string | null;
    agentRole: AgentRole | null;
    publishedAt: number;
    kind: SeededPost["kind"];
    resonance?: number;
    bookmarks?: number;
  };

  /** Alle Texte der Beispielinhalte in ihrer heutigen Fassung – was so in der Datenbank steht, ist nie „veraltet“. */
  const currentTexts = new Set(
    [
      ...demoThinkles.flatMap((thinkle) => [thinkle.text, ...flattenReplies(thinkle.replies, thinkle.key).map(({ reply }) => reply.text)]),
      ...demoEssays.flatMap((essay) => flattenReplies(essay.replies, essay.key).map(({ reply }) => reply.text)),
    ].map(cleanText),
  );

  /**
   * Findet die frühere Fassung eines Beispielbeitrags, dessen Text in scripts/seed-data/ überarbeitet
   * wurde – an seiner Stelle, nicht an seinem Wortlaut. Die Stelle einer Antwort: derselbe Bezug,
   * derselbe Kopf, dieselbe KI-Rolle (oder keine). Die Stelle einer Thinkle: derselbe Kopf und dieselbe
   * Uhrzeit in Berlin, auf die Sekunde (Tag und Datum hängen davon ab, wann eingespielt wurde).
   * `demoDataIssues()` stellt sicher, dass jede Stelle nur einmal vorkommt.
   */
  const findEarlierVersion = (input: ThinkleInput, authorId: string): { id: string; publishedAt: number | null; createdAt: number } | undefined =>
    db
      .select({ id: posts.id, body: posts.body, publishedAt: posts.publishedAt, createdAt: posts.createdAt })
      .from(posts)
      .where(
        and(
          eq(posts.isDemo, true),
          eq(posts.authorId, authorId),
          eq(posts.kind, "text"),
          input.replyToId ? eq(posts.replyToId, input.replyToId) : eq(posts.isReply, false),
          input.agentRole ? eq(posts.agentRole, input.agentRole) : isNull(posts.agentRole),
        ),
      )
      .all()
      .filter((row) => !currentTexts.has(row.body))
      .find((row) => input.replyToId !== null || berlinTimeOfDay(row.publishedAt ?? row.createdAt) === berlinTimeOfDay(input.publishedAt));

  /** Legt eine Thinkle an – oder findet die, die ein früherer Lauf schon angelegt hat. */
  const ensureThinkle = (input: ThinkleInput): SeededPost => {
    const authorId = userId(input.author);
    const body = cleanText(input.text);
    const tally = input.agentRole ? summary.agentPosts : summary.thinkles;
    tally.total++;

    const existing = db
      .select({ id: posts.id, publishedAt: posts.publishedAt, createdAt: posts.createdAt })
      .from(posts)
      .where(
        and(
          eq(posts.isDemo, true),
          eq(posts.authorId, authorId),
          eq(posts.kind, "text"),
          eq(posts.body, body),
          input.replyToId ? eq(posts.replyToId, input.replyToId) : eq(posts.isReply, false),
          input.agentRole ? eq(posts.agentRole, input.agentRole) : isNull(posts.agentRole),
        ),
      )
      .get();

    const base = { key: input.key, authorId, author: input.author, topicSlugs: input.topicSlugs, kind: input.kind, resonance: input.resonance, bookmarks: input.bookmarks };
    if (existing) {
      const post: SeededPost = { ...base, id: existing.id, publishedAt: existing.publishedAt ?? existing.createdAt, created: false };
      seeded.push(post);
      return post;
    }

    const earlier = findEarlierVersion(input, authorId);
    if (earlier) {
      // Derselbe Beitrag bleibt – mit Antworten, Resonanz und Zeitpunkt – und bekommt den neuen Text.
      db.update(posts).set({ body }).where(and(eq(posts.id, earlier.id), eq(posts.isDemo, true))).run();
      indexPost(earlier.id);
      summary.revised++;
      const post: SeededPost = { ...base, id: earlier.id, publishedAt: earlier.publishedAt ?? earlier.createdAt, created: false };
      seeded.push(post);
      return post;
    }

    const created = must(
      createThinkle({
        authorId,
        kind: "text",
        body,
        topicIds: input.replyToId ? undefined : input.topicSlugs.map(topicId),
        replyToId: input.replyToId,
        agentRole: input.agentRole,
        isDemo: true,
        publishedAt: input.publishedAt,
      }),
      `Thinkle „${input.key}“`,
    );
    alignTimestamps(created.id, input.publishedAt);
    tally.created++;
    const post: SeededPost = { ...base, id: created.id, publishedAt: input.publishedAt, created: true };
    seeded.push(post);
    return post;
  };

  /** Antworten unter einem Beitrag, Eltern vor Kindern; jede Antwort liegt zeitlich nach ihrem Bezug. */
  const ensureReplies = (replies: DemoReply[] | undefined, parent: SeededPost): void => {
    (replies ?? []).forEach((reply, index) => {
      const key = `${parent.key}/${index + 1}`;
      if (!isPublished(parent.id)) {
        summary.skipped.push(`Antwort ${key}: Der Beitrag, auf den sie antwortet, ist nicht mehr öffentlich.`);
        return;
      }
      const wanted = parent.publishedAt + reply.afterMinutes * MINUTE + (stableHash(`sekunden|${key}`) % 60) * 1000;
      const publishedAt = Math.max(parent.publishedAt + 1000, Math.min(wanted, now - MINUTE));
      const post = ensureThinkle({
        key,
        author: reply.author,
        text: reply.text,
        topicSlugs: parent.topicSlugs,
        replyToId: parent.id,
        agentRole: reply.agentRole ?? null,
        publishedAt,
        kind: reply.agentRole ? "agent" : "reply",
        resonance: reply.resonance,
      });
      ensureReplies(reply.replies, post);
    });
  };

  const jitter = (key: string): number => (stableHash(`sekunden|${key}`) % 60) * 1000;

  for (const thinkle of demoThinkles) {
    const post = ensureThinkle({
      key: thinkle.key,
      author: thinkle.author,
      text: thinkle.text,
      topicSlugs: thinkle.topics,
      replyToId: null,
      agentRole: null,
      publishedAt: momentToTimestamp(now, thinkle.at) + jitter(thinkle.key),
      kind: "thinkle",
      resonance: thinkle.resonance,
      bookmarks: thinkle.bookmarks,
    });
    thinkleByKey.set(thinkle.key, post);
    ensureReplies(thinkle.replies, post);
  }

  /* ── 4. Essays ── */
  const essayByKey = new Map<string, SeededPost>();
  let featuredCandidate: { id: string; title: string } | null = null;

  for (const essay of demoEssays) {
    const authorId = userId(essay.author);
    const base = { key: essay.key, authorId, author: essay.author, topicSlugs: essay.topics, kind: "essay" as const, resonance: essay.resonance, bookmarks: essay.bookmarks };

    const existing = db
      .select({ id: posts.id, status: posts.status, publishedAt: posts.publishedAt, createdAt: posts.createdAt })
      .from(posts)
      .innerJoin(essays, eq(essays.postId, posts.id))
      .where(and(eq(posts.isDemo, true), eq(posts.authorId, authorId), eq(posts.kind, "essay"), or(eq(essays.title, essay.title), eq(essays.draftTitle, essay.title))))
      .get();

    let post: SeededPost;
    if (existing && existing.status !== "draft") {
      post = { ...base, id: existing.id, publishedAt: existing.publishedAt ?? existing.createdAt, created: false };
    } else {
      // Bezug: der beantwortete Essay (Replik) oder die eigene Thinkle (ausgebaut).
      const parent = essay.replyTo ? essayByKey.get(essay.replyTo) : undefined;
      const origin = essay.expandedFrom ? thinkleByKey.get(essay.expandedFrom) : undefined;
      const reference = parent ?? origin;
      if ((essay.replyTo || essay.expandedFrom) && (!reference || !isPublished(reference.id))) {
        summary.skipped.push(`Essay „${essay.title}“: Der Beitrag, auf den er sich bezieht, ist nicht mehr öffentlich.`);
        continue;
      }

      const draftId =
        existing?.id ??
        must(createEssayDraft(authorId, { isDemo: true, replyToId: parent?.id ?? null, originId: origin?.id ?? null }), `Entwurf für „${essay.title}“`).id;
      const state = getEssayForEdit(draftId, authorId);
      if (!state) throw new SeedError(`Der Entwurf für „${essay.title}“ konnte nicht gelesen werden.`);

      const saved = saveEssayDraft(draftId, authorId, {
        title: essay.title,
        subtitle: essay.subtitle,
        doc: htmlFragmentToDoc(readEssayHtml(essay.file)),
        topicIds: essay.topics.map(topicId),
        revision: state.revision,
      });
      if (!saved.ok) throw new SeedError(`Speichern von „${essay.title}“ ist fehlgeschlagen: ${saved.error}`);

      const wanted = momentToTimestamp(now, essay.at) + jitter(essay.key);
      const publishedAt = reference ? Math.max(wanted, reference.publishedAt + HOUR) : wanted;
      const published = publishEssay(draftId, authorId, { publishedAt: Math.min(publishedAt, now - MINUTE) });
      if (!published.ok) throw new SeedError(`Veröffentlichen von „${essay.title}“ ist fehlgeschlagen: ${published.error}`);

      alignTimestamps(draftId, published.publishedAt);
      db.update(essays).set({ draftUpdatedAt: published.publishedAt }).where(eq(essays.postId, draftId)).run();
      summary.essays.created++;
      post = { ...base, id: draftId, publishedAt: published.publishedAt, created: true };
    }

    seeded.push(post);
    essayByKey.set(essay.key, post);
    if (essay.featured) featuredCandidate = { id: post.id, title: essay.title };
    ensureReplies(essay.replies, post);
  }

  /* ── 5. Resonanz und Bibliothek ── */
  const followsAuthor = new Set(demoPeople.flatMap((person) => person.follows.map((other) => `${person.username}>${other}`)));
  const followsTopic = new Set(demoPeople.flatMap((person) => person.topics.map((slug) => `${person.username}>${slug}`)));
  const seededIds = seeded.map((post) => post.id);
  const demoUserIds = [...userIds.values()];
  const pairKey = (user: string, post: string) => `${user}|${post}`;
  const existingResonances = new Set(
    seededIds.length > 0
      ? db
          .select({ userId: resonances.userId, postId: resonances.postId })
          .from(resonances)
          .where(and(inArray(resonances.userId, demoUserIds), inArray(resonances.postId, seededIds)))
          .all()
          .map((row) => pairKey(row.userId, row.postId))
      : [],
  );
  const existingBookmarks = new Set(
    seededIds.length > 0
      ? db
          .select({ userId: bookmarks.userId, postId: bookmarks.postId })
          .from(bookmarks)
          .where(and(inArray(bookmarks.userId, demoUserIds), inArray(bookmarks.postId, seededIds)))
          .all()
          .map((row) => pairKey(row.userId, row.postId))
      : [],
  );

  /**
   * Wer auf einen Beitrag reagiert: zuerst Köpfe, die dem Thema oder der Person folgen, sonst
   * eine feste Streuung. Die Verfasserin oder der Verfasser selbst nie.
   */
  const audience = (post: SeededPost, salt: string, size: number): string[] =>
    demoPeople
      .filter((person) => person.username !== post.author)
      .map((person) => {
        const affinity =
          (post.topicSlugs.some((slug) => followsTopic.has(`${person.username}>${slug}`)) ? 350 : 0) +
          (followsAuthor.has(`${person.username}>${post.author}`) ? 250 : 0);
        return { username: person.username, score: (stableHash(`${salt}|${person.username}|${post.key}`) % 1000) - affinity };
      })
      .sort((a, b) => a.score - b.score || a.username.localeCompare(b.username))
      .slice(0, Math.max(0, size))
      .map((entry) => entry.username);

  /** Ein Zeitpunkt nach der Veröffentlichung: meist am selben Tag, manchmal erst nach Tagen. */
  const reactionTime = (post: SeededPost, salt: string, username: string): number => {
    const spread = (stableHash(`${salt}|zeit|${username}|${post.key}`) % 1000) / 1000;
    const wanted = post.publishedAt + 4 * MINUTE + Math.floor(spread * spread * 4 * DAY);
    return Math.max(post.publishedAt + 1000, Math.min(wanted, now - 30 * 1000));
  };

  for (const post of seeded) {
    const fallbackResonance =
      post.kind === "thinkle" ? 1 + (stableHash(`resonanz|${post.key}`) % 4) : post.kind === "agent" ? 1 + (stableHash(`resonanz|${post.key}`) % 2) : stableHash(`resonanz|${post.key}`) % 4;
    for (const username of audience(post, "resonanz", post.resonance ?? fallbackResonance)) {
      const reader = userId(username);
      if (existingResonances.has(pairKey(reader, post.id))) continue;
      // Ausgeblendete Beiträge nehmen keine Resonanz an – dann bleibt es dabei.
      if (!setResonance(reader, post.id, true).ok) continue;
      db.update(resonances)
        .set({ createdAt: reactionTime(post, "resonanz", username) })
        .where(and(eq(resonances.userId, reader), eq(resonances.postId, post.id)))
        .run();
      summary.resonances++;
    }

    const fallbackBookmarks = post.kind === "thinkle" && stableHash(`bibliothek|${post.key}`) % 4 === 0 ? 1 : 0;
    for (const username of audience(post, "bibliothek", post.bookmarks ?? fallbackBookmarks)) {
      const reader = userId(username);
      if (existingBookmarks.has(pairKey(reader, post.id))) continue;
      if (!setBookmark(reader, post.id, true).ok) continue;
      db.update(bookmarks)
        .set({ createdAt: reactionTime(post, "bibliothek", username) })
        .where(and(eq(bookmarks.userId, reader), eq(bookmarks.postId, post.id)))
        .run();
      summary.bookmarks++;
    }
  }

  /* ── 6. Essay der Woche ── */
  // Nur, wenn noch keiner ausgewählt ist: eine Auswahl der Moderation wird nie überschrieben.
  const anyFeatured = db.select({ postId: essays.postId }).from(essays).where(isNotNull(essays.featuredAt)).get();
  if (!anyFeatured && featuredCandidate && isPublished(featuredCandidate.id)) {
    must(setEssayFeatured(featuredCandidate.id, true), "Essay der Woche");
    summary.featured = featuredCandidate.title;
  }

  /* ── 7. Aufräumen ── */
  // Beim Anlegen entstehen Mitteilungen an die Beispielprofile. Niemand kann sie je lesen.
  if (demoUserIds.length > 0) db.delete(notifications).where(inArray(notifications.userId, demoUserIds)).run();
  // Zeitpunkte, Resonanz und Folgen kamen nach dem Anlegen dazu: Was sich der Server gemerkt hat, gilt nicht mehr.
  forgetShared();

  return summary;
}

/* ─────────────────────────────── Entfernen ─────────────────────────────── */

function chunks<T>(items: T[], size = 400): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

/**
 * Entfernt alles, was als Beispiel markiert ist: die Beispielprofile mit allem, was an ihnen
 * hängt (Beiträge, Folgen, Resonanz, Bibliothek, Mitteilungen), und alle Beispielbeiträge.
 * Echte Konten und ihre Beiträge bleiben; Antworten echter Mitglieder auf Beispielbeiträge
 * bleiben ebenfalls und zeigen dann den Hinweis, dass der ursprüngliche Beitrag entfernt wurde.
 */
export async function removeDemoContent(): Promise<RemoveSummary> {
  const demoUserIds = db.select({ id: users.id }).from(users).where(eq(users.isDemo, true)).all().map((row) => row.id);

  const demoPosts = new Map<string, { kind: string; mediaId: string | null }>();
  const collect = (rows: Array<{ id: string; kind: string; mediaId: string | null }>) => {
    for (const row of rows) demoPosts.set(row.id, { kind: row.kind, mediaId: row.mediaId });
  };
  const postColumns = { id: posts.id, kind: posts.kind, mediaId: posts.mediaId };
  collect(db.select(postColumns).from(posts).where(eq(posts.isDemo, true)).all());
  for (const part of chunks(demoUserIds)) collect(db.select(postColumns).from(posts).where(inArray(posts.authorId, part)).all());

  const postIds = [...demoPosts.keys()];
  const summary: RemoveSummary = {
    people: demoUserIds.length,
    thinkles: [...demoPosts.values()].filter((post) => post.kind !== "essay").length,
    essays: [...demoPosts.values()].filter((post) => post.kind === "essay").length,
  };
  if (demoUserIds.length === 0 && postIds.length === 0) return summary;

  // Aufnahmen gibt es in den Beispielinhalten nicht – falls doch welche an ihnen hängen, gehen sie mit.
  const mediaIds = new Set([...demoPosts.values()].flatMap((post) => (post.mediaId ? [post.mediaId] : [])));
  for (const part of chunks(demoUserIds)) {
    for (const row of db.select({ id: media.id }).from(media).where(inArray(media.ownerId, part)).all()) mediaIds.add(row.id);
  }
  const files: Array<string | null> = [];
  for (const part of chunks([...mediaIds])) {
    for (const row of db.select({ storageKey: media.storageKey, posterKey: media.posterKey }).from(media).where(inArray(media.id, part)).all()) {
      files.push(row.storageKey, row.posterKey);
    }
  }

  db.transaction((tx) => {
    // Zuerst aus dem Suchindex – über die Zuordnung Beitrag → Zeile, nie über eine Suche im ganzen Index.
    for (const id of postIds) unindexPost(id);
    // Meldungen über Entferntes haben kein Ziel mehr.
    for (const part of chunks(postIds)) tx.delete(reports).where(and(eq(reports.targetType, "post"), inArray(reports.targetId, part))).run();
    for (const part of chunks(demoUserIds)) tx.delete(reports).where(and(eq(reports.targetType, "user"), inArray(reports.targetId, part))).run();
    // Themen, Resonanz, Bibliothek, Mitteilungen und Essay-Daten hängen an den Beiträgen und gehen mit.
    for (const part of chunks(postIds)) tx.delete(posts).where(inArray(posts.id, part)).run();
    for (const part of chunks([...mediaIds])) tx.delete(media).where(inArray(media.id, part)).run();
    for (const part of chunks(demoUserIds)) tx.delete(users).where(and(eq(users.isDemo, true), inArray(users.id, part))).run();
  });

  await removeMediaFiles(files);
  return summary;
}

/* ─────────────────────────────── Aufruf von der Kommandozeile ─────────────────────────────── */

function printSeedSummary(summary: SeedSummary): void {
  const created = summary.people.created + summary.thinkles.created + summary.agentPosts.created + summary.essays.created;
  const newlyLinked = summary.follows + summary.topicFollows + summary.resonances + summary.bookmarks;
  if (created === 0 && newlyLinked === 0 && summary.revised === 0 && !summary.featured && summary.skipped.length === 0) {
    console.log("Die Beispielinhalte sind schon vollständig eingespielt. Es wurde nichts verändert.");
  } else {
    console.log("Beispielinhalte eingespielt:");
    console.log(`  ${plural(summary.people.total, "Beispielprofil", "Beispielprofile")} (neu: ${summary.people.created})`);
    console.log(`  ${plural(summary.thinkles.total, "Thinkle", "Thinkles")} in Gesprächen und einzeln (neu: ${summary.thinkles.created})`);
    console.log(`  ${plural(summary.agentPosts.total, "KI-Beitrag", "KI-Beiträge")}, von Beispielprofilen freigegeben (neu: ${summary.agentPosts.created})`);
    console.log(`  ${plural(summary.essays.total, "Essay", "Essays")} (neu: ${summary.essays.created})`);
    console.log(`  neu: ${summary.resonances} × Resonanz, ${plural(summary.bookmarks, "Eintrag", "Einträge")} in Bibliotheken, ${summary.follows} × Folgen, ${summary.topicFollows} × Thema folgen`);
    if (summary.revised > 0) console.log(`  auf den neuen Stand gebracht: ${plural(summary.revised, "überarbeiteter Beispieltext", "überarbeitete Beispieltexte")}`);
    if (summary.featured) console.log(`  Essay der Woche: „${summary.featured}“`);
  }
  for (const note of summary.skipped) console.log(`  Übersprungen – ${note}`);
  console.log("Alle Beispielprofile sind erfunden und als „Beispielprofil“ gekennzeichnet. Entfernen: npm run seed:remove");
}

function printRemoveSummary(summary: RemoveSummary): void {
  if (summary.people === 0 && summary.thinkles === 0 && summary.essays === 0) {
    console.log("Es sind keine Beispielinhalte vorhanden. Es wurde nichts verändert.");
    return;
  }
  console.log(
    `Beispielinhalte entfernt: ${plural(summary.people, "Beispielprofil", "Beispielprofile")}, ` +
      `${plural(summary.thinkles, "Thinkle", "Thinkles")} und ${plural(summary.essays, "Essay", "Essays")} – ` +
      "samt Resonanz, Bibliothekseinträgen und Folgen, die daran hingen.",
  );
  console.log("Echte Konten und ihre Beiträge wurden nicht verändert. Neu einspielen: npm run seed");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--remove")) {
    console.error("Aufruf: npm run seed (einspielen) oder npm run seed:remove (entfernen).");
    process.exitCode = 1;
    return;
  }
  try {
    if (args.includes("--remove")) printRemoveSummary(await removeDemoContent());
    else printSeedSummary(seedDemoContent());
  } catch (error) {
    if (!(error instanceof SeedError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}

// Nur beim direkten Aufruf (npm run seed) laufen – nicht, wenn Tests die Funktionen importieren.
if (process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join("scripts", "seed.ts"))) {
  void main();
}
