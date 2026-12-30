import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as avatarRoute } from "@/app/api/avatar/[userId]/route";

import { forgetAllPosts, forgetPost, keepLoadedPosts, recallPosts, rememberPosts } from "@/components/post/post-list-memory";
import { forgetAllToggles, knownToggle, learnToggle, readToggle, rememberToggle, seenAt, subscribeToggles, toggleEpoch } from "@/components/social/toggle-memory";
import { db, getSqlite, schema } from "@/db";
import { setEssayFeatured } from "@/server/essays/mutations";
import { reinstateAccount, suspendAccount } from "@/server/moderation";
import { listNotifications, unreadNotificationCount } from "@/server/notifications";
import { getProfile, listFollowers, listPeople, setAvatar, setFollow, suggestPeople } from "@/server/people";
import { createThinkle, deletePost, hidePost, setBookmark, setResonance, unhidePost } from "@/server/posts/mutations";
import { getFeaturedEssay, getPost, getThread, listBookmarks, listByAuthor, listByTopic, listOwnRecent, listReplies, listStream, withOwnFirst } from "@/server/posts/queries";
import { searchPeople } from "@/server/search/query";
import { SHARED_TTL_MS, forgetShared, remember, setSharedMemory } from "@/server/shared-memory";
import { getTopicBySlug, listTopicRefs, listTopics, mostActiveInTopic, relatedTopics, replaceTopicFollows, setTopicFollow, suggestTopicIds } from "@/server/topics";

import { makeMedia, makeUser } from "../helpers/factories";

// Die Profilbild-Route fragt bei einem gesperrten Konto, wer schaut: hier immer ein Gast.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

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
    for (const invisible of ["\u3164", "\u3164\u3164", "\u200b\u2060", "\u2800 \u00ad", "\u202e\u202c", "\u200d", "\ufe0f\u0301", "\uffa0\u115f\u1160\u180e", "\ufff0", "\u{e0000}", "\u{e0080} \ufff8", "\ufdd0"]) {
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
    // Ketten, die als ein einziges Zeichen zählen: gespeichert wird nur ihr Anfang – nicht 9 999 Zeichen in einer Zeile, die nicht umbricht.
    for (const chain of ["\u1100".repeat(9999), "x" + "\u{1f3fb}".repeat(4999), Array<string>(3333).fill("\u{1f600}").join("\u200d"), "q" + ("\u0301".repeat(6) + "\u200d").repeat(1400) + "a"]) {
      const stored = getPost(must(createThinkle({ authorId: helene.id, kind: "text", body: chain })).id, null)!.body;
      expect(stored.length).toBeLessThanOrEqual(30);
    }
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

/**
 * Was öffentlich nicht zu sehen ist, wird auch nicht gezählt: Jede Zahl gehört zu einer Liste und
 * muss dasselbe zeigen wie sie – auch nachdem ein Konto gesperrt oder ein Beitrag ausgeblendet wurde.
 */
describe("Zahlen folgen den Listen", () => {
  let nora: Person, bert: Person, carl: Person, dora: Person;
  let root: string;
  let bertReply: string;
  let carlReply: string;
  const suspend = (person: Person) => db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, person.id)).run();

  /** Vergleicht jede Zahl rund um Noras Beitrag und Profil mit der Liste, zu der sie gehört. */
  function expectCountsMatchLists() {
    const religion = topicId("religion");
    const listed = listByTopic({ topicId: religion, sort: "neu", viewer: null, limit: 50 }).posts;
    const topic = getTopicBySlug("religion", null)!;
    expect(topic.postCount).toBe(listed.length);
    expect(topic.recentCount).toBe(listed.length);

    const thread = getThread(root, null)!;
    expect(thread.post.replyCount).toBe(thread.replies.length);
    expect(listByTopic({ topicId: religion, sort: "neu", viewer: null }).posts.find((post) => post.id === root)!.replyCount).toBe(thread.replies.length);

    const followers = listFollowers(nora.id, null).people;
    expect(getProfile("nora", null)!.followerCount).toBe(followers.length);
    expect(listPeople({ viewerId: null, limit: 60 }).find((person) => person.id === nora.id)!.followerCount).toBe(followers.length);
    expect(searchPeople("nora", null)[0]!.followerCount).toBe(followers.length);

    const notes = listNotifications(nora.id);
    expect(unreadNotificationCount(nora.id)).toBe(notes.filter((note) => !note.read).length);
    return { listed, thread, followers, notes, topic };
  }

  beforeAll(() => {
    nora = makeUser("nora");
    bert = makeUser("bert");
    carl = makeUser("carl");
    dora = makeUser("dora");
    const religion = topicId("religion");
    root = must(createThinkle({ authorId: nora.id, kind: "text", body: "Glaube ist Vertrauen ohne Beleg.", topicIds: [religion] })).id;
    must(createThinkle({ authorId: bert.id, kind: "text", body: "Werbung: jetzt zugreifen.", topicIds: [religion] }));
    bertReply = must(createThinkle({ authorId: bert.id, kind: "text", body: "Klick hier.", replyToId: root })).id;
    carlReply = must(createThinkle({ authorId: carl.id, kind: "text", body: "Vertrauen braucht Gründe.", replyToId: root })).id;
    must(setFollow(bert.id, nora.id, true));
    must(setFollow(carl.id, nora.id, true));
    must(setResonance(bert.id, root, true));
    must(setTopicFollow(bert.id, religion, true));
    must(setTopicFollow(carl.id, religion, true));
  });

  it("stimmen vor einer Sperre", () => {
    const { listed, thread, followers, notes, topic } = expectCountsMatchLists();
    expect(listed).toHaveLength(2);
    expect(thread.replies).toHaveLength(2);
    expect(followers).toHaveLength(2);
    expect(topic.followerCount).toBe(2);
    // Antwort, Folgen und Resonanz von Bert; Antwort und Folgen von Carl.
    expect(notes).toHaveLength(5);
  });

  it("stimmen nach der Sperre eines Kontos: Beiträge, Antworten, Folgende und Mitteilungen", () => {
    suspend(bert);
    const { listed, thread, followers, notes, topic } = expectCountsMatchLists();
    expect(listed.map((post) => post.id)).toEqual([root]);
    expect(thread.replies.map((post) => post.id)).toEqual([carlReply]);
    expect(followers.map((person) => person.username)).toEqual(["carl"]);
    expect(topic.followerCount).toBe(1);
    expect(mostActiveInTopic(topicId("religion")).map((person) => person.username)).not.toContain("bert");

    // Nichts führt mehr zu Berts Profil oder zu seiner Antwort.
    expect(notes.every((note) => note.actor?.username !== "bert")).toBe(true);
    expect(notes.some((note) => note.postId === bertReply)).toBe(false);
    expect(notes.map((note) => `${note.type}:${note.actor?.username}`).sort()).toEqual(["follow:carl", "reply:carl"]);
    expect(unreadNotificationCount(nora.id)).toBe(2);

    // „Folgen“ meldet dieselbe Zahl, die das Profil zeigt.
    expect(must(setFollow(dora.id, nora.id, true)).followerCount).toBe(2);
    expect(listFollowers(nora.id, null).people).toHaveLength(2);
    expect(must(setFollow(dora.id, nora.id, false)).followerCount).toBe(1);
  });

  it("lassen eine Mitteilung weg, deren Beitrag nicht mehr zu sehen ist – außer es ist der eigene", () => {
    must(hidePost(carlReply, "Verstoß gegen die Richtlinien"));
    expect(listNotifications(nora.id).some((note) => note.postId === carlReply)).toBe(false);
    // Es bleiben die beiden „folgt dir jetzt“ (Carl und, aus dem Test davor, Dora).
    expect(unreadNotificationCount(nora.id)).toBe(2);
    // Carl erfährt, dass sein Beitrag ausgeblendet wurde, obwohl der Beitrag gerade nicht öffentlich ist.
    const forCarl = listNotifications(carl.id);
    expect(forCarl.filter((note) => note.type === "hidden" && note.postId === carlReply)).toHaveLength(1);
    expect(unreadNotificationCount(carl.id)).toBe(forCarl.filter((note) => !note.read).length);

    // Auch Resonanz auf den eigenen, inzwischen ausgeblendeten Beitrag bleibt für Nora stehen.
    must(setResonance(carl.id, root, true));
    must(hidePost(root, "Verstoß gegen die Richtlinien"));
    const forNora = listNotifications(nora.id);
    expect(forNora.map((note) => note.type).sort()).toEqual(["follow", "follow", "hidden", "resonance"]);
    expect(unreadNotificationCount(nora.id)).toBe(4);
    must(unhidePost(root));
    must(unhidePost(carlReply));
  });

  it("liefern das Profilbild eines gesperrten Kontos nicht mehr aus", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    setAvatar(carl.id, png, "image/png");
    setAvatar(bert.id, png, "image/png");
    const get = (person: Person) => avatarRoute(new Request(`http://thinkle.example/api/avatar/${person.id}?v=1`), { params: Promise.resolve({ userId: person.id }) });

    const shown = await get(carl);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/png");

    const gone = await get(bert);
    expect(gone.status).toBe(404);
    expect(gone.headers.get("cache-control")).toBe("no-store");
    expect((await gone.arrayBuffer()).byteLength).toBe(0);
  });
});

