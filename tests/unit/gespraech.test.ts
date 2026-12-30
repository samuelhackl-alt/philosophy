import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";

/** Wer angemeldet ist, wenn eine Server Action fragt. */
const session = vi.hoisted(() => ({ viewer: null as { id: string; isAdmin: boolean } | null }));
vi.mock("@/server/auth/viewer", () => ({ getViewer: async () => session.viewer }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }) }));

import { loadRepliesPage } from "@/app/_actions/stream";
import { POLL_MS, quotaText, regenerationText } from "@/components/agent/agent-rules";
import { afterShareHref } from "@/components/compose/logic";
import { describeNotification } from "@/components/notifications/logic";
import { afterDeleteHref, canExpandToEssay, deletedMessage, postNoun, postTitle, remainingChars, resonanceName } from "@/components/post/post-menu-rules";
import { db, schema } from "@/db";
import { newId } from "@/lib/ids";
import { excerpt } from "@/lib/text";
import { listNotifications } from "@/server/notifications";
import { createThinkle, hidePost } from "@/server/posts/mutations";
import { REPLY_PAGE_SIZE, getPost, getPostsByIds, getThread, listReplies } from "@/server/posts/queries";
import { resetAllRateLimits } from "@/server/rate-limit";

import { makeUser } from "../helpers/factories";

/** Regeln der Thinkle-Seite und des Gesprächs, die ohne Oberfläche auskommen. */

const thinkle = { kind: "text", isReply: false, agentRole: null } as const;
const reply = { kind: "audio", isReply: true, agentRole: null } as const;
const essay = { kind: "essay", isReply: false, agentRole: null } as const;
const replik = { kind: "essay", isReply: true, agentRole: null } as const;
const agent = { kind: "text", isReply: true, agentRole: "rueckfrage" } as const;

describe("postNoun", () => {
  it("nennt jede Art von Beitrag beim richtigen Namen", () => {
    expect(postNoun(thinkle).label).toBe("Thinkle");
    expect(postNoun(reply).label).toBe("Antwort");
    expect(postNoun(essay).label).toBe("Essay");
    expect(postNoun(replik).label).toBe("Replik");
    expect(postNoun(agent).label).toBe("KI-Beitrag");
  });

  it("beugt richtig für die Sätze der Oberfläche", () => {
    expect(`${postNoun(thinkle).capital} löschen?`).toBe("Die Thinkle löschen?");
    expect(`Mehr zu ${postNoun(essay).dative}`).toBe("Mehr zu diesem Essay");
    expect(`Rund um ${postNoun(agent).accusative}`).toBe("Rund um diesen KI-Beitrag");
    expect(`Rund um ${postNoun(reply).accusative}`).toBe("Rund um diese Antwort");
  });

  it("meldet das Löschen als ganzen Satz", () => {
    expect(deletedMessage(thinkle)).toBe("Die Thinkle ist gelöscht.");
    expect(deletedMessage(reply)).toBe("Die Antwort ist gelöscht.");
    expect(deletedMessage(essay)).toBe("Der Essay ist gelöscht.");
    expect(deletedMessage(replik)).toBe("Die Replik ist gelöscht.");
    expect(deletedMessage(agent)).toBe("Der KI-Beitrag ist gelöscht.");
  });
});

describe("canExpandToEssay", () => {
  it("gilt nur für eine Thinkle, die keine Antwort und kein KI-Beitrag ist", () => {
    expect(canExpandToEssay(thinkle)).toBe(true);
    expect(canExpandToEssay({ kind: "video", isReply: false, agentRole: null })).toBe(true);
    expect(canExpandToEssay(reply)).toBe(false);
    expect(canExpandToEssay(essay)).toBe(false);
    expect(canExpandToEssay(agent)).toBe(false);
  });
});

