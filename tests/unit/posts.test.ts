import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { GET as avatarRoute } from "@/app/api/avatar/[userId]/route";

import { forgetAllPosts, recallPosts, rememberPosts } from "@/components/post/post-list-memory";
import { db, getSqlite, schema } from "@/db";
import { listNotifications, unreadNotificationCount } from "@/server/notifications";
import { getProfile, listFollowers, listPeople, setAvatar, setFollow, suggestPeople } from "@/server/people";
import { createThinkle, deletePost, hidePost, setBookmark, setResonance, unhidePost } from "@/server/posts/mutations";
import { getPost, getThread, listBookmarks, listByAuthor, listByTopic, listOwnRecent, listStream, withOwnFirst } from "@/server/posts/queries";
import { searchPeople } from "@/server/search/query";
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

    const followers = listFollowers(nora.id, null);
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
    expect(listFollowers(nora.id, null)).toHaveLength(2);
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

  it("merkt sich auf dem Server nichts – dort teilen sich alle denselben Arbeitsspeicher", () => {
    const [first, second] = pages as [ReturnType<typeof listStream>, ReturnType<typeof listStream>];
    rememberPosts(KEY, [...first.posts, ...second.posts], second.nextCursor);
    inBrowser();
    expect(recallPosts(KEY, first)).toBeNull();
  });
});
