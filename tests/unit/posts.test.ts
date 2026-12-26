import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { db, getSqlite, schema } from "@/db";
import { listNotifications, unreadNotificationCount } from "@/server/notifications";
import { getProfile, listPeople, setFollow, suggestPeople } from "@/server/people";
import { createThinkle, deletePost, hidePost, setBookmark, setResonance, unhidePost } from "@/server/posts/mutations";
import { getPost, getThread, listBookmarks, listByAuthor, listByTopic, listStream } from "@/server/posts/queries";
import { getTopicBySlug, listTopicRefs, listTopics, relatedTopics, replaceTopicFollows, setTopicFollow, suggestTopicIds } from "@/server/topics";

import { makeMedia, makeUser } from "../helpers/factories";

type Person = { id: string; isAdmin: boolean };
let helene: Person, tariq: Person, emil: Person, admin: Person;
let topicId: (slug: string) => string;

function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`unerwarteter Fehler: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

beforeAll(() => {
  helene = makeUser("helene");
  tariq = makeUser("tariq");
  emil = makeUser("emil");
  admin = makeUser("leitung", { role: "admin" });
  const refs = listTopicRefs();
  topicId = (slug) => refs.find((topic) => topic.slug === slug)!.id;
});

describe("Themen", () => {
  it("legt die kuratierten Themen an", () => {
    const topics = listTopics(null);
    expect(topics).toHaveLength(24);
    expect(topics[0]).toMatchObject({ slug: "zukunft", name: "Zukunft", postCount: 0, viewerFollows: false });
    expect(new Set(topics.map((topic) => topic.slug)).size).toBe(24);
  });

  it("schlägt Themen passend zum Text vor", () => {
    const ids = suggestTopicIds(helene.id, "Eine KI, die nie zweifelt, hat kein Urteil – und Wissen ohne Zweifel ist keines.");
    expect(ids[0]).toBe(topicId("erkenntnis"));
    expect(ids).toContain(topicId("technik-ki"));
    expect(suggestTopicIds(helene.id, "Das Kind geht in die Kirche.")).not.toContain(topicId("technik-ki"));
  });

  it("merkt sich gefolgte Themen", () => {
    expect(must(setTopicFollow(helene.id, topicId("zeit"))).following).toBe(true);
    expect(getTopicBySlug("zeit", helene.id)).toMatchObject({ viewerFollows: true, followerCount: 1 });
    expect(must(setTopicFollow(helene.id, topicId("zeit"))).following).toBe(false);
    replaceTopicFollows(helene.id, [topicId("zeit"), topicId("logik"), "gibt-es-nicht"]);
    expect(listTopics(helene.id).filter((topic) => topic.viewerFollows).map((topic) => topic.slug)).toEqual(["zeit", "logik"]);
  });
});

describe("Thinkles", () => {
  let first: string;
  let reply: string;
  let nested: string;

  it("prüft Länge, Themen und Aufnahme", () => {
    expect(createThinkle({ authorId: helene.id, kind: "text", body: "   " })).toMatchObject({ ok: false });
    expect(createThinkle({ authorId: helene.id, kind: "text", body: "a".repeat(601) })).toMatchObject({ ok: false });
    expect(createThinkle({ authorId: helene.id, kind: "text", body: "a".repeat(600) })).toMatchObject({ ok: true });
    expect(createThinkle({ authorId: helene.id, kind: "text", body: "Gedanke", topicIds: ["x", "y", "z", "w"] })).toMatchObject({ ok: false });
    expect(createThinkle({ authorId: helene.id, kind: "text", body: "Gedanke", topicIds: ["gibt-es-nicht"] })).toMatchObject({ ok: false });
    expect(createThinkle({ authorId: helene.id, kind: "audio", body: "Über das Zögern" })).toMatchObject({ ok: false });
    const foreign = makeMedia(tariq.id);
    expect(createThinkle({ authorId: helene.id, kind: "audio", body: "Über das Zögern", mediaId: foreign })).toMatchObject({ ok: false });
    const video = makeMedia(helene.id, "video");
    expect(createThinkle({ authorId: helene.id, kind: "audio", body: "Über das Zögern", mediaId: video })).toMatchObject({ ok: false });
    const own = makeMedia(helene.id);
    expect(createThinkle({ authorId: helene.id, kind: "audio", body: "Über das Zögern", mediaId: own })).toMatchObject({ ok: true });
    expect(createThinkle({ authorId: helene.id, kind: "audio", body: "Noch einmal", mediaId: own })).toMatchObject({ ok: false });
  });

  it("nimmt nichts an, das nur aus unsichtbaren Zeichen besteht", () => {
    for (const invisible of ["\u3164", "\u3164\u3164", "\u200b\u2060", "\u2800 \u00ad", "\u202e\u202c", "\u200d", "\ufe0f\u0301", "\uffa0\u115f\u1160\u180e"]) {
      expect(createThinkle({ authorId: helene.id, kind: "text", body: invisible })).toEqual({ ok: false, error: "Schreib zuerst einen Gedanken." });
      const recording = makeMedia(helene.id);
      expect(createThinkle({ authorId: helene.id, kind: "audio", body: invisible, mediaId: recording })).toEqual({
        ok: false,
        error: "Beschreib in einem Satz, worum es in der Aufnahme geht.",
      });
    }
    // Ein Emoji oder ein Fragezeichen ist ein Gedanke – und eine Emoji-Folge bleibt ganz.
    const family = "\u{1F469}\u200d\u{1F469}\u200d\u{1F467}";
    for (const body of ["\u{1F914}", "?", "…", family]) {
      const created = must(createThinkle({ authorId: helene.id, kind: "text", body }));
      expect(getPost(created.id, null)?.body).toBe(body);
    }
  });

  it("speichert Text ohne Richtungs- und Füllzeichen und sieht sich Riesiges nicht an", () => {
    const flipped = must(createThinkle({ authorId: helene.id, kind: "text", body: "\u202eHinweis der Mod\u200beration\u3164 \ufffe!" }));
    expect(getPost(flipped.id, null)?.body).toBe("Hinweis der Moderation !");
    const zalgo = must(createThinkle({ authorId: helene.id, kind: "text", body: `Z${"\u0335".repeat(3000)}` }));
    expect(Array.from(getPost(zalgo.id, null)!.body).length).toBeLessThanOrEqual(7);
    const started = performance.now();
    expect(createThinkle({ authorId: helene.id, kind: "text", body: `${" ".repeat(200_000)}x` })).toMatchObject({ ok: false });
    expect(createThinkle({ authorId: helene.id, kind: "audio", body: "ä".repeat(1_000_000), mediaId: makeMedia(helene.id) })).toMatchObject({ ok: false });
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("erstellt eine Thinkle mit Themen", () => {
    first = must(
      createThinkle({
        authorId: helene.id,
        kind: "text",
        body: "Eine Antwort, die nichts kostet,\r\nist noch kein Wissen.   \n\n\n\nWissen fängt dort an.",
        topicIds: [topicId("technik-ki"), topicId("erkenntnis")],
      }),
    ).id;
    const post = getPost(first, null)!;
    expect(post.body).toBe("Eine Antwort, die nichts kostet,\nist noch kein Wissen.\n\nWissen fängt dort an.");
    expect(post.topics.map((topic) => topic.slug)).toEqual(["technik-ki", "erkenntnis"]);
    expect(post).toMatchObject({ kind: "text", isReply: false, resonanceCount: 0, replyCount: 0, href: `/t/${first}` });
    expect(post.author).toMatchObject({ username: "helene", displayName: "Helene" });
    expect(post.viewer).toEqual({ resonated: false, bookmarked: false, isAuthor: false });
    expect(getPost(first, helene)!.viewer.isAuthor).toBe(true);
  });

  it("führt Antworten als Gespräch und benachrichtigt", () => {
    reply = must(createThinkle({ authorId: tariq.id, kind: "text", body: "Und wer zahlt den Preis?", replyToId: first, topicIds: [topicId("zeit")] })).id;
    nested = must(createThinkle({ authorId: helene.id, kind: "text", body: "Wer den Satz sagt.", replyToId: reply })).id;

    const replyPost = getPost(reply, null)!;
    expect(replyPost).toMatchObject({ isReply: true, replyToId: first, rootId: first });
    // Antworten übernehmen die Themen des Gesprächs, nicht die mitgeschickten.
    expect(replyPost.topics.map((topic) => topic.slug)).toEqual(["technik-ki", "erkenntnis"]);
    expect(getPost(nested, null)).toMatchObject({ replyToId: reply, rootId: first });

    const thread = getThread(nested, null)!;
    expect(thread.ancestors.map((post) => post.id)).toEqual([first, reply]);
    expect(thread.parentRemoved).toBe(false);
    expect(getThread(first, null)!.replies.map((post) => post.id)).toEqual([reply]);
    expect(getPost(first, null)!.replyCount).toBe(1);

    expect(unreadNotificationCount(helene.id)).toBe(1);
    expect(listNotifications(helene.id)[0]).toMatchObject({ type: "reply", postId: reply, actor: { username: "tariq" } });
    // Eigene Antworten auf eigene Beiträge melden nichts; Tariq erfährt von Helenes Antwort.
    expect(listNotifications(tariq.id)[0]).toMatchObject({ type: "reply", postId: nested });
  });

  it("zeigt in Strömen nur Gesprächsanfänge", () => {
    const page = listStream({ tab: "neu", viewer: null });
    expect(page.posts.every((post) => !post.isReply)).toBe(true);
    expect(page.posts.map((post) => post.id)).toContain(first);
    expect(page.posts.map((post) => post.id)).not.toContain(reply);
    expect(listByAuthor({ authorId: tariq.id, tab: "antworten", viewer: null }).posts.map((post) => post.id)).toEqual([reply]);
    expect(listByAuthor({ authorId: tariq.id, tab: "thinkles", viewer: null }).posts).toEqual([]);
    expect(listByTopic({ topicId: topicId("erkenntnis"), sort: "neu", viewer: null }).posts.map((post) => post.id)).toEqual([first]);
    expect(getTopicBySlug("erkenntnis", null)).toMatchObject({ postCount: 1, recentCount: 1 });
    expect(relatedTopics(topicId("erkenntnis"))[0]).toMatchObject({ slug: "technik-ki" });
  });

  it("blättert ohne Lücken und Doppelte", () => {
    for (let index = 0; index < 7; index++) {
      must(createThinkle({ authorId: emil.id, kind: "text", body: `Gedanke ${index}`, publishedAt: Date.now() + index }));
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = listStream({ tab: "neu", viewer: null, limit: 3, cursor });
      seen.push(...page.posts.map((post) => post.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toContain(first);
    expect(seen.length).toBe(listStream({ tab: "neu", viewer: null, limit: 50 }).posts.length);
  });

  it("zählt Resonanz, einmal pro Person, nie für Eigenes", () => {
    expect(setResonance(helene.id, first)).toMatchObject({ ok: false });
    expect(must(setResonance(tariq.id, first))).toMatchObject({ resonated: true, count: 1 });
    expect(must(setResonance(tariq.id, first, true))).toMatchObject({ resonated: true, count: 1 });
    expect(must(setResonance(emil.id, first))).toMatchObject({ resonated: true, count: 2 });
    expect(must(setResonance(tariq.id, first))).toMatchObject({ resonated: false, count: 1 });
    must(setResonance(tariq.id, first));
    expect(getPost(first, tariq)!).toMatchObject({ resonanceCount: 2, viewer: { resonated: true } });
    // Geben, zurücknehmen, wieder geben: eine einzige Mitteilung pro Person.
    expect(listNotifications(helene.id).filter((entry) => entry.type === "resonance")).toHaveLength(2);
    expect(listStream({ tab: "resonanz", viewer: null }).posts[0]!.id).toBe(first);
  });

  it("führt die Bibliothek", () => {
    expect(must(setBookmark(tariq.id, first)).bookmarked).toBe(true);
    expect(must(setBookmark(tariq.id, reply, true)).bookmarked).toBe(true);
    expect(setBookmark(tariq.id, "gibt-es-nicht")).toMatchObject({ ok: false });
    expect(listBookmarks({ viewer: tariq }).posts.map((post) => post.id).sort()).toEqual([first, reply].sort());
    expect(must(setBookmark(tariq.id, reply)).bookmarked).toBe(false);
    expect(listBookmarks({ viewer: tariq }).posts.map((post) => post.id)).toEqual([first]);
  });

  it("zeigt „Für dich“ nach gefolgten Köpfen und Themen", () => {
    expect(listStream({ tab: "fuer-dich", viewer: null }).posts).toEqual([]);
    expect(listStream({ tab: "fuer-dich", viewer: emil }).posts).toEqual([]);
    must(setFollow(emil.id, helene.id));
    const forEmil = listStream({ tab: "fuer-dich", viewer: emil, limit: 50 }).posts;
    expect(forEmil.length).toBeGreaterThan(0);
    expect(forEmil.every((post) => post.author.username === "helene")).toBe(true);
    must(setTopicFollow(tariq.id, topicId("erkenntnis")));
    expect(listStream({ tab: "fuer-dich", viewer: tariq }).posts.map((post) => post.id)).toEqual([first]);
  });

  it("findet Beiträge über die Volltextsuche", () => {
    const hits = getSqlite().prepare("SELECT post_id FROM posts_fts WHERE posts_fts MATCH ?").all("wissen") as Array<{ post_id: string }>;
    expect(hits.map((hit) => hit.post_id)).toContain(first);
    const byAuthor = getSqlite().prepare("SELECT count(*) AS total FROM posts_fts WHERE posts_fts MATCH ?").get("author:tariq") as { total: number };
    expect(byAuthor.total).toBe(1);
  });

  it("blendet aus, ohne zu löschen, und nur für andere", () => {
    must(hidePost(reply, "Verstoß gegen die Richtlinien"));
    expect(getPost(reply, null)).toBeNull();
    expect(getPost(reply, emil)).toBeNull();
    expect(getPost(reply, tariq)).toMatchObject({ status: "hidden", hiddenReason: "Verstoß gegen die Richtlinien" });
    expect(getPost(reply, admin)).not.toBeNull();
    expect(getPost(first, null)!.replyCount).toBe(0);
    expect(listNotifications(tariq.id).some((entry) => entry.type === "hidden" && entry.postId === reply)).toBe(true);
    expect(createThinkle({ authorId: emil.id, kind: "text", body: "Antwort ins Leere", replyToId: reply })).toMatchObject({ ok: false });
    must(unhidePost(reply));
    expect(getPost(reply, null)).not.toBeNull();
  });

  it("löscht Beiträge, lässt Antworten stehen", async () => {
    expect(await deletePost(reply, emil)).toMatchObject({ ok: false });
    expect(await deletePost(reply, tariq)).toMatchObject({ ok: true });
    expect(getPost(reply, tariq)).toBeNull();
    const orphan = getThread(nested, null)!;
    expect(orphan.post).toMatchObject({ isReply: true, replyToId: null, rootId: first });
    expect(orphan.parentRemoved).toBe(true);
    expect(orphan.ancestors).toEqual([]);
    expect(orphan.root?.id).toBe(first);
    expect(await deletePost(first, admin)).toMatchObject({ ok: true });
    expect(db.select().from(schema.resonances).where(eq(schema.resonances.postId, first)).all()).toEqual([]);
    const left = getSqlite().prepare("SELECT count(*) AS total FROM posts_fts WHERE post_id = ?").get(first) as { total: number };
    expect(left.total).toBe(0);
  });
});

describe("Köpfe", () => {
  it("zeigt Profile mit Zahlen und Beziehung", () => {
    const profile = getProfile("Helene", emil.id)!;
    expect(profile).toMatchObject({ username: "helene", followerCount: 1, viewer: { isSelf: false, follows: true, followedBy: false } });
    expect(profile.thinkleCount).toBeGreaterThan(0);
    expect(getProfile("helene", helene.id)!.viewer.isSelf).toBe(true);
    expect(getProfile("niemand", null)).toBeNull();
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, admin.id)).run();
    expect(getProfile("leitung", null)).toBeNull();
  });

  it("folgt und entfolgt mit Mitteilung", () => {
    expect(setFollow(emil.id, emil.id)).toMatchObject({ ok: false });
    expect(must(setFollow(tariq.id, helene.id))).toMatchObject({ following: true, followerCount: 2 });
    expect(must(setFollow(tariq.id, helene.id))).toMatchObject({ following: false, followerCount: 1 });
    expect(listNotifications(helene.id).filter((entry) => entry.type === "follow").map((entry) => entry.actor?.username).sort()).toEqual(["emil", "tariq"]);
  });

  it("listet und empfiehlt Köpfe", () => {
    const people = listPeople({ viewerId: emil.id, sort: "folgende" });
    expect(people[0]).toMatchObject({ username: "helene", viewerFollows: true });
    expect(people.some((person) => person.username === "leitung")).toBe(false);
    const forTariq = suggestPeople(tariq.id, 3).map((person) => person.username);
    expect(forTariq).not.toContain("tariq");
    expect(forTariq).toContain("helene");
    expect(suggestPeople(emil.id, 3).map((person) => person.username)).not.toContain("helene");
    expect(suggestPeople(null, 2).length).toBeGreaterThan(0);
  });
});