describe("afterDeleteHref", () => {
  const top = { id: "a1", href: "/t/a1", replyToId: null, rootId: null };
  const answer = { id: "b2", href: "/t/b2", replyToId: "a1", rootId: "a1" };
  const orphan = { id: "c3", href: "/t/c3", replyToId: null, rootId: "a1" };

  it("bleibt in Listen und im Gespräch, wo man ist", () => {
    expect(afterDeleteHref(top, "/")).toBeNull();
    expect(afterDeleteHref(answer, "/t/a1")).toBeNull();
    expect(afterDeleteHref(answer, "/koepfe/helene")).toBeNull();
  });

  it("führt von der Seite des gelöschten Beitrags zum Beitrag davor oder in den Denkraum", () => {
    expect(afterDeleteHref(top, "/t/a1")).toBe("/");
    expect(afterDeleteHref(answer, "/t/b2")).toBe("/t/a1");
    expect(afterDeleteHref(orphan, "/t/c3")).toBe("/t/a1");
  });

  it("führt von der Leseansicht eines gelöschten Essays in den Denkraum", () => {
    expect(afterDeleteHref({ id: "e5", href: "/essay/ueber-zeit", replyToId: null, rootId: null }, "/essay/ueber-zeit")).toBe("/");
  });
});

describe("postTitle", () => {
  const author = { displayName: "Helene Brandt" };

  it("zitiert den Anfang des Gedankens", () => {
    expect(postTitle({ ...thinkle, body: "Wissen kostet etwas.", author }, excerpt)).toBe("„Wissen kostet etwas.“ – Helene Brandt");
  });

  it("kürzt lange Gedanken an einer Wortgrenze", () => {
    const title = postTitle({ ...thinkle, body: "Eine Antwort, die nichts kostet, ist noch kein Wissen. Wissen fängt dort an, wo ich für einen Satz geradestehen muss.", author }, excerpt);
    expect(title.startsWith("„Eine Antwort, die nichts kostet")).toBe(true);
    expect(title.endsWith("…“ – Helene Brandt")).toBe(true);
    expect(title.length).toBeLessThan(90);
  });

  it("benennt Aufnahmen ohne Beschreibung nach ihrer Art", () => {
    expect(postTitle({ kind: "audio", isReply: false, agentRole: null, body: "", author }, excerpt)).toBe("Audio von Helene Brandt");
    expect(postTitle({ kind: "video", isReply: true, agentRole: null, body: "", author }, excerpt)).toBe("Antwort als Video von Helene Brandt");
  });

  it("kennzeichnet KI-Beiträge schon im Titel", () => {
    const title = postTitle({ ...agent, body: "Vor wem steht jemand gerade?", author }, excerpt);
    expect(title).toBe("KI-Agent: „Vor wem steht jemand gerade?“ – freigegeben von Helene Brandt");
  });
});

describe("remainingChars", () => {
  it("zeigt die Zahl erst nahe der Grenze", () => {
    expect(remainingChars(0, 600)).toEqual({ left: 600, show: false, over: false });
    expect(remainingChars(509, 600).show).toBe(false);
    expect(remainingChars(510, 600)).toEqual({ left: 90, show: true, over: false });
    expect(remainingChars(600, 600)).toEqual({ left: 0, show: true, over: false });
  });

  it("meldet zu lange Texte", () => {
    expect(remainingChars(612, 600)).toEqual({ left: -12, show: true, over: true });
  });

  it("zeigt bei kleinen Grenzen mindestens die letzten 20 Zeichen an", () => {
    expect(remainingChars(79, 100).show).toBe(false);
    expect(remainingChars(80, 100).show).toBe(true);
  });
});

describe("resonanceName", () => {
  it("sagt, was der Knopf tut, und enthält Wort für Wort, was auf ihm steht (Zahl und „Resonanz“)", () => {
    // Auf dem Knopf steht „8 Resonanz“: wer das ausspricht (Sprachsteuerung), muss ihn damit treffen.
    expect(resonanceName(false, 8)).toBe("Resonanz geben. Bisher 8 Resonanz.");
    expect(resonanceName(true, 9)).toBe("Resonanz zurücknehmen. Jetzt 9 Resonanz.");
    expect(resonanceName(false, 1234)).toContain("1.234 Resonanz");
    expect(resonanceName(false, 0)).toBe("Resonanz geben. Bisher 0 Resonanz.");
  });
});

describe("Texte des KI-Agenten", () => {
  it("fragt alle anderthalb Sekunden nach", () => {
    expect(POLL_MS).toBe(1500);
  });

  it("nennt das verbleibende Tageskontingent", () => {
    expect(quotaText({ limit: 5, remaining: 3 })).toBe("Heute noch 3 von 5 Entwürfen möglich.");
    expect(quotaText({ limit: 5, remaining: 0 })).toBe("Für heute sind alle 5 Entwürfe verbraucht. Morgen geht es weiter.");
  });

  it("sagt, wie oft sich ein Entwurf noch neu erzeugen lässt", () => {
    expect(regenerationText(2)).toBe("Noch 2 neue Versuche möglich.");
    expect(regenerationText(1)).toBe("Noch 1 neuer Versuch möglich.");
    expect(regenerationText(0)).toBe("Neu erzeugen ist für diesen Entwurf aufgebraucht.");
  });
});

