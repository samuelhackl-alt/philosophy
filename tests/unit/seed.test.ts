import { count, eq, isNotNull } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { beforeAll, describe, expect, it } from "vitest";

import { AGENT_ROLES, limits } from "@/config/site";
import { topicSeeds } from "@/config/topics";
import { db, getSqlite, schema } from "@/db";
import { newId } from "@/lib/ids";
import { countChars } from "@/lib/text";
import { getEssayBySlug, listRepliken } from "@/server/essays";
import { listNotifications } from "@/server/notifications";
import { checkAgentOutput } from "@/server/ai/prompt";
import { getProfile, setFollow } from "@/server/people";
import { createThinkle, setBookmark, setResonance } from "@/server/posts/mutations";
import { getFeaturedEssay, getPost, getThread, listStream } from "@/server/posts/queries";
import type { PostView } from "@/server/posts/types";
import { indexPost, unindexPost } from "@/server/search/indexer";
import { listTopics, setTopicFollow } from "@/server/topics";

import { DEMO_EMAIL_DOMAIN, momentToTimestamp, removeDemoContent, SeedError, seedDemoContent, type SeedSummary } from "../../scripts/seed";
import { agentTextIssues, allDemoReplies, DEMO_RULES, demoDataIssues, demoEssays, demoPeople, demoThinkles, demoTotals, flattenReplies } from "../../scripts/seed-data";
import { makeUser } from "../helpers/factories";

const { users, posts, essays, resonances, bookmarks, follows, topicFollows, notifications, reports, topics } = schema;

const DAY = 24 * 60 * 60 * 1000;
const totals = demoTotals();
/** alle Thinkles der Beispielinhalte: Gesprächsanfänge, Antworten und KI-Beiträge */
const demoTextPosts = totals.thinkles + totals.replies + totals.agentPosts;