describe("Antwort auf etwas, das nicht mehr zu sehen ist", () => {
  it("nennt die Lücke, ohne Grund und ohne Namen", () => {
    const asker = makeUser("frager");
    const answerer = makeUser("antworter");
    const question = must(createThinkle({ authorId: asker.id, kind: "text", body: "Eine Behauptung, die später ausgeblendet wird." })).id;
    const answer = must(createThinkle({ authorId: answerer.id, kind: "text", body: "Das sehe ich anders.", replyToId: question })).id;
    const deeper = must(createThinkle({ authorId: asker.id, kind: "text", body: "Warum?", replyToId: answer })).id;

    expect(getThread(answer, null)).toMatchObject({ parentRemoved: false, parentHidden: false });

    must(hidePost(question, "Verstoß gegen die Richtlinien"));
    const thread = getThread(answer, null)!;
    expect(thread).toMatchObject({ parentRemoved: false, parentHidden: true, ancestors: [], root: null });
    // Auch eine Stufe tiefer endet der Weg an der Lücke, nicht ohne Hinweis.
    expect(getThread(deeper, null)).toMatchObject({ parentHidden: true, root: null, ancestors: [{ id: answer }] });
    // Wer den Beitrag noch sehen darf (die Verfasserin selbst), sieht den Weg ganz.
    expect(getThread(answer, asker)).toMatchObject({ parentHidden: false, ancestors: [{ id: question }] });

    // Dasselbe, wenn das Konto dahinter gesperrt ist.
    must(unhidePost(question));
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, asker.id)).run();
    expect(getThread(answer, null)).toMatchObject({ parentRemoved: false, parentHidden: true, ancestors: [] });
  });
});