describe("Gespräch mit mehr Antworten, als auf eine Seite passen", () => {
  type Person = { id: string; isAdmin: boolean };
  const TOTAL = 120;
  const DAY = 24 * 60 * 60 * 1000;
  let asker: Person, voice: Person, member: Person, other: Person;
  let root: string;
  /** Die Antworten, wie das Gespräch sie zeigen soll: älteste zuerst, bei gleichem Zeitpunkt nach Kennung. */
  let expected: string[];

  function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
    if (!result.ok) throw new Error(`unerwarteter Fehler: ${JSON.stringify(result)}`);
    return result as Extract<T, { ok: true }>;
  }

  /** Legt eine veröffentlichte Antwort direkt in der Datenbank an (schnell, mit festem Zeitpunkt). */
  function insertReply(authorId: string, publishedAt: number, overrides: Partial<typeof schema.posts.$inferInsert> = {}): string {
    const id = newId();
    db.insert(schema.posts)
      .values({ id, authorId, kind: "text", status: "published", body: `Antwort ${id}`, isReply: true, replyToId: root, rootId: root, createdAt: publishedAt, publishedAt, ...overrides })
      .run();
    return id;
  }

  /** Geht mit dem Cursor durch alle Seiten. */
  function walk(viewer: Person | null, options: { withoutEssays?: boolean } = {}): { ids: string[]; pages: number } {
    const ids: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = listReplies({ postId: root, viewer, cursor, ...options });
      ids.push(...page.posts.map((post) => post.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 20);
    return { ids, pages };
  }

  beforeAll(() => {
    asker = makeUser("fragerin");
    voice = makeUser("vielstimme");
    member = makeUser("mitglied");
    other = makeUser("andere");
    root = must(createThinkle({ authorId: asker.id, kind: "text", body: "Worüber lohnt es sich, lange zu streiten?" })).id;
    // Drei Tage alt, je sieben im selben Augenblick: dann entscheidet die Kennung über die Reihenfolge.
    const base = Date.now() - 3 * DAY;
    const rows = Array.from({ length: TOTAL }, (_, index) => {
      const at = base + Math.floor(index / 7) * 1000;
      return { id: insertReply(voice.id, at), at };
    });
    expected = rows.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).map((row) => row.id);
  });

  it("zeigt die erste Seite im Verlauf und nennt die Zahl aller Antworten", () => {
    const thread = getThread(root, null)!;
    expect(thread.replies.map((reply) => reply.id)).toEqual(expected.slice(0, REPLY_PAGE_SIZE));
    expect(thread.replyCursor).toMatch(/^\d+_[a-z0-9]+$/);
    expect(thread.repliesContinued).toBe(false);
    expect(thread.ownReplies).toEqual([]);
    // Die Überschrift zählt, was es gibt – nicht, was geladen ist.
    expect(thread.replyTotal).toBe(TOTAL);
    expect(thread.post.replyCount).toBe(TOTAL);
    expect(getPost(root, null)!.replyCount).toBe(TOTAL);
  });

  it("„Mehr laden“ geht mit dem Cursor durch alle Antworten – ohne Lücke, ohne Doppelte", () => {
    const all = walk(null);
    expect(all.pages).toBe(3);
    expect(all.ids).toEqual(expected);

    // Die zweite Seite über die Adresse (`?vor=`): beginnt hinter der ersten und sagt das auch.
    const first = getThread(root, null)!;
    const second = getThread(root, null, { replyCursor: first.replyCursor })!;
    expect(second.replies.map((reply) => reply.id)).toEqual(expected.slice(REPLY_PAGE_SIZE, 2 * REPLY_PAGE_SIZE));
    expect(second.repliesContinued).toBe(true);
    expect(second.replyTotal).toBe(TOTAL);

    // Ein Cursor hinter dem Ende oder in fremder Form: das Gespräch beginnt von vorn.
    for (const cursor of ["99999999999999_zzzzzzzz", "kaputt", "12_ab'--"]) {
      const again = getThread(root, null, { replyCursor: cursor })!;
      expect(again.replies[0]!.id).toBe(expected[0]);
      expect(again.repliesContinued).toBe(false);
    }
    // Ein Cursor vor dem Anfang (ausgedachter Link): Hinter ihm stehen alle Antworten – das ist die erste
    // Seite, nicht „weiter hinten im Gespräch“.
    for (const cursor of ["0_aaaaaa", "1_aaaaaaaa"]) {
      const early = getThread(root, null, { replyCursor: cursor })!;
      expect(early.replies.map((reply) => reply.id)).toEqual(expected.slice(0, REPLY_PAGE_SIZE));
      expect(early.repliesContinued).toBe(false);
      expect(early.replyCursor).toBe(first.replyCursor);
    }
    // Genau hinter der ersten Antwort: Davor steht eine – der Hinweis stimmt.
    const afterFirst = getThread(root, null, { replyCursor: `${first.replies[0]!.publishedAt}_${first.replies[0]!.id}` })!;
    expect(afterFirst.replies[0]!.id).toBe(expected[1]);
    expect(afterFirst.repliesContinued).toBe(true);
  });

  it("die eigene neue Antwort steht sofort da, auch wenn ihre Seite noch nicht geladen ist", () => {
    const mine = must(createThinkle({ authorId: member.id, kind: "text", body: "Meine Antwort von eben.", replyToId: root })).id;

    const seen = getThread(root, member)!;
    expect(seen.replies.map((reply) => reply.id)).toEqual(expected.slice(0, REPLY_PAGE_SIZE));
    expect(seen.ownReplies.map((reply) => reply.id)).toEqual([mine]);
    expect(seen.ownReplies[0]!.viewer.isAuthor).toBe(true);
    expect(seen.replyTotal).toBe(TOTAL + 1);
    // Wohin der Composer nach dem Teilen führt, gibt es auf der Seite also wirklich.
    expect(afterShareHref(mine, { href: seen.post.href })).toBe(`/t/${root}#beitrag-${mine}`);

    // Andere und Gäste sehen sie dort, wo sie im Verlauf steht: am Ende.
    expect(getThread(root, other)!.ownReplies).toEqual([]);
    expect(getThread(root, null)!.ownReplies).toEqual([]);
    expect(walk(null).ids.at(-1)).toBe(mine);

    // Erreicht die Liste die eigene Antwort, steht sie nur einmal da.
    const secondCursor = listReplies({ postId: root, viewer: member, cursor: seen.replyCursor }).nextCursor;
    const last = getThread(root, member, { replyCursor: secondCursor })!;
    expect(last.replies.map((reply) => reply.id)).toContain(mine);
    expect(last.replyCursor).toBeNull();
    expect(last.ownReplies).toEqual([]);

    // Auf der zweiten Seite steht sie wieder darunter – eigene Antworten davor aber nicht.
    const early = insertReply(member.id, Date.now() - 3 * DAY - 5000);
    const second = getThread(root, member, { replyCursor: seen.replyCursor })!;
    expect(second.ownReplies.map((reply) => reply.id)).toEqual([mine]);
    expect(getThread(root, member)!.replies[0]!.id).toBe(early);
    db.delete(schema.posts).where(eq(schema.posts.id, early)).run();

    // Was älter ist als ein Tag, wartet auf seiner Seite; mehr als fünf eigene stehen nie vorab da.
    const old = insertReply(member.id, Date.now() - 2 * DAY);
    expect(getThread(root, member)!.ownReplies.map((reply) => reply.id)).toEqual([mine]);
    const more = Array.from({ length: 6 }, (_, index) => insertReply(member.id, Date.now() + 10 + index));
    expect(getThread(root, member)!.ownReplies.map((reply) => reply.id)).toEqual(more.slice(1));
    for (const id of [old, ...more]) db.delete(schema.posts).where(eq(schema.posts.id, id)).run();
    db.delete(schema.posts).where(eq(schema.posts.id, mine)).run();
  });

  it("die Mitteilung über eine Antwort führt auf deren eigene Seite, nicht auf einen Anker im Gespräch", () => {
    const answer = must(createThinkle({ authorId: other.id, kind: "text", body: "Eine Antwort weit hinten im Gespräch.", replyToId: root })).id;
    // Auf der ersten Seite des Gesprächs steht sie nicht …
    expect(getThread(root, asker)!.replies.map((reply) => reply.id)).not.toContain(answer);
    // … die Mitteilung zeigt deshalb auf die Antwort selbst.
    const note = listNotifications(asker.id).find((entry) => entry.type === "reply" && entry.postId === answer)!;
    const post = getPostsByIds([answer], asker)[0]!;
    expect(describeNotification(note, post).href).toBe(`/t/${answer}`);
    expect(getThread(answer, asker)!.ancestors.map((entry) => entry.id)).toEqual([root]);
    db.delete(schema.posts).where(eq(schema.posts.id, answer)).run();
  });

  it("was nicht öffentlich ist, fehlt auf jeder Seite und in der Zahl", () => {
    const blocked = makeUser("gesperrte_stimme");
    const fromBlocked = insertReply(blocked.id, Date.now() - 2 * DAY);
    const hidden = insertReply(voice.id, Date.now() - 2 * DAY + 1);
    expect(getThread(root, null)!.replyTotal).toBe(TOTAL + 2);

    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, blocked.id)).run();
    must(hidePost(hidden, "Probe"));
    const all = walk(null);
    expect(all.ids).toEqual(expected);
    expect(getThread(root, null)!.replyTotal).toBe(all.ids.length);
    for (const id of [fromBlocked, hidden]) db.delete(schema.posts).where(eq(schema.posts.id, id)).run();
  });

  it("die Leseansicht eines Essays zählt und blättert ohne Repliken", () => {
    const replik = insertReply(voice.id, Date.now() - 3 * DAY - 9000, { kind: "essay", body: "Auszug der Replik." });
    db.insert(schema.essays).values({ postId: replik, slug: "eine-replik", title: "Eine Replik", draftUpdatedAt: Date.now(), updatedAt: Date.now() }).run();

    // Im Gespräch einer Thinkle ist die Replik eine Antwort wie jede andere (hier: die älteste).
    const withEssays = getThread(root, null)!;
    expect(withEssays.replies[0]!.id).toBe(replik);
    expect(withEssays.replyTotal).toBe(TOTAL + 1);

    const without = getThread(root, null, { withoutEssays: true })!;
    expect(without.replies[0]!.id).toBe(expected[0]);
    expect(without.replyTotal).toBe(TOTAL);
    expect(walk(null, { withoutEssays: true }).ids).toEqual(expected);
    db.delete(schema.posts).where(eq(schema.posts.id, replik)).run();
  });

  it("der KI-Agent bekommt die neuesten Antworten, nicht die erste Seite", () => {
    const latest = getThread(root, null, { replies: "latest", replyLimit: 12 })!;
    expect(latest.replies.map((reply) => reply.id)).toEqual(expected.slice(-12));
    expect(latest.replyTotal).toBe(TOTAL);
    expect(latest.replyCursor).toBeNull();
    // Wer nur wissen will, ob es den Beitrag gibt, lädt keine Antworten.
    expect(getThread(root, null, { replies: "none" })).toMatchObject({ replies: [], replyTotal: TOTAL });
  });

  it("die Server Action hinter „Mehr laden“ liefert die nächste Seite – nur zu einem Beitrag, den man sehen darf", async () => {
    resetAllRateLimits();
    session.viewer = null;
    const first = getThread(root, null)!;
    const next = await loadRepliesPage(root, false, first.replyCursor!);
    expect(next.ok && next.posts.map((post) => post.id)).toEqual(expected.slice(REPLY_PAGE_SIZE, 2 * REPLY_PAGE_SIZE));
    expect(next.ok && next.nextCursor).toMatch(/^\d+_[a-z0-9]+$/);

    // Eingaben, die nicht passen, lesen nichts.
    expect((await loadRepliesPage(root, false, "")).ok).toBe(false);
    expect((await loadRepliesPage("x".repeat(60), false, first.replyCursor!)).ok).toBe(false);
    expect((await loadRepliesPage(root, "ja" as unknown as boolean, first.replyCursor!)).ok).toBe(false);

    // Ein ausgeblendeter Beitrag hat für andere kein Gespräch mehr; die Verfasserin sieht es weiter.
    must(hidePost(root, "Probe"));
    expect((await loadRepliesPage(root, false, first.replyCursor!)).ok).toBe(false);
    session.viewer = asker;
    expect((await loadRepliesPage(root, false, first.replyCursor!)).ok).toBe(true);
    session.viewer = null;
  });
});