function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`unerwarteter Fehler: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

/** Zahl der Zeilen einer Tabelle. */
function total(table: SQLiteTable): number {
  return db.select({ value: count() }).from(table).get()?.value ?? 0;
}

function searchHits(term: string): string[] {
  return (getSqlite().prepare("SELECT post_id FROM posts_fts WHERE posts_fts MATCH ?").all(term) as Array<{ post_id: string }>).map((row) => row.post_id);
}

function demoPostIds(): string[] {
  return db.select({ id: posts.id }).from(posts).where(eq(posts.isDemo, true)).all().map((row) => row.id);
}

function demoThinkleId(key: string): string {
  const thinkle = demoThinkles.find((entry) => entry.key === key)!;
  const row = db.select({ id: posts.id }).from(posts).where(eq(posts.body, thinkle.text)).get();
  if (!row) throw new Error(`Thinkle ${key} fehlt in der Datenbank`);
  return row.id;
}

function essaySlug(title: string): string {
  const row = db.select({ slug: essays.slug }).from(essays).where(eq(essays.title, title)).get();
  if (!row?.slug) throw new Error(`Essay „${title}“ fehlt in der Datenbank`);
  return row.slug;
}

/** Ein echtes Konto mit einem eigenen Beitrag – es gab es schon, bevor die Beispiele kamen. */
let real: { id: string; isAdmin: boolean };
let realThinkleId: string;
let seedNow: number;
let firstRun: SeedSummary;

beforeAll(() => {
  real = makeUser("echt", { tagline: "ein echtes Konto" });
  realThinkleId = must(createThinkle({ authorId: real.id, kind: "text", body: "Ein echter Gedanke über Wirklichkeitssinn, der bleiben muss." })).id;
  seedNow = Date.now();
  firstRun = seedDemoContent({ now: seedNow });
}, 60_000);

describe("Beispieldaten (scripts/seed-data)", () => {
  it("halten alle Regeln ein: Längen, Typografie, Verweise, Themen, Rollen", () => {
    expect(demoDataIssues()).toEqual([]);
  });

  it("haben den verlangten Umfang", () => {
    expect(totals.people).toBe(14);
    expect(totals.essays).toBe(8);
    expect(totals.agentPosts).toBe(AGENT_ROLES.length);
    // rund 75 ausgearbeitete Thinkles, davon die Hälfte in Gesprächen – und dazu 10 bis 15 kurze, die für sich stehen
    expect(totals.thinkles + totals.replies).toBeGreaterThanOrEqual(78);
    expect(totals.thinkles + totals.replies).toBeLessThanOrEqual(95);
    expect(totals.replies).toBeGreaterThanOrEqual(30);
    expect(demoEssays.filter((essay) => essay.replyTo)).toHaveLength(1);
    expect(demoEssays.filter((essay) => essay.expandedFrom)).toHaveLength(1);
    expect(demoEssays.filter((essay) => essay.featured)).toHaveLength(1);
    // Gespräche sind 2 bis 6 Antworten tief.
    for (const thinkle of demoThinkles.filter((entry) => entry.replies?.length)) {
      const size = flattenReplies(thinkle.replies, thinkle.key).length;
      expect(size, thinkle.key).toBeGreaterThanOrEqual(2);
      expect(size, thinkle.key).toBeLessThanOrEqual(6);
    }
  });

  it("zeigen KI-Beiträge, die die veröffentlichten Regeln einhalten: Prüfung echter Entwürfe, keine Namen", () => {
    const agentReplies = allDemoReplies().filter(({ reply }) => reply.agentRole);
    expect(agentReplies).toHaveLength(AGENT_ROLES.length);
    const nameParts = demoPeople.flatMap((person) => [person.username, ...person.name.split(/\s+/)]);
    for (const { reply, rootKey } of agentReplies) {
      // dieselbe Prüfung wie für jeden Entwurf eines Modells – sie verwirft etwa eine Rückfrage mit zwei Fragen
      expect(checkAgentOutput(reply.agentRole!, reply.text), `${rootKey} (${reply.agentRole})`).toEqual({ ok: true, body: reply.text });
      // Namen gehen nie an das Modell (so steht es auf /ki): ein KI-Beitrag kann also keinen kennen.
      for (const part of nameParts) expect(reply.text, `${rootKey} (${reply.agentRole})`).not.toContain(part);
      expect(reply.text).not.toMatch(/Stimme\s+\d/);
      expect(agentTextIssues(reply.agentRole!, reply.text)).toEqual([]);
    }
    const question = agentReplies.find(({ reply }) => reply.agentRole === "rueckfrage")!.reply.text;
    expect(question.match(/\?/g)).toHaveLength(1);
    expect(question.endsWith("?")).toBe(true);
  });

  it("melden einen KI-Beitrag, der die Regeln bricht, bevor er eingespielt wird", () => {
    expect(agentTextIssues("rueckfrage", "Woran ließe sich das erkennen? Gibt es dafür einen Maßstab?").join(" ")).toMatch(/genau einer Frage/);
    expect(agentTextIssues("rueckfrage", "Eine Behauptung ohne Frage.")).not.toEqual([]);
    expect(agentTextIssues("zusammenfassung", "Ada Sommerfeld liest es als Beleg, dass ein Erlebnis zählt.").join(" ")).toMatch(/Ada Sommerfeld/);
    expect(agentTextIssues("zusammenfassung", "Dagegen wendet Brandstetter ein, die Wahl spiegle nur eine Vorstellung.").join(" ")).toMatch(/Yuki Brandstetter/);
    expect(agentTextIssues("gegenrede", "Der Einwand von @miracastellan trägt nicht weit.")).not.toEqual([]);
    expect(agentTextIssues("zusammenfassung", "Stimme 2 widerspricht der Ausgangsthese.").join(" ")).toMatch(/Stimmen-Nummer/);
    expect(agentTextIssues("gegenrede", "Mehr dazu unter www.beispiel.invalid")).not.toEqual([]);
    // Ein Wort, das nur so beginnt wie ein Name, ist kein Name.
    expect(agentTextIssues("gegenrede", "Die Ausgangsthese übersieht, dass ein Adagio auch langsam genau sein kann.")).toEqual([]);
  });

  it("stellen Köpfe vor, die nicht nach einer Schablone geschrieben sind", () => {
    const bios = demoPeople.map((person) => person.bio);
    // Die Biografie füllt jedes Mitglied selbst aus: etliche stehen in der Ich-Form, andere in der dritten Person.
    expect(bios.filter((bio) => /(^|[^\p{L}])(ich|mich|mir)(?!\p{L})/iu.test(bio)).length).toBeGreaterThanOrEqual(5);
    expect(demoPeople.filter((person) => person.bio.startsWith(person.name)).length).toBeGreaterThanOrEqual(4);
    // Nicht jede endet mit „In <Ort> …“ samt einer Eigenheit.
    const lastSentences = bios.map((bio) => bio.split(/(?<=[.?])\s+/).at(-1) ?? "");
    expect(lastSentences.filter((sentence) => /^In\s/.test(sentence)).length).toBeLessThanOrEqual(6);
    // Unterschiedlich lang: die längste mindestens doppelt so lang wie die kürzeste.
    const lengths = bios.map((bio) => countChars(bio));
    expect(Math.max(...lengths)).toBeGreaterThanOrEqual(2 * Math.min(...lengths));
  });

  it("enthalten auch Kurzes und Unfertiges: ein, zwei Sätze, manche als offene Frage", () => {
    const short = demoThinkles.filter((thinkle) => countChars(thinkle.text) < 200);
    expect(short.length).toBeGreaterThanOrEqual(10);
    expect(short.length).toBeLessThanOrEqual(16);
    expect(new Set(short.map((thinkle) => thinkle.author)).size).toBeGreaterThanOrEqual(8);
    expect(new Set(short.flatMap((thinkle) => thinkle.topics)).size).toBeGreaterThanOrEqual(8);
    expect(short.filter((thinkle) => thinkle.text.trimEnd().endsWith("?")).length).toBeGreaterThanOrEqual(4);
    // Kurz heißt: höchstens drei Sätze.
    for (const thinkle of short) expect(thinkle.text.split(/(?<=[.?])\s+/).length, thinkle.key).toBeLessThanOrEqual(3);

    // Die Figur „nicht …, sondern …“ häuft sich nicht mehr: selten, und nie zweimal in einem Beitrag.
    const texts = [...demoThinkles.map((thinkle) => thinkle.text), ...allDemoReplies().map(({ reply }) => reply.text)];
    const uses = texts.map((text) => text.match(/(?<!\p{L})sondern(?!\p{L})/giu)?.length ?? 0);
    expect(uses.reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(8);
    expect(Math.max(...uses)).toBeLessThanOrEqual(1);
  });
});

describe("momentToTimestamp", () => {
  const winterNoon = Date.UTC(2026, 11, 20, 14, 0);

  it("rechnet mit Berliner Uhrzeit, im Winter wie im Sommer", () => {
    expect(momentToTimestamp(winterNoon, { daysAgo: 2, time: "16:45" })).toBe(Date.UTC(2026, 11, 18, 15, 45));
    expect(momentToTimestamp(Date.UTC(2026, 6, 1, 10, 0), { daysAgo: 1, time: "09:00" })).toBe(Date.UTC(2026, 5, 30, 7, 0));
  });

  it("stimmt auch über die Zeitumstellung hinweg", () => {
    // 2. November (Winterzeit) minus 10 Tage = 23. Oktober (Sommerzeit, UTC+2)
    expect(momentToTimestamp(Date.UTC(2026, 10, 2, 12, 0), { daysAgo: 10, time: "08:00" })).toBe(Date.UTC(2026, 9, 23, 6, 0));
  });

  it("legt nichts in die Zukunft: dieselbe Uhrzeit am Vortag", () => {
    expect(momentToTimestamp(winterNoon, { daysAgo: 0, time: "23:30" })).toBe(Date.UTC(2026, 11, 19, 22, 30));
  });
});

describe("Einspielen in eine leere Datenbank", () => {
  it("meldet, was angelegt wurde", () => {
    expect(firstRun.people).toEqual({ total: 14, created: 14 });
    expect(firstRun.thinkles).toEqual({ total: totals.thinkles + totals.replies, created: totals.thinkles + totals.replies });
    expect(firstRun.agentPosts).toEqual({ total: 3, created: 3 });
    expect(firstRun.essays).toEqual({ total: 8, created: 8 });
    expect(firstRun.featured).toBe("Die Maschine zweifelt nicht");
    expect(firstRun.skipped).toEqual([]);
  });

  it("legt die Köpfe als Beispielprofile an, die sich nicht anmelden können", () => {
    const rows = db.select().from(users).where(eq(users.isDemo, true)).all();
    expect(rows).toHaveLength(14);
    const firstPost = Math.min(...db.select({ at: posts.publishedAt }).from(posts).where(eq(posts.isDemo, true)).all().map((row) => row.at ?? 0));
    for (const row of rows) {
      const person = demoPeople.find((entry) => entry.username === row.username)!;
      expect(row.passwordHash).toBe("!");
      expect(row.email).toBe(`${row.username}@${DEMO_EMAIL_DOMAIN}`);
      expect(row.displayName).toBe(person.name);
      expect(row.bio).toBe(person.bio);
      expect(row.role).toBe("member");
      expect(row.status).toBe("active");
      expect(row.createdAt).toBeLessThan(firstPost);
    }
    const helene = getProfile("helenebrandt", null)!;
    expect(helene.isDemo).toBe(true);
    expect(helene.essayCount).toBe(1);
    expect(helene.followerCount).toBeGreaterThanOrEqual(8);
    expect(helene.topics.length).toBeGreaterThan(0);
  });

  it("legt alle Beiträge an: Thinkles, Antworten, KI-Beiträge, Essays", () => {
    const rows = db.select().from(posts).where(eq(posts.isDemo, true)).all();
    expect(rows.filter((row) => row.kind === "text" && !row.isReply)).toHaveLength(totals.thinkles);
    expect(rows.filter((row) => row.kind === "text" && row.isReply && !row.agentRole)).toHaveLength(totals.replies);
    expect(rows.filter((row) => row.kind === "essay")).toHaveLength(8);
    expect(rows.filter((row) => row.kind === "audio" || row.kind === "video")).toHaveLength(0);
    expect(rows.every((row) => row.status === "published")).toBe(true);
    expect(rows.filter((row) => row.agentRole).map((row) => row.agentRole).sort()).toEqual([...AGENT_ROLES].sort());
    // Außer den Beispielen gibt es nur den einen echten Beitrag.
    expect(total(posts)).toBe(rows.length + 1);
  });

  it("macht jeden Beitrag gültig und öffentlich sichtbar", () => {
    const views = new Map<string, PostView>();
    for (const id of demoPostIds()) {
      const view = getPost(id, null);
      expect(view, id).not.toBeNull();
      views.set(id, view!);
    }
    expect(views.size).toBe(demoTextPosts + 8);

    for (const view of views.values()) {
      expect(view.status).toBe("published");
      expect(view.isDemo).toBe(true);
      expect(view.author.isDemo).toBe(true);
      expect(view.media).toBeNull();
      expect(view.topics.length).toBeGreaterThanOrEqual(1);
      expect(view.topics.length).toBeLessThanOrEqual(limits.topicsPerPost);
      // Zeitpunkte: in den letzten vier Wochen, nie in der Zukunft.
      expect(view.publishedAt).toBeLessThanOrEqual(seedNow);
      expect(view.publishedAt).toBeGreaterThan(seedNow - 29 * DAY);

      if (view.kind === "essay") {
        expect(view.href).toMatch(/^\/essay\/[a-z0-9-]+$/);
        expect(view.essay?.title.length).toBeGreaterThan(3);
        expect(view.essay?.subtitle.length).toBeGreaterThan(10);
        expect(view.body.length).toBeGreaterThan(50);
      } else {
        expect(view.kind).toBe("text");
        expect(view.href).toBe(`/t/${view.id}`);
        const length = countChars(view.body);
        expect(length).toBeGreaterThanOrEqual(DEMO_RULES.thinkleMinChars);
        expect(length).toBeLessThanOrEqual(limits.thinkleChars);
        expect(view.body).not.toMatch(/[!"]/);
      }

      if (view.isReply) {
        // Antworten stehen nach ihrem Bezug und gehören zu dessen Gespräch.
        const parent = views.get(view.replyToId ?? "");
        expect(parent, view.id).toBeDefined();
        expect(view.publishedAt).toBeGreaterThan(parent!.publishedAt);
        expect(view.rootId).toBe(parent!.rootId ?? parent!.id);
        if (view.kind === "text") expect(view.topics.map((topic) => topic.slug)).toEqual(views.get(view.rootId!)!.topics.map((topic) => topic.slug));
      } else {
        expect(view.replyToId).toBeNull();
      }
    }

    // KI-Beiträge: gekennzeichnet, innerhalb eines Gesprächs, freigegeben von einem Beispielprofil.
    const agentPosts = [...views.values()].filter((view) => view.agentRole);
    expect(agentPosts).toHaveLength(3);
    for (const view of agentPosts) {
      expect(view.isReply).toBe(true);
      expect(view.author.isDemo).toBe(true);
    }
  });

  it("verteilt die Zeitpunkte fest und relativ zum Einspielen", () => {
    const prognosen = demoThinkles.find((entry) => entry.key === "prognosen")!;
    const view = getPost(demoThinkleId("prognosen"), null)!;
    const expected = momentToTimestamp(seedNow, prognosen.at);
    expect(view.publishedAt).toBeGreaterThanOrEqual(expected);
    expect(view.publishedAt).toBeLessThan(expected + 60_000);

    // Über vier Wochen verteilt, nicht auf einen Tag gehäuft.
    const days = new Set(db.select({ at: posts.publishedAt }).from(posts).where(eq(posts.isDemo, true)).all().map((row) => Math.floor((row.at ?? 0) / DAY)));
    expect(days.size).toBeGreaterThanOrEqual(20);
    const row = db.select({ createdAt: posts.createdAt, publishedAt: posts.publishedAt }).from(posts).where(eq(posts.id, view.id)).get()!;
    expect(row.createdAt).toBe(row.publishedAt);
  });

  it("baut Gespräche mit Rede und Gegenrede", () => {
    const thread = getThread(demoThinkleId("satz-danach"), null)!;
    expect(thread.post.author.username).toBe("martakowalczyk");
    expect(thread.replies.map((reply) => reply.author.username)).toEqual(["adasommerfeld", "emilvarga"]);
    expect(thread.post.replyCount).toBe(2);
    const deeper = getThread(thread.replies[0]!.id, null)!;
    expect(deeper.ancestors.map((post) => post.id)).toEqual([thread.post.id]);
    expect(deeper.replies.map((reply) => reply.author.username)).toEqual(["martakowalczyk"]);

    const summary = getThread(demoThinkleId("zwei-betaeubungen"), null)!.replies.find((reply) => reply.agentRole === "zusammenfassung");
    expect(summary?.author.username).toBe("adasommerfeld");
  });

  it("veröffentlicht die Essays mit Gliederung, Replik und Herkunft", () => {
    for (const essay of demoEssays) {
      const view = getEssayBySlug(essaySlug(essay.title), null);
      expect(view, essay.key).not.toBeNull();
      expect(view!.post.author.username).toBe(essay.author);
      expect(view!.post.essay?.subtitle).toBe(essay.subtitle);
      expect(view!.post.topics.map((topic) => topic.slug)).toEqual(essay.topics);
      expect(view!.wordCount).toBeGreaterThanOrEqual(DEMO_RULES.essayMinWords);
      expect(view!.wordCount).toBeLessThanOrEqual(DEMO_RULES.essayMaxWords);
      expect(view!.toc.filter((entry) => entry.level === 2).length).toBeGreaterThanOrEqual(3);
      expect(view!.html).toContain("<h2");
      expect(view!.footnotes.length).toBeLessThanOrEqual(5);
      expect(view!.revisedAt).toBeNull();
      expect(view!.hasUnpublishedChanges).toBe(false);
    }

    const attention = getEssayBySlug(essaySlug("Wem gehört die Aufmerksamkeit?"), null)!;
    const replik = getEssayBySlug(essaySlug("Zuhören ist Arbeit"), null)!;
    expect(replik.replyTo?.id).toBe(attention.post.id);
    expect(replik.post.publishedAt).toBeGreaterThan(attention.post.publishedAt);
    expect(listRepliken(attention.post.id, null).map((post) => post.id)).toEqual([replik.post.id]);
    expect(attention.footnotes.length).toBeGreaterThan(0);

    const expanded = getEssayBySlug(essaySlug("Was die Frist aus einem Leben macht"), null)!;
    expect(expanded.origin?.id).toBe(demoThinkleId("frist"));
    expect(expanded.post.publishedAt).toBeGreaterThan(expanded.origin!.publishedAt);

    // Unter einem Essay wird geantwortet wie unter einer Thinkle.
    const machine = getEssayBySlug(essaySlug("Die Maschine zweifelt nicht"), null)!;
    expect(getThread(machine.post.id, null)!.replies.map((reply) => reply.author.username)).toEqual(["yukibrandstetter"]);
  });

  it("wählt genau einen Essay der Woche", () => {
    expect(getFeaturedEssay(null)?.essay?.title).toBe("Die Maschine zweifelt nicht");
    expect(db.select({ value: count() }).from(essays).where(isNotNull(essays.featuredAt)).get()?.value).toBe(1);
  });

  it("füllt jedes der 24 Themen und den Strom", () => {
    const list = listTopics(null);
    expect(list).toHaveLength(topicSeeds.length);
    for (const topic of list) {
      expect(topic.postCount, topic.slug).toBeGreaterThanOrEqual(1);
      expect(topic.followerCount, topic.slug).toBeGreaterThanOrEqual(1);
    }

    const seen: PostView[] = [];
    let cursor: string | null = null;
    do {
      const page = listStream({ tab: "neu", viewer: null, limit: 20, cursor });
      seen.push(...page.posts);
      cursor = page.nextCursor;
    } while (cursor);
    // Gesprächsanfänge und Essays (ohne die Replik) plus der eine echte Beitrag
    expect(seen).toHaveLength(totals.thinkles + 7 + 1);
    expect(seen.every((post) => !post.isReply)).toBe(true);
    expect(listStream({ tab: "resonanz", viewer: null, limit: 5 }).posts[0]!.resonanceCount).toBeGreaterThanOrEqual(10);
  });

  it("findet Essays und Thinkles in der Suche", () => {
    const discount = getEssayBySlug(essaySlug("Der Zins auf die Zukunft"), null)!;
    expect(searchHits("Diskontsatz")).toContain(discount.post.id);
    expect(searchHits("Nachtigall")).toContain(getEssayBySlug(essaySlug("Das Bild, das niemand gemalt hat"), null)!.post.id);
    expect(searchHits("Fehlerbalken")).toContain(demoThinkleId("fehlerbalken"));
    // Auch über den Namen der Verfasserin
    expect(searchHits("author:Achterberg").length).toBeGreaterThanOrEqual(3);
    expect(searchHits("Wirklichkeitssinn")).toEqual([realThinkleId]);
  });

  it("verteilt Resonanz und Bibliothek glaubwürdig: wenige klare Favoriten", () => {
    const ids = demoPostIds();
    const perPost = new Map(ids.map((id) => [id, 0]));
    for (const row of db.select({ postId: resonances.postId }).from(resonances).all()) perPost.set(row.postId, (perPost.get(row.postId) ?? 0) + 1);
    const counts = [...perPost.values()].sort((a, b) => b - a);
    expect(counts[0]).toBeGreaterThanOrEqual(11);
    expect(counts.filter((value) => value >= 9).length).toBeLessThanOrEqual(10);
    expect(counts[Math.floor(counts.length / 2)]).toBeLessThanOrEqual(6);
    expect(counts.filter((value) => value <= 2).length).toBeGreaterThanOrEqual(10);

    // Niemand gibt sich selbst Resonanz; Resonanz liegt zeitlich nach dem Beitrag.
    const given = db
      .select({ userId: resonances.userId, authorId: posts.authorId, at: resonances.createdAt, publishedAt: posts.publishedAt })
      .from(resonances)
      .innerJoin(posts, eq(posts.id, resonances.postId))
      .all();
    expect(given.length).toBe(firstRun.resonances);
    for (const row of given) {
      expect(row.userId).not.toBe(row.authorId);
      expect(row.at).toBeGreaterThan(row.publishedAt ?? 0);
      expect(row.at).toBeLessThanOrEqual(seedNow);
    }

    expect(total(bookmarks)).toBe(firstRun.bookmarks);
    expect(firstRun.bookmarks).toBeGreaterThanOrEqual(40);
    const machine = getEssayBySlug(essaySlug("Die Maschine zweifelt nicht"), null)!;
    expect(machine.post.resonanceCount).toBe(12);
    expect(db.select({ value: count() }).from(bookmarks).where(eq(bookmarks.postId, machine.post.id)).get()?.value).toBe(7);
  });

  it("lässt Köpfe einander und Themen folgen", () => {
    expect(total(follows)).toBe(demoPeople.reduce((sum, person) => sum + person.follows.length, 0));
    expect(total(topicFollows)).toBe(demoPeople.reduce((sum, person) => sum + person.topics.length, 0));
    expect(db.select({ at: follows.createdAt }).from(follows).all().every((row) => row.at < seedNow)).toBe(true);
  });

  it("hinterlässt keine Mitteilungen und berührt das echte Konto nicht", () => {
    expect(total(notifications)).toBe(0);
    expect(listNotifications(real.id)).toEqual([]);
    expect(getPost(realThinkleId, null)?.isDemo).toBe(false);
    expect(db.select().from(users).where(eq(users.id, real.id)).get()?.isDemo).toBe(false);
  });

  it("ist mehrfach ausführbar: ein zweiter Lauf legt nichts doppelt an", () => {
    const before = { posts: total(posts), users: total(users), resonances: total(resonances), bookmarks: total(bookmarks), follows: total(follows), topicFollows: total(topicFollows) };
    const idsBefore = demoPostIds().sort();
    const featuredAt = db.select({ at: essays.featuredAt }).from(essays).where(isNotNull(essays.featuredAt)).get()?.at;

    const second = seedDemoContent();
    expect(second.people.created).toBe(0);
    expect(second.thinkles.created).toBe(0);
    expect(second.agentPosts.created).toBe(0);
    expect(second.essays.created).toBe(0);
    expect([second.follows, second.topicFollows, second.resonances, second.bookmarks]).toEqual([0, 0, 0, 0]);
    expect(second.featured).toBeNull();

    expect({ posts: total(posts), users: total(users), resonances: total(resonances), bookmarks: total(bookmarks), follows: total(follows), topicFollows: total(topicFollows) }).toEqual(before);
    expect(demoPostIds().sort()).toEqual(idsBefore);
    expect(db.select({ at: essays.featuredAt }).from(essays).where(isNotNull(essays.featuredAt)).get()?.at).toBe(featuredAt);
    expect(total(notifications)).toBe(0);
  }, 30_000);

  it("zieht überarbeitete Beispieltexte an ihrer Stelle nach, statt sie ein zweites Mal anzulegen", () => {
    // Die Datenbank trägt noch frühere Fassungen: einer Thinkle mit Gespräch, einer Antwort, eines KI-Beitrags und eines Profils.
    const wortliste = demoThinkles.find((entry) => entry.key === "wortliste")!;
    const rootId = demoThinkleId("zwei-betaeubungen");
    const rootText = demoThinkles.find((entry) => entry.key === "zwei-betaeubungen")!.text;
    const thread = getThread(rootId, null)!;
    const summary = thread.replies.find((reply) => reply.agentRole === "zusammenfassung")!;
    const answer = thread.replies.find((reply) => !reply.agentRole && reply.author.username === "yukibrandstetter")!;
    const wortlisteId = demoThinkleId("wortliste");
    const setBody = (id: string, body: string) => {
      db.update(posts).set({ body }).where(eq(posts.id, id)).run();
      indexPost(id);
    };
    setBody(rootId, "Eine frühere Fassung des Gedankenexperiments, das ein Gespräch eröffnet hat.");
    setBody(wortlisteId, "Eine frühere Fassung der Wortliste, in der noch von Sprachhygiene die Rede war.");
    setBody(answer.id, "Eine frühere Fassung der ersten Antwort.");
    setBody(summary.id, "Wo das Gespräch steht: Ada Sommerfeld liest es als Beleg, Yuki Brandstetter wendet etwas ein.");
    db.update(users).set({ bio: "Eine frühere Fassung der Biografie.", tagline: "frühere Kurzzeile" }).where(eq(users.username, "clarayildirim")).run();
    expect(searchHits("Sprachhygiene")).toEqual([wortlisteId]);
    const before = { posts: total(posts), users: total(users), resonances: total(resonances), bookmarks: total(bookmarks) };
    const idsBefore = demoPostIds().sort();

    const run = seedDemoContent();
    expect(run.revised).toBe(5);
    expect([run.people.created, run.thinkles.created, run.agentPosts.created, run.essays.created]).toEqual([0, 0, 0, 0]);
    expect({ posts: total(posts), users: total(users), resonances: total(resonances), bookmarks: total(bookmarks) }).toEqual(before);
    expect(demoPostIds().sort()).toEqual(idsBefore);

    // Dieselben Beiträge, an derselben Stelle, mit dem neuen Text – und so auch in der Suche.
    expect(getPost(rootId, null)!.body).toBe(rootText);
    expect(getPost(wortlisteId, null)!.body).toBe(wortliste.text);
    const after = getThread(rootId, null)!;
    expect(after.replies.map((reply) => reply.id)).toEqual(thread.replies.map((reply) => reply.id));
    expect(after.replies.map((reply) => reply.body)).toEqual(thread.replies.map((reply) => reply.body));
    expect(after.replies.find((reply) => reply.id === summary.id)!.body).not.toContain("Sommerfeld");
    expect(searchHits("Sprachhygiene")).toEqual([]);
    expect(searchHits("spannend")).toContain(wortlisteId);
    expect(searchHits("Gedankenexperiment")).toContain(rootId);
    const clara = demoPeople.find((person) => person.username === "clarayildirim")!;
    expect(getProfile("clarayildirim", null)).toMatchObject({ bio: clara.bio, tagline: clara.tagline });

    // Danach ist alles auf dem Stand: ein weiterer Lauf ändert nichts mehr.
    expect(seedDemoContent().revised).toBe(0);
  }, 30_000);

  it("fasst beim Nachziehen nichts an, was nicht aus den Beispielinhalten stammt", () => {
    // Ein echtes Mitglied antwortet auf eine Beispiel-Thinkle: Das ist keine „frühere Fassung“ von irgendetwas.
    const replyId = must(createThinkle({ authorId: real.id, kind: "text", body: "Eine echte Antwort, die kein Lauf des Seeds verändern darf.", replyToId: demoThinkleId("wortliste") })).id;
    const run = seedDemoContent();
    expect(run.revised).toBe(0);
    expect(getPost(replyId, null)!.body).toBe("Eine echte Antwort, die kein Lauf des Seeds verändern darf.");
    expect(getPost(realThinkleId, null)!.body).toBe("Ein echter Gedanke über Wirklichkeitssinn, der bleiben muss.");
    unindexPost(replyId);
    db.delete(posts).where(eq(posts.id, replyId)).run();
  }, 30_000);

  it("ergänzt nach einem unterbrochenen Lauf nur, was fehlt", () => {
    // Eine Antwort samt Resonanz verschwindet – als wäre der erste Lauf vorher abgebrochen.
    const thread = getThread(demoThinkleId("ersatzschluessel"), null)!;
    const lost = getThread(thread.replies[0]!.id, null)!.replies[0]!;
    db.delete(posts).where(eq(posts.id, lost.id)).run();
    getSqlite().prepare("DELETE FROM posts_fts WHERE post_id = ?").run(lost.id);
    const before = total(posts);

    const repair = seedDemoContent();
    expect(repair.thinkles.created).toBe(1);
    expect(repair.essays.created).toBe(0);
    expect(total(posts)).toBe(before + 1);
    const restored = getThread(thread.replies[0]!.id, null)!.replies;
    expect(restored).toHaveLength(1);
    expect(restored[0]!.body).toBe(lost.body);
    expect(restored[0]!.publishedAt).toBeGreaterThan(thread.replies[0]!.publishedAt);
  }, 30_000);
});

describe("Entfernen (--remove)", () => {
  let realReplyId: string;
  let realUserBefore: typeof users.$inferSelect;

  beforeAll(() => {
    // Das echte Mitglied hat inzwischen mit den Beispielinhalten zu tun gehabt.
    const helene = db.select({ id: users.id }).from(users).where(eq(users.username, "helenebrandt")).get()!;
    const demoThinkle = demoThinkleId("erfundene-quelle");
    const demoEssay = getEssayBySlug(essaySlug("Die Maschine zweifelt nicht"), null)!.post.id;
    must(setFollow(real.id, helene.id, true));
    must(setTopicFollow(real.id, db.select({ id: topics.id }).from(topics).where(eq(topics.slug, "logik")).get()!.id, true));
    must(setResonance(real.id, demoThinkle, true));
    must(setBookmark(real.id, demoEssay, true));
    realReplyId = must(createThinkle({ authorId: real.id, kind: "text", body: "Eine echte Antwort auf ein Beispiel, die stehen bleibt.", replyToId: demoThinkle })).id;
    db.insert(reports).values({ id: newId(), reporterId: real.id, targetType: "post", targetId: demoThinkle, reason: "sonstiges", createdAt: Date.now() }).run();
    db.insert(reports).values({ id: newId(), reporterId: real.id, targetType: "user", targetId: helene.id, reason: "sonstiges", createdAt: Date.now() }).run();
    realUserBefore = db.select().from(users).where(eq(users.id, real.id)).get()!;
  });

  it("entfernt alles, was als Beispiel markiert ist, und meldet es", async () => {
    const summary = await removeDemoContent();
    expect(summary).toEqual({ people: 14, thinkles: demoTextPosts, essays: 8 });

    expect(db.select({ value: count() }).from(users).where(eq(users.isDemo, true)).get()?.value).toBe(0);
    expect(db.select({ value: count() }).from(posts).where(eq(posts.isDemo, true)).get()?.value).toBe(0);
    expect(total(essays)).toBe(0);
    expect(total(resonances)).toBe(0);
    expect(total(bookmarks)).toBe(0);
    expect(total(follows)).toBe(0);
    expect(total(reports)).toBe(0);
    expect(total(notifications)).toBe(0);
    expect(getFeaturedEssay(null)).toBeNull();
    expect(getProfile("helenebrandt", null)).toBeNull();
    expect(searchHits("Diskontsatz")).toEqual([]);
    expect(listStream({ tab: "neu", viewer: null }).posts.map((post) => post.id)).toEqual([realThinkleId]);
  });

  it("lässt das echte Konto und seine Beiträge unangetastet", () => {
    expect(db.select().from(users).where(eq(users.id, real.id)).get()).toEqual(realUserBefore);
    expect(total(users)).toBe(1);
    expect(db.select({ id: posts.id }).from(posts).all().map((row) => row.id).sort()).toEqual([realThinkleId, realReplyId].sort());

    const own = getPost(realThinkleId, null)!;
    expect(own.body).toBe("Ein echter Gedanke über Wirklichkeitssinn, der bleiben muss.");
    expect(searchHits("Wirklichkeitssinn")).toEqual([realThinkleId]);

    // Die Antwort bleibt und zeigt, dass ihr Bezug entfernt wurde.
    const reply = getThread(realReplyId, null)!;
    expect(reply.post.isReply).toBe(true);
    expect(reply.post.replyToId).toBeNull();
    expect(reply.parentRemoved).toBe(true);
    expect((getSqlite().prepare("SELECT count(*) AS total FROM posts_fts").get() as { total: number }).total).toBe(2);

    // Themen sind kein Beispielinhalt: sie und das Folgen des echten Kontos bleiben.
    expect(total(topics)).toBe(topicSeeds.length);
    expect(total(topicFollows)).toBe(1);
  });

  it("hat beim zweiten Aufruf nichts mehr zu tun", async () => {
    expect(await removeDemoContent()).toEqual({ people: 0, thinkles: 0, essays: 0 });
    expect(total(posts)).toBe(2);
  });

  it("schreibt nichts, wenn ein Benutzername schon einem echten Konto gehört", () => {
    const squatter = makeUser("helenebrandt");
    expect(() => seedDemoContent()).toThrow(SeedError);
    expect(() => seedDemoContent()).toThrow(/@helenebrandt/);
    expect(db.select({ value: count() }).from(users).where(eq(users.isDemo, true)).get()?.value).toBe(0);
    expect(total(posts)).toBe(2);
    db.delete(users).where(eq(users.id, squatter.id)).run();
  });

  it("lässt sich danach wieder einspielen, mit denselben Adressen", () => {
    const again = seedDemoContent();
    expect(again.people.created).toBe(14);
    expect(again.essays.created).toBe(8);
    expect(again.featured).toBe("Die Maschine zweifelt nicht");
    expect(essaySlug("Die Maschine zweifelt nicht")).toBe("die-maschine-zweifelt-nicht");
    expect(essaySlug("Wem gehört die Aufmerksamkeit?")).toBe("wem-gehoert-die-aufmerksamkeit");
  }, 30_000);
});
