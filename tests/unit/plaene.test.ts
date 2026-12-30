import { beforeAll, describe, expect, it } from "vitest";

import { db, getSqlite, schema } from "@/db";
import { deleteAccount } from "@/server/auth/accounts";
import { findPlayableMedia } from "@/server/media/access";
import { listNotifications, unreadNotificationCount } from "@/server/notifications";
import { listFollowers, listFollowing, listPeople, setFollow, suggestPeople, updateProfile } from "@/server/people";
import { createThinkle, deletePost, hidePost, setResonance, unhidePost } from "@/server/posts/mutations";
import { countRepliken, getFeaturedEssay, getThread, listByAuthor, listByTopic, listReplies, listStream, publicPostIds } from "@/server/posts/queries";
import { listTopicRefs, listTopics, mostActiveInTopic, setTopicFollow } from "@/server/topics";

import { makeMedia, makeUser } from "../helpers/factories";

/**
 * Plan-Wächter: Die Tests hier prüfen nicht, was eine Abfrage liefert, sondern wie die Datenbank
 * sie ausführt. Jede andere Testdatei arbeitet mit einer Handvoll Zeilen – dort ist alles schnell,
 * auch eine Abfrage, die bei 200.000 Beiträgen den Server für eine Drittelsekunde anhält.
 *
 * SQLite plant ohne Statistik (die Plattform führt nie ANALYZE aus) unabhängig davon, wie viele
 * Zeilen eine Tabelle hat: Der Plan auf dieser fast leeren Datenbank ist der Plan im Betrieb.
 * Er hängt aber davon ab, wie viele Kennungen in einer `IN (…)`-Liste stehen – deshalb gibt es
 * hier so viele Beiträge, dass die Listen eine volle Seite zeigen.
 */

type Plan = { sql: string; steps: string[] };

/** Der Plan der Datenbank zu einer Anweisung (die Werte der Platzhalter spielen dafür keine Rolle). */
function planOf(source: string): Plan {
  const parameters = Array<null>((source.match(/\?/g) ?? []).length).fill(null);
  const rows = getSqlite().prepare(`EXPLAIN QUERY PLAN ${source}`).all(...parameters) as Array<{ detail: string }>;
  return { sql: source.replace(/\s+/g, " ").trim(), steps: rows.map((row) => row.detail) };
}

/** Schneidet mit, was die Datenbank vorbereitet; der Rückgabewert beendet das Mitschneiden. */
function record(into: string[]): () => void {
  const sqlite = getSqlite();
  const original = sqlite.prepare;
  sqlite.prepare = ((source: string) => {
    into.push(source);
    return original.call(sqlite, source);
  }) as typeof sqlite.prepare;
  return () => {
    sqlite.prepare = original;
  };
}

/** Führt `run` aus und gibt zu jeder Abfrage, die dabei gelesen hat, den Plan der Datenbank zurück. */
function plansOf(run: () => unknown): Plan[] {
  const seen: string[] = [];
  const stop = record(seen);
  try {
    run();
  } finally {
    stop();
  }
  return seen.filter((source) => /^\s*(select|with)\b/i.test(source)).map(planOf);
}

/**
 * Alles, was in dieser Datei je vorbereitet wurde. Die Pflege des Suchindex bereitet ihre
 * Anweisungen nur einmal je Verbindung vor – wer sie sehen will, muss von Anfang an mitschneiden.
 */
const everything: string[] = [];

/** Unter welchen Namen die Tabelle `posts` in dieser Abfrage vorkommt („posts“, „p“, „parent“ …). */
function namesOfPosts(source: string): string[] {
  const names = new Set(["posts"]);
  const keywords = new Set(["on", "where", "cross", "inner", "left", "join", "order", "group", "limit", "using", "set"]);
  for (const match of source.matchAll(/\b(?:from|join)\s+"?posts"?\s+(?:as\s+)?"?([a-z_][a-z0-9_]*)"?/gi)) {
    const name = match[1]!.toLowerCase();
    if (!keywords.has(name)) names.add(name);
  }
  return [...names];
}

/**
 * Was im Plan nicht stehen darf:
 * - „SCAN posts“: die Datenbank liest jeden Beitrag, der je geschrieben wurde.
 * - „posts_stream_idx (status=?)“ ohne weitere Spalte: sie liest jeden veröffentlichten Beitrag –
 *   fast dasselbe. (Mit `is_reply` und Zeitpunkt dahinter ist der Index genau richtig.)
 */