describe("Blättern nach Resonanz und in der Bibliothek", () => {
  it("zeigt nichts doppelt, wenn ein Beitrag zwischen zwei Seiten Resonanz gewinnt", () => {
    const writer = makeUser("vielschreiber");
    const fans = Array.from({ length: 7 }, (_, index) => makeUser(`fan${index}`));
    const topic = topicId("metaphysik");
    const now = Date.now();
    // Sechs Beiträge mit 6, 5, 4, 3, 2 und 1 Resonanz.
    const ranked = Array.from({ length: 6 }, (_, index) => {
      const id = must(createThinkle({ authorId: writer.id, kind: "text", body: `Rang ${index + 1}`, topicIds: [topic], publishedAt: now - index * 1000 })).id;
      fans.slice(0, 6 - index).forEach((fan) => must(setResonance(fan.id, id, true)));
      return id;
    });
    const load = (cursor?: string | null) => listByTopic({ topicId: topic, sort: "resonanz", viewer: null, limit: 3, cursor });

    const first = load();
    expect(first.posts.map((post) => post.id)).toEqual(ranked.slice(0, 3));
    expect(first.nextCursor).not.toBeNull();

    // Der fünfte Beitrag (2 Resonanz) bekommt fünf weitere und rückt damit auf den ersten Platz.
    fans.slice(2, 7).forEach((fan) => must(setResonance(fan.id, ranked[4]!, true)));
    expect(getPost(ranked[4]!, null)!.resonanceCount).toBe(7);

    const second = load(first.nextCursor);
    const shown = [...first.posts, ...second.posts].map((post) => post.id);
    expect(new Set(shown).size).toBe(shown.length);
    // Nach Platz drei geht es mit dem weiter, was jetzt danach kommt: Rang 4 und Rang 6.
    expect(second.posts.map((post) => post.id)).toEqual([ranked[3], ranked[5]]);
    expect(second.nextCursor).toBeNull();

    // Auch im Strom „Resonanz“ kommt beim Durchblättern nichts zweimal.
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = listStream({ tab: "resonanz", viewer: null, limit: 4, cursor });
      seen.push(...page.posts.map((post) => post.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(listStream({ tab: "resonanz", viewer: null, limit: 50 }).posts.length);
  });

  it("verliert in der Bibliothek nichts, wenn zwei Einträge dieselbe Millisekunde tragen", () => {
    const reader = makeUser("leserin");
    const writer = makeUser("quelle");
    const ids = Array.from({ length: 5 }, (_, index) => must(createThinkle({ authorId: writer.id, kind: "text", body: `Merken ${index}` })).id);
    const at = Date.now();
    ids.forEach((postId, index) => db.insert(schema.bookmarks).values({ userId: reader.id, postId, createdAt: index < 4 ? at : at - 1 }).run());

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = listBookmarks({ viewer: reader, limit: 2, cursor });
      seen.push(...page.posts.map((post) => post.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect([...seen].sort()).toEqual([...ids].sort());
    expect(seen[seen.length - 1]).toBe(ids[4]);
  });
});

describe("Denkraum nach dem Teilen: Eigenes steht vorn", () => {
  const HOUR = 60 * 60 * 1000;

  it("lädt nur eigene, öffentliche Beiträge der obersten Ebene aus den letzten 24 Stunden", () => {
    const me = makeUser("frischgeteilt");
    const other = makeUser("nachbarin");
    const now = Date.now();
    const yesterday = must(createThinkle({ authorId: me.id, kind: "text", body: "Von vorgestern", publishedAt: now - 25 * HOUR })).id;
    const morning = must(createThinkle({ authorId: me.id, kind: "text", body: "Von heute früh", publishedAt: now - 5 * HOUR })).id;
    const fresh = must(createThinkle({ authorId: me.id, kind: "text", body: "Gerade geteilt", publishedAt: now - 1000 })).id;
    const foreign = must(createThinkle({ authorId: other.id, kind: "text", body: "Von nebenan", publishedAt: now - 500 })).id;
    const answer = must(createThinkle({ authorId: me.id, kind: "text", body: "Eine Antwort", replyToId: foreign })).id;
    const hidden = must(createThinkle({ authorId: me.id, kind: "text", body: "Ausgeblendet", publishedAt: now - 2000 })).id;
    must(hidePost(hidden, "Verstoß gegen die Richtlinien"));

    const mine = listOwnRecent({ viewer: me });
    expect(mine.map((post) => post.id)).toEqual([fresh, morning]);
    expect(mine.every((post) => post.viewer.isAuthor)).toBe(true);
    for (const absent of [yesterday, foreign, answer, hidden]) expect(mine.map((post) => post.id)).not.toContain(absent);
    expect(listOwnRecent({ viewer: other }).map((post) => post.id)).toEqual([foreign]);
    // Wer viel teilt, füllt den Anfang des Stroms trotzdem nicht allein.
    for (let index = 0; index < 8; index += 1) must(createThinkle({ authorId: me.id, kind: "text", body: `Noch einer ${index}`, publishedAt: now - 100 + index }));
    expect(listOwnRecent({ viewer: me })).toHaveLength(5);
    expect(listOwnRecent({ viewer: me })[0]!.body).toBe("Noch einer 7");
  });

  it("stellt Eigenes voran, ohne etwas doppelt zu zeigen – „Für dich“ selbst bleibt ohne Eigenes", () => {
    const me = makeUser("teilerin");
    const friend = makeUser("freundin");
    must(setFollow(me.id, friend.id));
    const now = Date.now();
    const theirs = Array.from({ length: 3 }, (_, index) => must(createThinkle({ authorId: friend.id, kind: "text", body: `Von der Freundin ${index}`, publishedAt: now - 10_000 - index })).id);
    const own = must(createThinkle({ authorId: me.id, kind: "text", body: "Mein neuer Gedanke" })).id;

    const forMe = listStream({ tab: "fuer-dich", viewer: me, limit: 2 });
    expect(forMe.posts.map((post) => post.id)).toEqual(theirs.slice(0, 2));
    const shown = withOwnFirst(forMe, listOwnRecent({ viewer: me }));
    expect(shown.posts.map((post) => post.id)).toEqual([own, ...theirs.slice(0, 2)]);
    expect(shown.nextCursor).toBe(forMe.nextCursor);
    // „Mehr laden“ geht mit dem Cursor der Auswahl weiter und bringt das Vorangestellte nicht noch einmal.
    const next = listStream({ tab: "fuer-dich", viewer: me, limit: 2, cursor: shown.nextCursor });
    expect(next.posts.map((post) => post.id)).toEqual([theirs[2]]);

    // Steht der eigene Beitrag ohnehin in der Auswahl (Ersatz „Resonanz“, Reiter „Neu“), erscheint er nur vorn.
    const newest = listStream({ tab: "neu", viewer: me, limit: 4 });
    expect(newest.posts.map((post) => post.id)).toContain(own);
    const merged = withOwnFirst(newest, listOwnRecent({ viewer: me })).posts.map((post) => post.id);
    expect(merged[0]).toBe(own);
    expect(merged.filter((id) => id === own)).toHaveLength(1);
    expect(merged).toHaveLength(newest.posts.length);
    // Ohne Eigenes bleibt die Auswahl, wie sie ist.
    expect(withOwnFirst(forMe, [])).toBe(forMe);
  });
});

describe("Gedächtnis der Listen: Mehr laden, Beitrag öffnen, zurück", () => {
  const KEY = "/?tab=neu";
  let pages: ReturnType<typeof listStream>[];

  beforeAll(() => {
    const writer = makeUser("stromschreiber");
    for (let index = 0; index < 7; index += 1) must(createThinkle({ authorId: writer.id, kind: "text", body: `Strom ${index}`, publishedAt: Date.now() + 60_000 + index }));
    const first = listStream({ tab: "neu", viewer: null, limit: 3 });
    const second = listStream({ tab: "neu", viewer: null, limit: 3, cursor: first.nextCursor });
    pages = [first, second];
    expect(second.nextCursor).not.toBeNull();
  });

  afterEach(() => {
    forgetAllPosts();
    vi.unstubAllGlobals();
  });

  /** Im Browser: das Gedächtnis lebt im Arbeitsspeicher der Seite. */
  const inBrowser = () => vi.stubGlobal("window", {});

  it("gibt die nachgeladenen Seiten zurück, wenn die erste Seite noch dieselbe ist", () => {
    inBrowser();
    const [first, second] = pages as [ReturnType<typeof listStream>, ReturnType<typeof listStream>];
    expect(recallPosts(KEY, first)).toBeNull();
    rememberPosts(KEY, [...first.posts, ...second.posts], second.nextCursor);

    // Zurück auf der Seite: der Server liefert die erste Seite neu (andere Objekte, dieselben Beiträge).
    const again = listStream({ tab: "neu", viewer: null, limit: 3 });
    const back = recallPosts(KEY, again)!;
    expect(back.posts.map((post) => post.id)).toEqual([...first.posts, ...second.posts].map((post) => post.id));
    expect(back.nextCursor).toBe(second.nextCursor);
    // Die erste Seite kommt frisch vom Server, nur der Rest aus dem Gedächtnis.
    again.posts.forEach((post, index) => expect(back.posts[index]).toBe(post));
    expect(back.posts[3]).toBe(second.posts[0]);
  });

  it("vergisst alles bei einer anderen ersten Seite, einer anderen Liste oder einem anderen Konto", () => {
    inBrowser();
    const [first, second] = pages as [ReturnType<typeof listStream>, ReturnType<typeof listStream>];
    const all = [...first.posts, ...second.posts];
    rememberPosts(KEY, all, second.nextCursor);
    // Ein neuer Beitrag steht vorn, einer wurde gelöscht, die Reihenfolge ist eine andere: nichts wird zusammengeführt.
    expect(recallPosts(KEY, { posts: [second.posts[0]!, ...first.posts], nextCursor: first.nextCursor })).toBeNull();
    expect(recallPosts(KEY, { posts: first.posts.slice(1), nextCursor: first.nextCursor })).toBeNull();
    expect(recallPosts(KEY, { posts: [...first.posts].reverse(), nextCursor: first.nextCursor })).toBeNull();
    expect(recallPosts(KEY, { posts: [], nextCursor: null })).toBeNull();
    // Anderer Reiter, andere Liste.
    expect(recallPosts("/?tab=resonanz", first)).toBeNull();
    // Wurde nichts nachgeladen, gibt es nichts zurückzugeben.
    rememberPosts("/themen/zeit", first.posts, first.nextCursor);
    expect(recallPosts("/themen/zeit", first)).toBeNull();
    // Nach einer halben Stunde beginnt die Liste von vorn.
    expect(recallPosts(KEY, first, Date.now() + 29 * 60_000)).not.toBeNull();
    expect(recallPosts(KEY, first, Date.now() + 31 * 60_000)).toBeNull();
    // Die Rückkehr selbst verlängert die Frist nicht: die Liste wird dabei nur noch einmal gemerkt.
    const back = recallPosts(KEY, first, Date.now() + 20 * 60_000)!;
    rememberPosts(KEY, back.posts, back.nextCursor, Date.now() + 20 * 60_000);
    expect(recallPosts(KEY, first, Date.now() + 31 * 60_000)).toBeNull();
    // Kontowechsel: die Karten tragen, was die vorige Person gesehen hat (Resonanz, Bibliothek).
    forgetAllPosts();
    expect(recallPosts(KEY, first)).toBeNull();
  });

  it("merkt sich nur eine Handvoll Listen", () => {
    inBrowser();
    const [first, second] = pages as [ReturnType<typeof listStream>, ReturnType<typeof listStream>];
    const all = [...first.posts, ...second.posts];
    for (let index = 0; index < 9; index += 1) rememberPosts(`/themen/thema-${index}`, all, null);
    expect(recallPosts("/themen/thema-0", first)).toBeNull();
    expect(recallPosts("/themen/thema-8", first)).not.toBeNull();
    expect(Array.from({ length: 9 }, (_, index) => recallPosts(`/themen/thema-${index}`, first)).filter(Boolean).length).toBeLessThanOrEqual(6);
  });

  it("eine Liste, die am Ende wächst, behält Nachgeladenes, wenn die erste Seite neu vom Server kommt", () => {
    inBrowser();
    const [first, second] = pages as [ReturnType<typeof listStream>, ReturnType<typeof listStream>];
    const shown = [...first.posts, ...second.posts];
    const ids = (posts: { id: string }[] | null) => posts?.map((post) => post.id) ?? null;

    // Dieselbe erste Seite, frisch geladen (nach dem Senden einer Antwort): alles bleibt stehen.
    const again = listStream({ tab: "neu", viewer: null, limit: 3 });
    const kept = keepLoadedPosts(shown, second.nextCursor, again)!;
    expect(ids(kept.posts)).toEqual(ids(shown));
    again.posts.forEach((post, index) => expect(kept.posts[index]).toBe(post));
    // Es ging noch weiter: „Mehr laden“ setzt dort fort, wo es stand.
    expect(kept.nextCursor).toBe(second.nextCursor);
    // Nichts nachgeladen, eine andere erste Seite, eine leere Liste: die frische Seite gilt.
    expect(keepLoadedPosts(first.posts, first.nextCursor, again)).toBeNull();
    expect(keepLoadedPosts(shown, second.nextCursor, { posts: [second.posts[0]!, ...first.posts.slice(1)], nextCursor: "x" })).toBeNull();
    expect(keepLoadedPosts(shown, second.nextCursor, { posts: [], nextCursor: null })).toBeNull();

    // Ein Beitrag weiter hinten wurde auf dieser Seite gelöscht: er verschwindet, der Rest bleibt.
    forgetPost(second.posts[1]!.id);
    expect(ids(keepLoadedPosts(shown, second.nextCursor, again)?.posts ?? null)).toEqual(ids(shown.filter((post) => post.id !== second.posts[1]!.id)));
    // Einer aus der ersten Seite wurde gelöscht: die neue erste Seite rückt auf, Nachgeladenes bleibt.
    forgetPost(first.posts[0]!.id);
    const moved = { posts: [first.posts[1]!, first.posts[2]!, second.posts[0]!], nextCursor: "x" };
    expect(ids(keepLoadedPosts(shown, second.nextCursor, moved)?.posts ?? null)).toEqual(ids([first.posts[1]!, first.posts[2]!, second.posts[0]!, second.posts[2]!]));
    // Auch das Gedächtnis für „Zurück“ zeigt Gelöschtes nicht wieder.
    rememberPosts(KEY, shown, second.nextCursor);
    forgetPost(second.posts[2]!.id);
    expect(ids(recallPosts(KEY, { posts: first.posts, nextCursor: first.nextCursor })?.posts ?? null)).toEqual(ids([...first.posts, second.posts[0]!, second.posts[1]!]));
  });

  it("eine Liste, die am Ende wächst: kurze nehmen die frische Seite, ganz geladene bekommen wieder „Mehr laden“", () => {
    inBrowser();
    const author = makeUser("verlaufschreiber");
    const reader = makeUser("verlaufleserin");
    const start = must(createThinkle({ authorId: author.id, kind: "text", body: "Womit beginnt ein langes Gespräch?" })).id;
    const t0 = Date.now() + 120_000;
    const answer = (index: number, by = author) => must(createThinkle({ authorId: by.id, kind: "text", body: `Antwort ${index}`, replyToId: start, publishedAt: t0 + index })).id;
    for (let index = 0; index < 5; index += 1) answer(index);
    const page = (cursor?: string | null) => listReplies({ postId: start, viewer: { id: reader.id, isAdmin: false }, limit: 3, cursor });
    const ids = (posts: { id: string }[] | undefined) => posts?.map((post) => post.id);

    // Alle fünf geladen: Die Liste endet, „Mehr laden“ ist fort.
    const first = page();
    const rest = page(first.nextCursor);
    expect(rest.nextCursor).toBeNull();
    const shown = [...first.posts, ...rest.posts];

    // Jemand anderes antwortet, dann die Leserin selbst: Die erste Seite kommt neu vom Server.
    const fromOther = answer(5);
    const own = answer(6, reader);
    const kept = keepLoadedPosts(shown, null, page())!;
    // Nachgeladenes bleibt stehen – und es geht wieder weiter: hinter der letzten Karte, die zu sehen ist.
    expect(ids(kept.posts)).toEqual(ids(shown));
    expect(kept.nextCursor).not.toBeNull();
    const more = page(kept.nextCursor);
    expect(ids(more.posts)).toEqual([fromOther, own]);
    expect(more.nextCursor).toBeNull();

    // Ein kurzes Gespräch (alles auf der ersten Seite) nimmt immer die frische Liste: Was eine andere
    // Person inzwischen gelöscht hat, bleibt nicht stehen, obwohl hier mehr zu sehen war.
    const short = listReplies({ postId: start, viewer: null, limit: 20 });
    expect(short.nextCursor).toBeNull();
    expect(keepLoadedPosts([...short.posts, ...short.posts.slice(0, 1).map((post) => ({ ...post, id: "geloeschtvonanderen" }))], null, short)).toBeNull();
  });

  it("merkt sich auf dem Server nichts – dort teilen sich alle denselben Arbeitsspeicher", () => {
    const [first, second] = pages as [ReturnType<typeof listStream>, ReturnType<typeof listStream>];
    rememberPosts(KEY, [...first.posts, ...second.posts], second.nextCursor);
    inBrowser();
    expect(recallPosts(KEY, first)).toBeNull();
  });
});

describe("Gedächtnis der Umschalter: Resonanz geben, Beitrag öffnen, zurück", () => {
  const POST = "beitrag1";
  /** Ein Zeitpunkt nach allem, was andere Tests in dieser Datei schon gemerkt haben könnten. */
  let t0: number;

  beforeEach(() => {
    vi.stubGlobal("window", {});
    forgetAllToggles();
    t0 = Date.now() + 10_000;
  });

  afterEach(() => {
    forgetAllToggles();
    vi.unstubAllGlobals();
  });

  /** Daten, wie sie mit einer Seite vom Server kommen: ein Objekt je Antwort des Servers. */
  const fromServer = () => ({ id: POST });

  it("eine gemerkte Seite ist älter als die Bestätigung: es gilt, was der Server bestätigt hat", () => {
    const remembered = fromServer();
    const age = seenAt(remembered, t0);
    expect(knownToggle("resonance", POST, age)).toBeNull();

    rememberToggle("resonance", POST, { on: true, count: 8 }, toggleEpoch(), t0 + 1000);
    // Zurück auf die gemerkte Seite: dasselbe Objekt, derselbe Zeitpunkt wie beim ersten Mal.
    expect(seenAt(remembered, t0 + 5000)).toBe(age);
    expect(knownToggle("resonance", POST, seenAt(remembered, t0 + 5000))).toMatchObject({ on: true, count: 8 });
    // Je Art und Kennung getrennt.
    expect(knownToggle("bookmark", POST, age)).toBeNull();
    expect(knownToggle("resonance", "beitrag2", age)).toBeNull();
    expect(knownToggle("follow", POST, age)).toBeNull();
  });

  it("neu geladene Daten sind jünger: sie gelten – auch wenn der Stand inzwischen in einem anderen Tab geändert wurde", () => {
    rememberToggle("resonance", POST, { on: true, count: 8 }, toggleEpoch(), t0);
    const fresh = fromServer();
    expect(knownToggle("resonance", POST, seenAt(fresh, t0 + 1000))).toBeNull();
    // Selbst im selben Augenblick geladen: was später kam, trägt den größeren Zeitpunkt.
    rememberToggle("bookmark", POST, { on: true }, toggleEpoch(), t0 + 2000);
    expect(knownToggle("bookmark", POST, seenAt(fromServer(), t0 + 2000))).toBeNull();
    const early = seenAt(fromServer(), t0 + 3000);
    rememberToggle("topic", "thema1", { on: true }, toggleEpoch(), t0 + 3000);
    expect(knownToggle("topic", "thema1", early)).toMatchObject({ on: true, count: null });
  });

  it("widersprechen jüngere Daten dem Gemerkten, lernt das Gedächtnis: eine noch ältere gemerkte Seite zeigt nicht das Überholte", () => {
    const remembered = seenAt(fromServer(), t0);
    rememberToggle("resonance", POST, { on: true, count: 8 }, toggleEpoch(), t0 + 1000);
    // In einem anderen Tab zurückgenommen, zwei andere haben Resonanz gegeben; dann eine frische Seite.
    const fresh = seenAt(fromServer(), t0 + 2000);
    learnToggle("resonance", POST, fresh, { on: false, count: 9 });
    expect(knownToggle("resonance", POST, fresh)).toBeNull();
    expect(knownToggle("resonance", POST, remembered)).toMatchObject({ on: false, count: 9 });

    // Ältere Daten lehren nichts, gleiche auch nicht – und ohne Gemerktes wird nichts eingesammelt.
    const before = readToggle("resonance", POST);
    learnToggle("resonance", POST, remembered, { on: true, count: 3 });
    learnToggle("resonance", POST, seenAt(fromServer(), t0 + 3000), { on: false, count: 9 });
    learnToggle("resonance", POST, seenAt(fromServer(), t0 + 3000), { on: false });
    expect(readToggle("resonance", POST)).toBe(before);
    learnToggle("follow", "konto1", seenAt(fromServer(), t0 + 3000), { on: true });
    expect(readToggle("follow", "konto1")).toBeNull();
    // Ein Knopf ohne Zahl (Zeile in einer Liste) widerspricht nur dem Stand: Die Zahl geht um die eigene Stimme mit.
    learnToggle("resonance", POST, seenAt(fromServer(), t0 + 4000), { on: true });
    expect(readToggle("resonance", POST)).toMatchObject({ on: true, count: 10 });
    learnToggle("resonance", POST, seenAt(fromServer(), t0 + 5000), { on: false });
    expect(readToggle("resonance", POST)).toMatchObject({ on: false, count: 9 });
    // Wo nie eine Zahl gemerkt war (Bibliothek, Themen), bleibt sie unbekannt.
    rememberToggle("topic", "thema1", { on: true }, toggleEpoch(), t0 + 6000);
    learnToggle("topic", "thema1", seenAt(fromServer(), t0 + 7000), { on: false });
    expect(readToggle("topic", "thema1")).toMatchObject({ on: false, count: null });
  });

  it("zwei Karten desselben Beitrags: die zweite erfährt von der Bestätigung der ersten", () => {
    let calls = 0;
    const stop = subscribeToggles(() => {
      calls += 1;
    });
    rememberToggle("resonance", POST, { on: true, count: 8 }, toggleEpoch(), t0);
    expect(calls).toBe(1);
    const first = readToggle("resonance", POST);
    // Ohne Änderung bleibt es dasselbe Objekt (useSyncExternalStore vergleicht danach).
    expect(readToggle("resonance", POST)).toBe(first);
    rememberToggle("resonance", POST, { on: false, count: 7 }, toggleEpoch(), t0 + 10);
    expect(calls).toBe(2);
    expect(readToggle("resonance", POST)).toMatchObject({ on: false, count: 7 });
    expect(readToggle("resonance", POST)!.at).toBeGreaterThan(first!.at);
    stop();
    rememberToggle("resonance", POST, { on: true, count: 8 }, toggleEpoch(), t0 + 20);
    expect(calls).toBe(2);
  });

  it("gehört einem Konto: beim Wechsel ist es leer, und eine Antwort von vorher wird nicht mehr gemerkt", async () => {
    const asked = toggleEpoch();
    const remembered = fromServer();
    const age = seenAt(remembered, t0);
    rememberToggle("follow", "konto1", { on: true, count: 12 }, asked, t0 + 1000);
    let told = 0;
    const stop = subscribeToggles(() => {
      told += 1;
    });

    forgetAllToggles();
    expect(readToggle("follow", "konto1")).toBeNull();
    // Die Umschalter erfahren es gleich danach – nicht mitten im Zeichnen.
    expect(told).toBe(0);
    await Promise.resolve();
    expect(told).toBe(1);
    stop();

    // Die Anfrage des vorigen Kontos wird erst jetzt beantwortet.
    rememberToggle("follow", "konto1", { on: true, count: 12 }, asked, t0 + 2000);
    expect(readToggle("follow", "konto1")).toBeNull();
    // Das neue Konto merkt sich wieder etwas; das Objekt der vorigen Person zählt neu.
    rememberToggle("follow", "konto1", { on: false, count: 11 }, toggleEpoch(), t0 + 3000);
    expect(readToggle("follow", "konto1")).toMatchObject({ on: false, count: 11 });
    expect(seenAt(remembered, t0 + 4000)).toBeGreaterThan(age);
  });

  it("merkt sich auf dem Server nichts – dort teilen sich alle denselben Arbeitsspeicher", () => {
    vi.unstubAllGlobals();
    rememberToggle("resonance", POST, { on: true, count: 8 }, toggleEpoch(), t0);
    learnToggle("resonance", POST, t0 + 10, { on: true, count: 8 });
    expect(seenAt(fromServer(), t0)).toBe(0);
    vi.stubGlobal("window", {});
    expect(readToggle("resonance", POST)).toBeNull();
  });

  it("bleibt klein: über 1.000 Ständen fällt der älteste weg", () => {
    for (let index = 0; index < 1005; index += 1) rememberToggle("bookmark", `beitrag-${index}`, { on: true }, toggleEpoch(), t0 + index);
    expect(readToggle("bookmark", "beitrag-0")).toBeNull();
    expect(readToggle("bookmark", "beitrag-4")).toBeNull();
    expect(readToggle("bookmark", "beitrag-5")).not.toBeNull();
    expect(readToggle("bookmark", "beitrag-1004")).not.toBeNull();
    // Wer wieder umschaltet, rückt ans Ende der Reihe.
    rememberToggle("bookmark", "beitrag-5", { on: false }, toggleEpoch(), t0 + 2000);
    rememberToggle("bookmark", "beitrag-neu", { on: true }, toggleEpoch(), t0 + 2001);
    expect(readToggle("bookmark", "beitrag-5")).toMatchObject({ on: false });
    expect(readToggle("bookmark", "beitrag-6")).toBeNull();
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;

describe("Reihenfolge nach Resonanz: Zeitfenster", () => {
  it("zeigt, was im letzten Monat geschrieben wurde – Älteres erst, wenn der Monat keine Seite füllt", () => {
    const writer = makeUser("fenster");
    const fans = Array.from({ length: 5 }, (_, index) => makeUser(`hoerer${index}`));
    const topic = topicId("sprache");
    const now = Date.now();
    const post = (body: string, daysAgo: number, resonance: number) => {
      const id = must(createThinkle({ authorId: writer.id, kind: "text", body, topicIds: [topic], publishedAt: now - daysAgo * DAY_MS })).id;
      fans.slice(0, resonance).forEach((fan) => must(setResonance(fan.id, id, true)));
      return id;
    };
    // Zwei alte Beiträge mit viel Resonanz, drei neue mit wenig.
    const ancient = post("Vor über einem Jahr gesagt.", 400, 4);
    const old = post("Vor zwei Monaten gesagt.", 60, 5);
    const one = post("Gestern gesagt.", 1, 1);
    const two = post("Vorgestern gesagt.", 2, 2);
    const three = post("Vor drei Tagen gesagt.", 3, 0);
    const load = (limit: number, cursor?: string | null) => listByTopic({ topicId: topic, sort: "resonanz", viewer: null, limit, cursor });

    // Der Monat füllt eine Seite von drei: Älteres kommt nicht vor – auch nicht auf einer Folgeseite.
    const month = load(3);
    expect(month.posts.map((entry) => entry.id)).toEqual([two, one, three]);
    expect(month.nextCursor).toBeNull();
    // Geblättert wird innerhalb desselben Fensters, ohne Lücke und ohne Doppeltes.
    const firstHalf = load(2);
    expect(firstHalf.posts.map((entry) => entry.id)).toEqual([two, one]);
    expect(load(2, firstHalf.nextCursor).posts.map((entry) => entry.id)).toEqual([three, ...[]]);

    // Für eine Seite von vier reicht der Monat nicht: das Fenster wächst auf 90 Tage.
    expect(load(4).posts.map((entry) => entry.id)).toEqual([old, two, one, three]);
    // Auch das Jahr füllt keine Seite von fünf: dann gilt alles.
    expect(load(5).posts.map((entry) => entry.id)).toEqual([old, ancient, two, one, three]);

    // Im Strom ist im letzten Monat genug los: die beiden alten stehen trotz ihrer Resonanz nicht vorn.
    const stream = listStream({ tab: "resonanz", viewer: null, limit: 3 }).posts.map((entry) => entry.id);
    expect(stream).toHaveLength(3);
    expect(stream).not.toContain(old);
    expect(stream).not.toContain(ancient);
  });
});

describe("Köpfe: viele auf einmal, Vorschläge nach dem, was gerade geschrieben wird", () => {
  it("liefert alle Seiten der Übersicht in einem Zugriff und in fester Reihenfolge", () => {
    const before = listPeople({ viewerId: null, sort: "neu", limit: 201 }).length;
    const base = Date.now() + 1000;
    for (let index = 0; index < 70; index += 1) makeUser(`reihe${index}`, { createdAt: base + index });
    const prepare = vi.spyOn(getSqlite(), "prepare");
    const all = listPeople({ viewerId: null, sort: "neu", limit: 201 });
    // Zwei Abfragen: die Kennungen in Reihenfolge, dann die Zeilen dazu – gleich, wie viele Köpfe es sind.
    expect(prepare).toHaveBeenCalledTimes(2);
    prepare.mockRestore();
    expect(all).toHaveLength(before + 70);
    expect(all.slice(0, 70).map((person) => person.username)).toEqual(Array.from({ length: 70 }, (_, index) => `reihe${69 - index}`));
    // Die Zahlen jeder Zeile stimmen weiter: Folgende wie im Profil, Beiträge wie in der Datenbank.
    const nora = all.find((person) => person.username === "nora")!;
    const started = getSqlite().prepare("SELECT count(*) FROM posts WHERE author_id = ? AND status = 'published' AND is_reply = 0").pluck().get(nora.id);
    expect(started).toBeGreaterThan(0);
    expect(nora).toMatchObject({ followerCount: getProfile("nora", null)!.followerCount, postCount: started });
    // Mehr als alle Seiten der Übersicht und einer dazu gibt es nicht auf einmal.
    expect(listPeople({ viewerId: null, sort: "neu", limit: 5000 }).length).toBeLessThanOrEqual(201);
    expect(listPeople({ viewerId: null, sort: "neu", limit: 3, offset: 2 }).map((person) => person.username)).toEqual(["reihe67", "reihe66", "reihe65"]);
  });

  it("schlägt vor, wer in den letzten 30 Tagen zu den eigenen Themen Gespräche eröffnet hat", () => {
    const topic = topicId("aesthetik");
    const now = Date.now();
    const frueher = makeUser("frueher", { displayName: "Frieda Früher" });
    const heute = makeUser("heute", { displayName: "Hanno Heute" });
    const sucht = makeUser("sucht");
    const fans = Array.from({ length: 3 }, (_, index) => makeUser(`anhang${index}`));
    must(createThinkle({ authorId: frueher.id, kind: "text", body: "Schön war, was blieb.", topicIds: [topic], publishedAt: now - 45 * DAY_MS }));
    must(createThinkle({ authorId: heute.id, kind: "text", body: "Schön ist, was Zeit lässt.", topicIds: [topic], publishedAt: now - DAY_MS }));
    // Frieda hat mit Abstand die meisten Folgenden auf der Plattform.
    for (const fan of [...fans, helene, tariq, emil]) must(setFollow(fan.id, frueher.id, true));
    must(setTopicFollow(sucht.id, topic, true));

    // Gemeinsames Thema zählt nur aus dem letzten Monat: Hanno zuerst, obwohl Frieda mehr Folgende hat.
    expect(suggestPeople(sucht.id, 1).map((person) => person.username)).toEqual(["heute"]);
    // Reichen die Treffer nicht, füllen die Köpfe mit den meisten Folgenden auf – für Gäste von Anfang an.
    expect(suggestPeople(sucht.id, 2).map((person) => person.username)).toEqual(["heute", "frueher"]);
    expect(suggestPeople(null, 1).map((person) => person.username)).toEqual(["frueher"]);
    // Wem man schon folgt, wird nicht vorgeschlagen; sich selbst auch nicht.
    must(setFollow(sucht.id, heute.id, true));
    expect(suggestPeople(sucht.id, 3).map((person) => person.username)).not.toContain("heute");
    expect(suggestPeople(heute.id, 50).map((person) => person.username)).not.toContain("heute");
    // Die Zeile trägt die Zahlen des Profils.
    expect(suggestPeople(null, 1)[0]).toMatchObject({ followerCount: 6, postCount: 1, viewerFollows: false });
  });
});

/**
 * `remember()` hält für alle gleiche Ergebnisse kurz im Arbeitsspeicher des Servers. In Tests ist
 * es aus (sie schreiben auch direkt in die Datenbank); hier wird es eigens eingeschaltet.
 */
describe("Kurzes Gedächtnis des Servers", () => {
  afterEach(() => {
    setSharedMemory(false);
    vi.restoreAllMocks();
  });

  /** Schreibt an allen Fachfunktionen vorbei – so wie es sonst nur ein Test oder ein Skript tut. */
  const rawStatus = (table: "posts" | "users", id: string, status: string) => getSqlite().prepare(`UPDATE ${table} SET status = ? WHERE id = ?`).run(status, id);

  it("ist in Tests aus; eingeschaltet gilt ein Wert, bis er abläuft oder vergessen wird", () => {
    let calls = 0;
    const compute = () => ++calls;
    expect(remember("probe", compute)).toBe(1);
    expect(remember("probe", compute)).toBe(2);

    setSharedMemory(true);
    expect(remember("probe", compute)).toBe(3);
    expect(remember("probe", compute)).toBe(3);
    expect(remember("andere", compute)).toBe(4);
    forgetShared("andere");
    expect(remember("probe", compute)).toBe(3);
    expect(remember("andere", compute)).toBe(5);
    forgetShared();
    expect(remember("probe", compute)).toBe(6);

    // Nach Ablauf der Frist wird neu gerechnet – höchstens so alt ist eine Zahl in der Seitenspalte.
    expect(SHARED_TTL_MS).toBeGreaterThanOrEqual(30_000);
    expect(SHARED_TTL_MS).toBeLessThanOrEqual(60_000);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + SHARED_TTL_MS - 1000);
    expect(remember("probe", compute)).toBe(6);
    vi.spyOn(Date, "now").mockReturnValue(now + SHARED_TTL_MS + 1000);
    expect(remember("probe", compute)).toBe(7);
  });

  it("rechnet neu, sobald ein anderes Programm in die Datenbank geschrieben hat (Beispielinhalte, Sicherung)", () => {
    setSharedMemory(true);
    let calls = 0;
    const compute = () => ++calls;
    expect(remember("probe", compute)).toBe(1);
    expect(remember("probe", compute)).toBe(1);
    const other = new Database(getSqlite().name);
    other.prepare("UPDATE users SET updated_at = updated_at + 1 WHERE id = ?").run(helene.id);
    other.close();
    expect(remember("probe", compute)).toBe(2);
    expect(remember("probe", compute)).toBe(2);
  });

  it("Zahlen der Themen und aktivste Köpfe: gemerkt – nach Veröffentlichen, Ausblenden, Löschen und Sperren sofort neu", async () => {
    const topic = topicId("wahrheit");
    const writer = makeUser("zaehlt", { displayName: "Zora Zählt" });
    // „leitung“ ist weiter oben gesperrt worden: hier handelt ein eigenes Mitglied der Moderation.
    const moderator = makeUser("aufsicht", { role: "admin" });
    const counts = () => {
      const entry = listTopics(null).find((candidate) => candidate.id === topic)!;
      return [entry.postCount, entry.recentCount];
    };
    const active = () => mostActiveInTopic(topic).map((person) => `${person.username}:${person.postCount}`);
    const first = must(createThinkle({ authorId: writer.id, kind: "text", body: "Wahr ist, was bleibt.", topicIds: [topic] })).id;

    setSharedMemory(true);
    expect(counts()).toEqual([1, 1]);
    expect(active()).toEqual(["zaehlt:1"]);
    // Am Gedächtnis vorbei geschrieben: Die Zahlen bleiben stehen – es merkt sich wirklich etwas.
    rawStatus("posts", first, "hidden");
    expect(counts()).toEqual([1, 1]);
    expect(active()).toEqual(["zaehlt:1"]);
    rawStatus("posts", first, "published");

    // Jede Fachfunktion, die etwas sichtbar oder unsichtbar macht, leert es.
    const second = must(createThinkle({ authorId: writer.id, kind: "text", body: "Wahr ist, was sich prüfen lässt.", topicIds: [topic] })).id;
    expect(counts()).toEqual([2, 2]);
    expect(active()).toEqual(["zaehlt:2"]);
    must(hidePost(second, "Probe"));
    expect(counts()).toEqual([1, 1]);
    must(unhidePost(second));
    expect(counts()).toEqual([2, 2]);
    must(await deletePost(second, writer));
    expect(counts()).toEqual([1, 1]);
    expect(active()).toEqual(["zaehlt:1"]);
    must(suspendAccount(writer.id, moderator.id));
    expect(counts()).toEqual([0, 0]);
    expect(active()).toEqual([]);
    must(reinstateAccount(writer.id, moderator.id));
    expect(counts()).toEqual([1, 1]);
    expect(active()).toEqual(["zaehlt:1"]);

    // Namen und Sperren liest jede Anfrage frisch: Ein gesperrtes Konto zeigt auch eine gemerkte Rangfolge nie.
    rawStatus("users", writer.id, "suspended");
    expect(active()).toEqual([]);
    rawStatus("users", writer.id, "active");
    db.update(schema.users).set({ displayName: "Zora Neu" }).where(eq(schema.users.id, writer.id)).run();
    expect(mostActiveInTopic(topic)[0]!.displayName).toBe("Zora Neu");
  });

  it("was von der schauenden Person abhängt, liest jede Anfrage selbst", () => {
    const topic = topicId("ideengeschichte");
    const gast = makeUser("schaut");
    const kopf = makeUser("kopfmitidee", { displayName: "Ada Idee" });
    must(createThinkle({ authorId: kopf.id, kind: "text", body: "Ideen haben Eltern.", topicIds: [topic] }));
    const entry = (viewerId: string | null) => listTopics(viewerId).find((candidate) => candidate.id === topic)!;

    setSharedMemory(true);
    expect(entry(gast.id)).toMatchObject({ viewerFollows: false, followerCount: 0, postCount: 1 });
    must(setTopicFollow(gast.id, topic, true));
    // „Du folgst“ und die Zahl der Folgenden stimmen sofort; für andere bleibt es bei „folgt nicht“.
    expect(entry(gast.id)).toMatchObject({ viewerFollows: true, followerCount: 1, postCount: 1 });
    expect(entry(null)).toMatchObject({ viewerFollows: false, followerCount: 1 });
    replaceTopicFollows(gast.id, []);
    expect(entry(gast.id)).toMatchObject({ viewerFollows: false, followerCount: 0 });

    // Vorschläge: die Rangfolge ist gemerkt, aber wem man gerade gefolgt ist, fällt sofort heraus.
    must(setTopicFollow(gast.id, topic, true));
    expect(suggestPeople(gast.id, 1).map((person) => person.username)).toEqual(["kopfmitidee"]);
    must(setFollow(gast.id, kopf.id, true));
    expect(suggestPeople(gast.id, 50).map((person) => person.username)).not.toContain("kopfmitidee");
    // Für andere steht der Kopf weiter in der Liste – mit der Zahl der Folgenden von jetzt.
    expect(suggestPeople(null, 50).find((person) => person.username === "kopfmitidee")).toMatchObject({ followerCount: 1, viewerFollows: false });
  });

  it("Essay der Woche: gemerkt wird nur, welcher – ist er nicht mehr öffentlich, kommt sofort der nächste", () => {
    const writer = makeUser("essayistin");
    const now = Date.now();
    const essay = (id: string, title: string, publishedAt: number) => {
      db.insert(schema.posts).values({ id, authorId: writer.id, kind: "essay", status: "published", body: title, createdAt: publishedAt, publishedAt }).run();
      db.insert(schema.essays).values({ postId: id, slug: `essay-${id}`, title, contentText: title, draftUpdatedAt: publishedAt, updatedAt: publishedAt }).run();
      return id;
    };
    const older = essay("essaygedaechtnis01", "Der ältere Essay", now - 2000);
    const newer = essay("essaygedaechtnis02", "Der neuere Essay", now - 1000);

    setSharedMemory(true);
    // Ohne Auswahl und ohne Resonanz: der neueste.
    expect(getFeaturedEssay(null)?.id).toBe(newer);
    // Die Auswahl der Moderation gilt sofort, ebenso ihre Rücknahme.
    expect(must(setEssayFeatured(older, true)).featured).toBe(true);
    expect(getFeaturedEssay(null)?.id).toBe(older);
    must(setEssayFeatured(older, false));
    expect(getFeaturedEssay(null)?.id).toBe(newer);
    // Eigene Resonanz gehört zur Anfrage, nicht ins Gedächtnis.
    must(setResonance(helene.id, newer, true));
    expect(getFeaturedEssay({ id: helene.id, isAdmin: false })).toMatchObject({ id: newer, resonanceCount: 1, viewer: { resonated: true } });
    expect(getFeaturedEssay(null)).toMatchObject({ id: newer, resonanceCount: 1, viewer: { resonated: false } });

    // Am Gedächtnis vorbei ausgeblendet: Der gemerkte Essay wird nicht mehr gezeigt, der nächste rückt nach.
    rawStatus("posts", newer, "hidden");
    expect(getFeaturedEssay(null)?.id).toBe(older);
    rawStatus("posts", older, "hidden");
    expect(getFeaturedEssay(null)?.id).not.toBe(older);
    rawStatus("posts", newer, "published");
    rawStatus("posts", older, "published");
  });
});

describe("Dieselbe Anfrage noch einmal (die Antwort ging verloren, ein zweiter Versuch)", () => {
  const rowsBy = (authorId: string) => db.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.authorId, authorId)).all().length;

  it("gibt den Beitrag zurück, den es schon gibt – Text, Antwort und Aufnahme", () => {
    const paula = makeUser("paula");
    const quentin = makeUser("quentin");

    const first = must(createThinkle({ authorId: paula.id, kind: "text", body: "Zweimal gesagt ist nicht doppelt gedacht.", topicIds: [topicId("zeit")] }));
    const again = createThinkle({ authorId: paula.id, kind: "text", body: "Zweimal gesagt ist nicht doppelt gedacht.", topicIds: [topicId("zeit")] });
    expect(again).toEqual({ ok: true, id: first.id });
    // Verglichen wird der gereinigte Text: Leerraum am Rand und fremde Zeilenenden machen keinen neuen Beitrag.
    expect(createThinkle({ authorId: paula.id, kind: "text", body: "  Zweimal gesagt ist nicht doppelt gedacht.\r\n" })).toEqual({ ok: true, id: first.id });
    expect(rowsBy(paula.id)).toBe(1);
    expect(listStream({ tab: "neu", viewer: null }).posts.filter((post) => post.author.username === "paula")).toHaveLength(1);

    // Eine Antwort: ein Beitrag, eine Mitteilung.
    const reply = must(createThinkle({ authorId: quentin.id, kind: "text", body: "Dem stimme ich zu.", replyToId: first.id }));
    expect(createThinkle({ authorId: quentin.id, kind: "text", body: "Dem stimme ich zu.", replyToId: first.id })).toEqual({ ok: true, id: reply.id });
    expect(getPost(first.id, null)?.replyCount).toBe(1);
    expect(listNotifications(paula.id).filter((entry) => entry.type === "reply")).toHaveLength(1);

    // Eine Aufnahme: derselbe Satz dazu ist dieselbe Anfrage – ein anderer Satz bleibt ein Fehler.
    const recording = makeMedia(paula.id);
    const spoken = must(createThinkle({ authorId: paula.id, kind: "audio", body: "Über das Wiederholen.", mediaId: recording }));
    expect(createThinkle({ authorId: paula.id, kind: "audio", body: "Über das Wiederholen.", mediaId: recording })).toEqual({ ok: true, id: spoken.id });
    expect(createThinkle({ authorId: paula.id, kind: "audio", body: "Etwas anderes.", mediaId: recording })).toEqual({ ok: false, error: "Diese Aufnahme wurde schon geteilt." });
    expect(rowsBy(paula.id)).toBe(2);
  });

  it("legt einen neuen Beitrag an, sobald sich etwas unterscheidet", async () => {
    const rosa = makeUser("rosa");
    const sami = makeUser("sami");
    const body = "Derselbe Satz, jedes Mal.";
    const first = must(createThinkle({ authorId: rosa.id, kind: "text", body }));
    const other = must(createThinkle({ authorId: rosa.id, kind: "text", body: "Ein anderer Gedanke." }));

    // anderes Konto · anderer Text · als Antwort · als Antwort auf etwas anderes · mit Aufnahme · als KI-Beitrag
    const ids = [
      must(createThinkle({ authorId: sami.id, kind: "text", body })).id,
      must(createThinkle({ authorId: rosa.id, kind: "text", body: `${body} Fast.` })).id,
      must(createThinkle({ authorId: rosa.id, kind: "text", body, replyToId: first.id })).id,
      must(createThinkle({ authorId: rosa.id, kind: "text", body, replyToId: other.id })).id,
      must(createThinkle({ authorId: rosa.id, kind: "audio", body, mediaId: makeMedia(rosa.id) })).id,
      must(createThinkle({ authorId: rosa.id, kind: "audio", body, mediaId: makeMedia(rosa.id) })).id,
      must(createThinkle({ authorId: rosa.id, kind: "text", body, replyToId: first.id, agentRole: "rueckfrage" })).id,
    ];
    expect(new Set([first.id, other.id, ...ids]).size).toBe(9);

    // Nicht mehr öffentlich (ausgeblendet) oder gelöscht: kein Ersatz für einen neuen Beitrag.
    must(hidePost(first.id, "Probe"));
    const afterHiding = must(createThinkle({ authorId: rosa.id, kind: "text", body }));
    expect(afterHiding.id).not.toBe(first.id);
    must(await deletePost(afterHiding.id, rosa));
    expect(must(createThinkle({ authorId: rosa.id, kind: "text", body })).id).not.toBe(afterHiding.id);
  });

  it("gilt eine Minute lang – danach ist derselbe Text ein neuer Beitrag", () => {
    const tilda = makeUser("tilda");
    const body = "Was ich gestern sagte, sage ich heute wieder.";
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-03-01T10:00:00Z"));
      const first = must(createThinkle({ authorId: tilda.id, kind: "text", body }));
      vi.setSystemTime(new Date("2026-03-01T10:00:59Z"));
      expect(must(createThinkle({ authorId: tilda.id, kind: "text", body })).id).toBe(first.id);
      vi.setSystemTime(new Date("2026-03-01T10:01:01Z"));
      const later = must(createThinkle({ authorId: tilda.id, kind: "text", body }));
      expect(later.id).not.toBe(first.id);
      expect(rowsBy(tilda.id)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