function problemsIn(plans: Plan[]): string[] {
  const problems: string[] = [];
  for (const plan of plans) {
    const scans = new RegExp(`^SCAN (${namesOfPosts(plan.sql).join("|")})( |$)`, "i");
    for (const step of plan.steps) {
      if (scans.test(step) || /posts_stream_idx \(status=\?\)/.test(step)) problems.push(`${step}  ←  ${plan.sql.slice(0, 160)}`);
    }
  }
  return problems;
}

type Person = { id: string; isAdmin: boolean };
let helene: Person, tariq: Person, emil: Person;
let topic: string;
let firstPost: string;
let recording: string;

function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`unerwarteter Fehler: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

beforeAll(() => {
  record(everything);
  helene = makeUser("helene");
  tariq = makeUser("tariq");
  emil = makeUser("emil");
  topic = listTopicRefs().find((entry) => entry.slug === "zeit")!.id;
  const now = Date.now();

  // 24 Gesprächsanfänge im selben Thema: jede Liste zeigt eine volle Seite (20).
  const ids = Array.from({ length: 24 }, (_, index) =>
    must(createThinkle({ authorId: index % 2 ? helene.id : tariq.id, kind: "text", body: `Gedanke Nummer ${index} über die Zeit.`, topicIds: [topic], publishedAt: now - index * 60_000 })).id,
  );
  firstPost = ids[0]!;
  for (const id of ids.slice(0, 6)) must(createThinkle({ authorId: emil.id, kind: "text", body: "Eine Antwort darauf.", replyToId: id }));
  for (const id of ids.slice(0, 4)) must(setResonance(emil.id, id, true));

  recording = makeMedia(helene.id);
  must(createThinkle({ authorId: helene.id, kind: "audio", body: "Über das Zögern.", mediaId: recording, topicIds: [topic] }));

  // Ein Essay, damit „Essay der Woche“ etwas findet.
  const essayId = "essay0planwaechter";
  db.insert(schema.posts).values({ id: essayId, authorId: helene.id, kind: "essay", status: "published", body: "Ein Anfang.", createdAt: now, publishedAt: now }).run();
  db.insert(schema.essays).values({ postId: essayId, slug: "ueber-die-frist", title: "Über die Frist", contentText: "Ein Anfang.", draftUpdatedAt: now, updatedAt: now }).run();

  must(setFollow(emil.id, helene.id, true));
  must(setTopicFollow(emil.id, topic));
});

describe("Pläne der heißen Abfragen", () => {
  it("erkennt die beiden verbotenen Pläne (der Wächter selbst)", () => {
    // So sah der Antwortzähler vor dem Index auf (reply_to_id, status) aus – und so findPlayableMedia.
    const bad: Plan[] = [
      { sql: 'select "posts"."reply_to_id", count(*) from "posts" where "posts"."status" = ?', steps: ["SEARCH posts USING INDEX posts_stream_idx (status=?)", "USE TEMP B-TREE FOR GROUP BY"] },
      { sql: 'select 1 from "posts" inner join "users" on "users"."id" = "posts"."author_id" where "posts"."media_id" = ?', steps: ["SCAN posts", "SEARCH users USING INDEX sqlite_autoindex_users_1 (id=?)"] },
      { sql: "SELECT count(*) FROM posts p WHERE p.media_id = ?", steps: ["SCAN p"] },
    ];
    expect(problemsIn(bad)).toHaveLength(3);
    const good: Plan[] = [
      { sql: 'select 1 from "posts" where "posts"."status" = ?', steps: ["SEARCH posts USING INDEX posts_stream_idx (status=? AND is_reply=? AND published_at<?)"] },
      { sql: "SELECT u.id FROM users u JOIN posts p ON p.author_id = u.id", steps: ["SCAN u", "SEARCH p USING INDEX posts_author_idx (author_id=?)"] },
      { sql: "SELECT 1 FROM post_topics WHERE topic_id = ?", steps: ["SCAN post_topics"] },
    ];
    expect(problemsIn(good)).toEqual([]);
    // Und er sieht wirklich, was eine Funktion liest.
    expect(plansOf(() => listStream({ tab: "neu", viewer: null })).length).toBeGreaterThanOrEqual(4);
  });

  it("Strom „Neu“ mit Antwortzähler (hydratePosts) für eine volle Seite", () => {
    const plans = plansOf(() => expect(listStream({ tab: "neu", viewer: null }).posts).toHaveLength(20));
    expect(problemsIn(plans)).toEqual([]);
    // Der Antwortzähler geht über den Index, der genau dafür da ist.
    const replyCount = plans.find((plan) => /"reply_to_id", count\(\*\)/.test(plan.sql));
    expect(replyCount?.steps.join("\n")).toContain("posts_reply_status_idx (reply_to_id=? AND status=?)");
  });

  it("Rückkehr auf eine gemerkte Liste: die Nachfrage, was noch öffentlich ist, geht über die Kennungen", () => {
    const ids = listStream({ tab: "neu", viewer: null }).posts.map((post) => post.id);
    const plans = plansOf(() => expect(publicPostIds([...ids, "gibtesnicht"])).toHaveLength(ids.length));
    expect(problemsIn(plans)).toEqual([]);
    expect(plans).toHaveLength(1);
    expect(plans[0]!.steps.join("\n")).toMatch(/SEARCH posts USING (INDEX sqlite_autoindex_posts_1|PRIMARY KEY) \(id=\?\)/);
  });

  it("Strom „Resonanz“ und „Für dich“", () => {
    expect(problemsIn(plansOf(() => expect(listStream({ tab: "resonanz", viewer: null }).posts).toHaveLength(20)))).toEqual([]);
    expect(problemsIn(plansOf(() => expect(listStream({ tab: "resonanz", viewer: emil, cursor: "0_99999999999999_zzzzzzzz" }).posts.length).toBeGreaterThan(0)))).toEqual([]);
    expect(problemsIn(plansOf(() => expect(listStream({ tab: "fuer-dich", viewer: emil }).posts).toHaveLength(20)))).toEqual([]);
  });

  it("Themenseite: „Neu“, „Resonanz“, aktivste Köpfe, Zähler der Themen", () => {
    expect(problemsIn(plansOf(() => expect(listByTopic({ topicId: topic, sort: "neu", viewer: null }).posts).toHaveLength(20)))).toEqual([]);
    const byResonance = plansOf(() => expect(listByTopic({ topicId: topic, sort: "resonanz", viewer: null }).posts).toHaveLength(20));
    expect(problemsIn(byResonance)).toEqual([]);
    // Die Reihenfolge nach Resonanz beginnt bei den Zeilen des Themas, nicht bei allen Beiträgen.
    expect(byResonance[0]!.steps[0]).toContain("post_topics_topic_idx (topic_id=?)");

    const active = plansOf(() => expect(mostActiveInTopic(topic).length).toBeGreaterThan(0));
    expect(problemsIn(active)).toEqual([]);
    expect(active[0]!.steps[0]).toContain("post_topics_topic_idx (topic_id=?)");

    expect(problemsIn(plansOf(() => expect(listTopics(null)).toHaveLength(24)))).toEqual([]);
  });

  it("Essay der Woche beginnt bei den Essays", () => {
    const plans = plansOf(() => expect(getFeaturedEssay(null)?.essay?.title).toBe("Über die Frist"));
    expect(problemsIn(plans)).toEqual([]);
    for (const plan of plans.filter((entry) => /CROSS JOIN/.test(entry.sql))) expect(plan.steps[0]).toMatch(/^(SCAN|SEARCH) essays\b/);
  });

  it("Gespräch, Repliken, Profil", () => {
    expect(problemsIn(plansOf(() => expect(getThread(firstPost, null)?.replies.length).toBe(1)))).toEqual([]);
    expect(problemsIn(plansOf(() => countRepliken(firstPost)))).toEqual([]);
    // Lange Gespräche: die nächste Seite („Mehr laden“), die eigenen neuen Antworten dahinter, die neuesten für den KI-Agenten.
    const replies = plansOf(() => {
      expect(listReplies({ postId: firstPost, viewer: emil, cursor: "1_aaaaaaaa", limit: 1 }).posts).toHaveLength(1);
      expect(getThread(firstPost, emil, { replyLimit: 1 })?.replyTotal).toBe(1);
      expect(getThread(firstPost, null, { replies: "latest", replyLimit: 12, withoutEssays: true })?.replies).toHaveLength(1);
      // Mit einem Cursor aus der Adresse: dazu die Frage, ob davor etwas steht.
      expect(getThread(firstPost, null, { replyCursor: "1_aaaaaaaa" })?.repliesContinued).toBe(false);
    });
    expect(problemsIn(replies)).toEqual([]);
    // Jede davon beginnt bei den Antworten auf diesen einen Beitrag.
    for (const plan of replies.filter((entry) => /"posts"\."reply_to_id" = \?/.test(entry.sql) && !/count\(\*\)/.test(entry.sql))) {
      expect(plan.steps.join("\n")).toMatch(/SEARCH posts USING INDEX posts_reply_(status|to)_idx \(reply_to_id=\?/);
    }
    for (const tab of ["thinkles", "antworten", "essays"] as const) {
      expect(problemsIn(plansOf(() => listByAuthor({ authorId: helene.id, tab, viewer: null })))).toEqual([]);
    }
  });

  it("Aufnahme ausliefern: findPlayableMedia geht über den Index auf media_id", () => {
    const plans = plansOf(() => expect(findPlayableMedia(recording, null)).not.toBeNull());
    expect(problemsIn(plans)).toEqual([]);
    expect(plans.flatMap((plan) => plan.steps).join("\n")).toContain("posts_media_idx (media_id=?)");
  });

  it("Teilen: die Suche nach derselben Anfrage von eben beginnt bei den Beiträgen dieses Kontos", () => {
    // Text, Antwort und Aufnahme: je einmal neu und einmal wiederholt (das Zweite legt nichts an).
    const again = makeMedia(tariq.id);
    const plans = plansOf(() => {
      const text = must(createThinkle({ authorId: tariq.id, kind: "text", body: "Noch ein Gedanke über die Zeit." })).id;
      expect(must(createThinkle({ authorId: tariq.id, kind: "text", body: "Noch ein Gedanke über die Zeit." })).id).toBe(text);
      const reply = must(createThinkle({ authorId: tariq.id, kind: "text", body: "Eine zweite Antwort.", replyToId: firstPost })).id;
      expect(must(createThinkle({ authorId: tariq.id, kind: "text", body: "Eine zweite Antwort.", replyToId: firstPost })).id).toBe(reply);
      const spoken = must(createThinkle({ authorId: tariq.id, kind: "audio", body: "Über die Eile.", mediaId: again })).id;
      expect(must(createThinkle({ authorId: tariq.id, kind: "audio", body: "Über die Eile.", mediaId: again })).id).toBe(spoken);
    });
    expect(problemsIn(plans)).toEqual([]);
    // Die Suche erkennt man am Vergleich des Textes. Sie darf nie bei allen Antworten auf einen Beitrag
    // oder bei allen veröffentlichten Beiträgen anfangen: immer bei diesem Konto und der letzten Minute.
    const lookups = plans.filter((plan) => /"posts"\."body" = \?/.test(plan.sql));
    expect(lookups).toHaveLength(6);
    for (const plan of lookups) {
      expect(plan.steps, plan.sql).toHaveLength(1);
      expect(plan.steps[0], plan.sql).toMatch(/^SEARCH posts USING INDEX posts_author(_top)?_idx \(author_id=\? AND status=\? AND published_at>\?\)$/);
    }
  });

  it("Mitteilungen: Liste und Zahl der ungelesenen", () => {
    expect(problemsIn(plansOf(() => expect(listNotifications(helene.id).length).toBeGreaterThan(0)))).toEqual([]);
    expect(problemsIn(plansOf(() => expect(unreadNotificationCount(helene.id)).toBeGreaterThan(0)))).toEqual([]);
  });

  it("Köpfe: Liste und Vorschläge", () => {
    for (const sort of ["aktiv", "folgende", "neu"] as const) {
      expect(problemsIn(plansOf(() => expect(listPeople({ viewerId: null, sort }).length).toBe(3)))).toEqual([]);
    }
    // „Folgende“ und „Folgt“, auch mit Cursor: über die Zeilen dieser einen Beziehung.
    const lists = plansOf(() => {
      expect(listFollowers(helene.id, null).people).toHaveLength(1);
      expect(listFollowing(emil.id, emil.id, { cursor: "99999999999999_zzzzzzzz" }).people).toHaveLength(1);
    });
    expect(problemsIn(lists)).toEqual([]);
    // Die dritte Abfrage fragt nur, ob vor dem Cursor jemand steht („weiter hinten in der Liste“).
    expect(lists.filter((plan) => /FROM follows rel/.test(plan.sql)).map((plan) => plan.steps.find((step) => /\brel\b/.test(step)))).toEqual([
      expect.stringContaining("SEARCH rel USING INDEX follows_followee_idx (followee_id=?)"),
      expect.stringContaining("SEARCH rel USING"),
      expect.stringContaining("SEARCH rel USING"),
    ]);
    expect(problemsIn(plansOf(() => suggestPeople(null, 3)))).toEqual([]);
    expect(problemsIn(plansOf(() => suggestPeople(emil.id, 3)))).toEqual([]);
  });
});

describe("Suchindex", () => {
  /**
   * `post_id` hat im Volltextindex keinen Schlüssel: Wer eine Zeile darüber sucht, liest den ganzen
   * Index (bei 200.000 Beiträgen rund 70 ms – und das je Beitrag eines Kontos). Jede Pflege geht
   * deshalb über die rowid aus `posts_fts_rows`; im Plan steht dann „INDEX 0:=“ statt „INDEX 0:“.
   */
  it("Eintragen, Ausblenden, Löschen, neuer Name und Konto löschen lesen nie den ganzen Index", async () => {
    const author = makeUser("indexprobe", { displayName: "Ina Index" });
    const first = must(createThinkle({ authorId: author.id, kind: "text", body: "Erster Gedanke zum Index.", topicIds: [topic] })).id;
    must(createThinkle({ authorId: author.id, kind: "text", body: "Zweiter Gedanke zum Index.", topicIds: [topic] }));
    must(hidePost(first, "Probe"));
    must(unhidePost(first));
    must(await deletePost(first, author));
    updateProfile(author.id, { displayName: "Ina Neu", tagline: "", bio: "", website: "" });
    await deleteAccount(author.id);

    const maintenance = [...new Set(everything)].filter((source) => /\bposts_fts\b(?!_)/.test(source) && /^\s*(delete|update|select)\b/i.test(source) && !/\bMATCH\b/i.test(source));
    // Mindestens: die Zeile eines Beitrags entfernen und alle Zeilen eines Kontos entfernen.
    expect(maintenance.length).toBeGreaterThanOrEqual(2);
    for (const source of maintenance) {
      const plan = planOf(source);
      expect(plan.steps.filter((step) => /posts_fts VIRTUAL TABLE INDEX 0:$/.test(step)), plan.sql).toEqual([]);
      expect(plan.steps.join("\n"), plan.sql).toContain("posts_fts VIRTUAL TABLE INDEX 0:=");
    }
    // Der Wächter erkennt den alten Zugriff über `post_id`.
    expect(planOf("DELETE FROM posts_fts WHERE post_id = ?").steps[0]).toMatch(/posts_fts VIRTUAL TABLE INDEX 0:$/);
  });
});

describe("Fremdschlüssel", () => {
  /**
   * Löscht jemand ein Konto oder einen Beitrag, sucht SQLite in jeder Tabelle, die darauf zeigt,
   * nach den Zeilen, die mitgehen. Ohne Index auf der zeigenden Spalte liest es dafür die ganze
   * Tabelle – je gelöschter Zeile einmal (bei 400.000 Mitteilungen: Sekunden bis Minuten).
   */
  it("jede Spalte mit Fremdschlüssel steht vorn in einem Index", () => {
    const sqlite = getSqlite();
    const tables = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'posts_fts%' AND name NOT LIKE '\\_\\_%' ESCAPE '\\'").all() as Array<{ name: string }>).map((row) => row.name);
    expect(tables).toContain("notifications");
    const missing: string[] = [];
    for (const table of tables) {
      const leading = new Set<string>();
      for (const entry of sqlite.prepare(`PRAGMA index_list("${table}")`).all() as Array<{ name: string }>) {
        const first = (sqlite.prepare(`PRAGMA index_info("${entry.name}")`).all() as Array<{ seqno: number; name: string }>).find((column) => column.seqno === 0);
        if (first) leading.add(first.name);
      }
      // Ein ganzzahliger Primärschlüssel ist die Zeilennummer selbst und braucht keinen Index.
      for (const column of sqlite.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string; type: string; pk: number }>) {
        if (column.pk === 1 && /^integer$/i.test(column.type)) leading.add(column.name);
      }
      for (const key of sqlite.prepare(`PRAGMA foreign_key_list("${table}")`).all() as Array<{ from: string }>) {
        if (!leading.has(key.from)) missing.push(`${table}.${key.from}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
