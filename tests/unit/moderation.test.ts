import { type ChildProcess, spawn } from "node:child_process";

import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { limits } from "@/config/site";
import { databaseFile, db, getSqlite, schema } from "@/db";
import { newId } from "@/lib/ids";
import { syncAllRoles } from "@/server/auth/accounts";
import { hashSecret, wasEndedBySuspension } from "@/server/auth/session";
import {
  countOpenReports,
  createReport,
  createTopic,
  deleteTopic,
  dismissReport,
  hidePostAsAdmin,
  listAccounts,
  listHiddenPosts,
  listReports,
  listTopicsForAdmin,
  reinstateAccount,
  REPORT_DETAILS_RAW_MAX,
  resolveReport,
  suspendAccount,
  unhidePostAsAdmin,
  updateTopic,
} from "@/server/moderation";
import { listNotifications } from "@/server/notifications";
import { createThinkle } from "@/server/posts/mutations";
import { getPost, listByTopic } from "@/server/posts/queries";
import { recordPulse } from "@/server/presence";
import { RATE, resetAllRateLimits } from "@/server/rate-limit";
import { searchPosts } from "@/server/search/query";
import { listTopicRefs, listTopics } from "@/server/topics";

import { withEnv } from "../helpers/env";
import { makeUser } from "../helpers/factories";

type Person = { id: string; isAdmin: boolean };
let helene: Person, tariq: Person, emil: Person, admin: Person, zweiteLeitung: Person;

function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`unerwarteter Fehler: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}
function error(result: { ok: boolean; error?: string }): string {
  if (result.ok) throw new Error("Fehler erwartet, aber es hat geklappt");
  return result.error ?? "";
}
function thinkle(authorId: string, body: string): string {
  return must(createThinkle({ authorId, kind: "text", body })).id;
}
function report(reporterId: string, targetId: string, targetType: "post" | "user" = "post") {
  return createReport({ reporterId, targetType, targetId, reason: "spam", details: "" });
}
/** Verschiebt den Zeitpunkt einer Meldung, damit die Reihenfolge im Test feststeht. */
function backdate(reportId: string, ms: number) {
  db.update(schema.reports).set({ createdAt: Date.now() - ms }).where(eq(schema.reports.id, reportId)).run();
}
function statusOf(reportId: string) {
  return db.select().from(schema.reports).where(eq(schema.reports.id, reportId)).get()!;
}

beforeAll(() => {
  helene = makeUser("helene", { displayName: "Helene Brandt" });
  tariq = makeUser("tariq", { displayName: "Tariq Özdemir" });
  emil = makeUser("emil");
  admin = makeUser("leitung", { role: "admin" });
  zweiteLeitung = makeUser("leitung2", { role: "admin" });
  listTopicRefs();
});

beforeEach(() => {
  resetAllRateLimits();
  db.delete(schema.reports).run();
});

describe("Melden", () => {
  it("nimmt eine Meldung zu einem Beitrag und zu einem Konto an", () => {
    const post = thinkle(helene.id, "Ein gemeldeter Gedanke.");
    const first = must(createReport({ reporterId: tariq.id, targetType: "post", targetId: post, reason: "beleidigung", details: "  Zeile eins.\r\n\r\n\r\n\r\nZeile zwei.  " }));
    expect(statusOf(first.id)).toMatchObject({ status: "open", reason: "beleidigung", details: "Zeile eins.\n\nZeile zwei.", reporterId: tariq.id });
    must(report(tariq.id, helene.id, "user"));
    // Eine Meldung blendet nichts aus.
    expect(getPost(post, null)).not.toBeNull();
  });

  it("prüft Grund, Ziel und Länge der Erläuterung", () => {
    const post = thinkle(helene.id, "Noch ein Gedanke.");
    expect(error(createReport({ reporterId: tariq.id, targetType: "post", targetId: post, reason: "unsinn" as never }))).toContain("Grund");
    expect(error(createReport({ reporterId: tariq.id, targetType: "thema" as never, targetId: post, reason: "spam" }))).toBeTruthy();
    expect(error(createReport({ reporterId: tariq.id, targetType: "post", targetId: "x' OR 1=1", reason: "spam" }))).toBeTruthy();
    expect(error(createReport({ reporterId: tariq.id, targetType: "post", targetId: post, reason: "spam", details: "x".repeat(limits.reportDetailsChars + 1) }))).toContain(String(limits.reportDetailsChars));
    must(createReport({ reporterId: tariq.id, targetType: "post", targetId: post, reason: "spam", details: "x".repeat(limits.reportDetailsChars) }));
    expect(error(createReport({ reporterId: emil.id, targetType: "post", targetId: post, reason: "sonstiges", details: "   " }))).toContain("Beschreib");
    expect(db.select().from(schema.reports).all()).toHaveLength(1);
  });

  it("lässt nichts Eigenes melden", () => {
    const post = thinkle(helene.id, "Mein eigener Gedanke.");
    expect(error(report(helene.id, post))).toContain("Eigene Beiträge");
    expect(error(report(helene.id, helene.id, "user"))).toContain("eigenes Konto");
  });

  it("lässt je Mitglied und Ziel nur eine offene Meldung zu", () => {
    const post = thinkle(helene.id, "Ein doppelt gemeldeter Gedanke.");
    const first = must(report(tariq.id, post));
    expect(error(report(tariq.id, post))).toContain("bereits gemeldet");
    // Ein anderes Mitglied darf denselben Beitrag melden.
    must(report(emil.id, post));
    // Nach der Bearbeitung ist eine neue Meldung wieder möglich.
    must(dismissReport(first.id, admin.id));
    must(report(tariq.id, post));
    // Dieselbe Kennung als Konto ist ein anderes Ziel.
    must(report(tariq.id, helene.id, "user"));
    expect(error(report(tariq.id, helene.id, "user"))).toContain("bereits gemeldet");
  });

  it("nimmt nur Meldungen zu öffentlich Sichtbarem an", () => {
    expect(error(report(tariq.id, "gibtesnicht234"))).toContain("gibt es nicht mehr");
    expect(error(report(tariq.id, "gibtesnicht234", "user"))).toContain("gibt es nicht mehr");
    const post = thinkle(helene.id, "Ein bald verborgener Gedanke.");
    must(hidePostAsAdmin(post, admin.id, "Test der Moderation"));
    expect(error(report(tariq.id, post))).toContain("gibt es nicht mehr");
    const gesperrt = makeUser(`gesperrt${newId(4)}`, { status: "suspended" });
    expect(error(report(tariq.id, gesperrt.id, "user"))).toContain("gibt es nicht mehr");
    // Gesperrte Konten melden nichts.
    const anderer = thinkle(helene.id, "Ein Gedanke für alle.");
    expect(error(report(gesperrt.id, anderer))).toBeTruthy();
    expect(error(report("unbekannt12345", anderer))).toBeTruthy();
  });

  it("begrenzt die Zahl der Meldungen pro Stunde", () => {
    const posts = Array.from({ length: RATE.reportPerUser.limit + 1 }, (_, index) => thinkle(helene.id, `Gedanke Nummer ${index}.`));
    for (const post of posts.slice(0, RATE.reportPerUser.limit)) must(report(tariq.id, post));
    expect(error(report(tariq.id, posts[RATE.reportPerUser.limit]!))).toContain("Versuch es");
  });

  it("zählt auch abgelehnte Versuche – die Grenze greift vor aller Arbeit", () => {
    const post = thinkle(helene.id, "Ein Gedanke, um den es geht.");
    // Zehn Versuche, die alle scheitern (Ziel gibt es nicht, eigenes Konto, ungültiger Grund) …
    for (let index = 0; index < RATE.reportPerUser.limit; index++) {
      const attempt =
        index % 3 === 0
          ? report(emil.id, "gibtesnicht234")
          : index % 3 === 1
            ? report(emil.id, emil.id, "user")
            : createReport({ reporterId: emil.id, targetType: "post", targetId: post, reason: "unsinn" as never });
      expect(error(attempt)).not.toContain("Versuch es");
    }
    // … verbrauchen die Grenze: der elfte wird nicht mehr geprüft, auch wenn er in Ordnung wäre.
    expect(error(report(emil.id, post))).toContain("Versuch es");
    expect(db.select().from(schema.reports).all()).toHaveLength(0);
    // Andere Mitglieder sind davon nicht betroffen; wer nicht angemeldet ist, verbraucht nichts.
    for (let index = 0; index < 20; index++) expect(error(report("unbekannt12345", post))).toContain("Melde dich an");
    must(report(tariq.id, post));
  });

  it("sieht sich eine riesige Erläuterung gar nicht erst an", () => {
    const post = thinkle(helene.id, "Ein Gedanke mit langer Meldung.");
    const started = performance.now();
    // 200 000 Leerzeichen und ein Buchstabe: früher stand der Server dafür viele Sekunden still.
    expect(error(createReport({ reporterId: tariq.id, targetType: "post", targetId: post, reason: "spam", details: `${" ".repeat(200_000)}x` }))).toContain(String(limits.reportDetailsChars));
    expect(error(createReport({ reporterId: tariq.id, targetType: "post", targetId: post, reason: "spam", details: "ä".repeat(1_900_000) }))).toContain(String(limits.reportDetailsChars));
    // Gerade noch angesehen: viel Leerraum, wenig Text – das ist nach dem Aufräumen kurz genug.
    const padded = must(createReport({ reporterId: tariq.id, targetType: "post", targetId: post, reason: "spam", details: `Kurz.${" \n".repeat(1500)}Ende.` }));
    expect(statusOf(padded.id).details).toBe("Kurz.\n\nEnde.");
    expect(performance.now() - started).toBeLessThan(1000);
    expect(REPORT_DETAILS_RAW_MAX).toBeLessThanOrEqual(limits.reportDetailsChars * 4);
  });
});

describe("Moderation: Rechte", () => {
  it("prüft die Rolle bei jeder Funktion in der Datenbank", () => {
    const post = thinkle(helene.id, "Ein Gedanke unter Aufsicht.");
    const id = must(report(tariq.id, post)).id;
    const topic = listTopicRefs()[0]!;
    const attempts = [
      listReports(tariq.id),
      resolveReport(id, tariq.id, { hide: true }),
      dismissReport(id, tariq.id),
      hidePostAsAdmin(post, tariq.id, "Ich mag das nicht"),
      unhidePostAsAdmin(post, tariq.id),
      listHiddenPosts(tariq.id),
      listAccounts(tariq.id),
      suspendAccount(helene.id, tariq.id),
      reinstateAccount(helene.id, tariq.id),
      createTopic(tariq.id, { name: "Unfug", hue: 10 }),
      updateTopic(topic.id, tariq.id, { name: "Unfug" }),
      deleteTopic(topic.id, tariq.id),
      listTopicsForAdmin(tariq.id),
      listReports(""),
      listReports("gibtesnicht234"),
    ];
    for (const attempt of attempts) expect(error(attempt)).toContain("Moderationsrechte");
    expect(countOpenReports(tariq.id)).toBe(0);
    expect(statusOf(id).status).toBe("open");
    expect(getPost(post, null)).not.toBeNull();

    // Eine gesperrte oder herabgestufte Moderation verliert die Rechte sofort.
    const ehemals = makeUser(`ehemals${newId(4)}`, { role: "admin" });
    must(listReports(ehemals.id));
    db.update(schema.users).set({ role: "member" }).where(eq(schema.users.id, ehemals.id)).run();
    expect(error(listReports(ehemals.id))).toContain("Moderationsrechte");
    db.update(schema.users).set({ role: "admin", status: "suspended" }).where(eq(schema.users.id, ehemals.id)).run();
    expect(error(resolveReport(id, ehemals.id, { hide: true }))).toContain("Moderationsrechte");
  });
});

describe("Moderation: Meldungen bearbeiten", () => {
  it("zeigt in der Warteschlange Ziel, meldendes Mitglied, Zahl offener Meldungen und die KI-Empfehlung", () => {
    const post = thinkle(helene.id, "Ein Gedanke in der Warteschlange.");
    const first = must(createReport({ reporterId: tariq.id, targetType: "post", targetId: post, reason: "plagiat", details: "Steht so bei Arendt." })).id;
    backdate(first, 3000);
    backdate(must(report(emil.id, post)).id, 2000);
    must(report(emil.id, tariq.id, "user"));

    const now = Date.now();
    db.insert(schema.moderationReviews).values({ id: newId(), postId: post, trigger: "report", status: "ready", verdict: "kein_veto", rationale: "alt", createdAt: now - 1000 }).run();
    db.insert(schema.moderationReviews).values({ id: newId(), postId: post, reportId: first, trigger: "report", status: "ready", verdict: "veto", category: "plagiat", rationale: "Wörtliche Übernahme ohne Quelle.", model: "test", createdAt: now }).run();

    const queue = must(listReports(admin.id)).reports;
    expect(queue).toHaveLength(3);
    expect(countOpenReports(admin.id)).toBe(3);
    // Die älteste Meldung zuerst.
    expect(queue[0]).toMatchObject({
      id: first,
      reason: "plagiat",
      reasonLabel: "Plagiat oder fremder Text ohne Quelle",
      details: "Steht so bei Arendt.",
      status: "open",
      openCount: 2,
      reporter: { id: tariq.id, username: "tariq", displayName: "Tariq Özdemir" },
      resolvedBy: null,
    });
    const target = queue[0]!.target;
    if (target.type !== "post") throw new Error("Beitrag erwartet");
    expect(target.post).toMatchObject({ id: post, body: "Ein Gedanke in der Warteschlange.", author: { id: helene.id } });
    expect(target.review).toMatchObject({ verdict: "veto", category: "plagiat", rationale: "Wörtliche Übernahme ohne Quelle.", decision: null });

    const userTarget = queue[2]!.target;
    if (userTarget.type !== "user") throw new Error("Konto erwartet");
    expect(userTarget.account).toMatchObject({ id: tariq.id, username: "tariq", status: "active", openReportCount: 1 });
    expect(queue[2]!.openCount).toBe(1);
  });

  it("blättert durch die Warteschlange", () => {
    const post = thinkle(helene.id, "Viel gemeldet.");
    const reporters = Array.from({ length: 5 }, (_, index) => makeUser(`melder${index}${newId(4)}`));
    const ids = reporters.map((reporter) => must(report(reporter.id, post)).id);
    // gleiche Zeitpunkte sind möglich: die Reihenfolge muss trotzdem vollständig und ohne Doppelte sein
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { reports: Array<{ id: string }>; nextCursor: string | null } = must(listReports(admin.id, { limit: 2, cursor }));
      seen.push(...page.reports.map((entry) => entry.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.sort()).toEqual([...ids].sort());
  });

  it("blendet auf Entscheidung aus, benachrichtigt und schließt alle offenen Meldungen zum Ziel", () => {
    const post = thinkle(helene.id, "Ein Gedanke über Wolkenkuckucksheimat.");
    const other = thinkle(helene.id, "Ein unbeteiligter Gedanke.");
    const first = must(report(tariq.id, post)).id;
    const second = must(report(emil.id, post)).id;
    const unrelated = must(report(emil.id, other)).id;
    const before = listNotifications(helene.id).filter((entry) => entry.type === "hidden").length;

    expect(must(resolveReport(first, admin.id, { hide: true, reason: "  Werbung für ein\nProdukt " }))).toMatchObject({ closed: 2, hidden: true });

    expect(getPost(post, null)).toBeNull();
    expect(getPost(post, helene)).toMatchObject({ status: "hidden", hiddenReason: "Werbung für ein Produkt" });
    expect(searchPosts("wolkenkuckucksheimat", null).hits).toHaveLength(0);
    expect(statusOf(first)).toMatchObject({ status: "resolved", resolvedBy: admin.id });
    expect(statusOf(second)).toMatchObject({ status: "resolved", resolvedBy: admin.id });
    expect(statusOf(second).resolvedAt).toBeGreaterThan(0);
    expect(statusOf(unrelated).status).toBe("open");

    const hidden = listNotifications(helene.id).filter((entry) => entry.type === "hidden");
    expect(hidden).toHaveLength(before + 1);
    expect(hidden[0]!.postId).toBe(post);

    // Zweimal entscheiden geht nicht.
    expect(error(resolveReport(first, admin.id, { hide: true }))).toContain("bereits bearbeitet");
    expect(error(dismissReport(second, admin.id))).toContain("bereits bearbeitet");
    expect(error(resolveReport("gibtesnicht234", admin.id, { hide: false }))).toContain("gibt es nicht mehr");

    // In der Liste der erledigten Meldungen steht, wer entschieden hat.
    const closed = must(listReports(admin.id, { status: "resolved" })).reports;
    expect(closed.map((entry) => entry.id).sort()).toEqual([first, second].sort());
    expect(closed[0]!.resolvedBy).toMatchObject({ id: admin.id });
    expect(closed[0]!.openCount).toBe(0);
    const target = closed[0]!.target;
    expect(target.type === "post" && target.post?.status).toBe("hidden");
  });

  it("nimmt ohne eigene Begründung den Grund der Meldung", () => {
    const post = thinkle(helene.id, "Ein Gedanke ohne Begründung.");
    const id = must(createReport({ reporterId: tariq.id, targetType: "post", targetId: post, reason: "beleidigung" })).id;
    must(resolveReport(id, admin.id, { hide: true }));
    expect(getPost(post, helene)!.hiddenReason).toBe("Beleidigung oder Herabwürdigung");
  });

  it("kann eine Meldung als berechtigt abschließen, ohne auszublenden", () => {
    const post = thinkle(helene.id, "Ein Gedanke, der bleibt.");
    const id = must(report(tariq.id, post)).id;
    expect(must(resolveReport(id, admin.id, { hide: false }))).toMatchObject({ closed: 1, hidden: false });
    expect(getPost(post, null)).not.toBeNull();

    const account = must(report(tariq.id, helene.id, "user")).id;
    expect(error(resolveReport(account, admin.id, { hide: true }))).toContain("sperren");
    expect(statusOf(account).status).toBe("open");
    must(resolveReport(account, admin.id, { hide: false }));
    expect(statusOf(account).status).toBe("resolved");
  });

  it("weist eine Meldung zurück – einzeln oder alle zum selben Ziel", () => {
    const post = thinkle(helene.id, "Ein zu Unrecht gemeldeter Gedanke.");
    const first = must(report(tariq.id, post)).id;
    const second = must(report(emil.id, post)).id;
    expect(must(dismissReport(first, admin.id))).toEqual({ ok: true, closed: 1 });
    expect(statusOf(first)).toMatchObject({ status: "dismissed", resolvedBy: admin.id });
    expect(statusOf(second).status).toBe("open");
    const third = must(report(tariq.id, post)).id;
    expect(must(dismissReport(second, admin.id, { all: true })).closed).toBe(2);
    expect(statusOf(third).status).toBe("dismissed");
    expect(getPost(post, null)).not.toBeNull();
    expect(must(listReports(admin.id, { status: "closed" })).reports).toHaveLength(3);
    expect(must(listReports(admin.id, { status: "dismissed" })).reports).toHaveLength(3);
    expect(must(listReports(admin.id)).reports).toHaveLength(0);
  });

  it("kommt mit gelöschten Zielen und gelöschten Konten zurecht", () => {
    const fluechtig = makeUser(`fluechtig${newId(4)}`);
    const post = thinkle(helene.id, "Ein Gedanke mit flüchtiger Meldung.");
    backdate(must(report(fluechtig.id, post)).id, 2000);
    must(report(tariq.id, fluechtig.id, "user"));
    db.delete(schema.users).where(eq(schema.users.id, fluechtig.id)).run();
    const queue = must(listReports(admin.id)).reports;
    expect(queue).toHaveLength(2);
    expect(queue[0]!.reporter).toBeNull();
    const gone = queue[1]!.target;
    expect(gone.type === "user" && gone.account).toBeNull();
    must(dismissReport(queue[1]!.id, admin.id));
  });
});

describe("Moderation: ausblenden ohne Meldung", () => {
  it("verlangt einen Grund, hält fest, wer ausgeblendet hat, und lässt sich zurücknehmen", () => {
    const post = thinkle(helene.id, "Ein Gedanke über Zimtsternphysik.");
    expect(error(hidePostAsAdmin(post, admin.id, "  "))).toContain("Grund");
    expect(error(hidePostAsAdmin("gibtesnicht234", admin.id, "Verstoß gegen die Richtlinien"))).toContain("gibt es nicht mehr");
    must(hidePostAsAdmin(post, admin.id, "Verstoß gegen die Richtlinien"));

    const hidden = must(listHiddenPosts(admin.id)).posts;
    const entry = hidden.find((item) => item.post.id === post)!;
    expect(entry.post).toMatchObject({ status: "hidden", hiddenReason: "Verstoß gegen die Richtlinien" });
    expect(entry.hiddenBy).toMatchObject({ id: admin.id, username: "leitung" });
    expect(entry.hiddenAt).toBeGreaterThan(0);
    expect(countOpenReports(admin.id)).toBe(0);

    // Noch einmal ausblenden erzeugt keine zweite Mitteilung und keinen zweiten Eintrag.
    const notes = listNotifications(helene.id).filter((item) => item.type === "hidden" && item.postId === post).length;
    must(hidePostAsAdmin(post, zweiteLeitung.id, "Anderer Grund"));
    expect(listNotifications(helene.id).filter((item) => item.type === "hidden" && item.postId === post)).toHaveLength(notes);
    expect(db.select().from(schema.reports).where(and(eq(schema.reports.targetId, post), eq(schema.reports.targetType, "post"))).all()).toHaveLength(1);

    must(unhidePostAsAdmin(post, admin.id));
    expect(getPost(post, null)).toMatchObject({ status: "published", hiddenReason: null });
    expect(searchPosts("zimtsternphysik", null).hits).toHaveLength(1);
    expect(must(listHiddenPosts(admin.id)).posts.some((item) => item.post.id === post)).toBe(false);
  });

  it("schließt dabei offene Meldungen zum Beitrag", () => {
    const post = thinkle(helene.id, "Ein gemeldeter und dann direkt ausgeblendeter Gedanke.");
    const id = must(report(tariq.id, post)).id;
    must(hidePostAsAdmin(post, admin.id, "Verstoß gegen die Richtlinien"));
    expect(statusOf(id)).toMatchObject({ status: "resolved", resolvedBy: admin.id });
    expect(db.select().from(schema.reports).where(eq(schema.reports.targetId, post)).all()).toHaveLength(1);
    must(unhidePostAsAdmin(post, admin.id));
  });
});

describe("Moderation: Konten", () => {
  it("listet Konten mit Suche und Filter", () => {
    const all = must(listAccounts(admin.id, { limit: 100 }));
    expect(all.total).toBe(all.accounts.length);
    const account = all.accounts.find((entry) => entry.id === helene.id)!;
    expect(account).toMatchObject({ username: "helene", email: "helene@example.org", role: "member", status: "active", emailVerified: false, isDemo: false });
    expect(account.postCount).toBeGreaterThan(0);

    expect(must(listAccounts(admin.id, { q: "ozdemir" })).accounts.map((entry) => entry.id)).toEqual([tariq.id]);
    expect(must(listAccounts(admin.id, { q: "TARIQ@example" })).accounts.map((entry) => entry.id)).toEqual([tariq.id]);
    expect(must(listAccounts(admin.id, { q: "%" })).total).toBe(all.total);
    expect(must(listAccounts(admin.id, { q: "gibtesnicht" })).accounts).toEqual([]);

    const paged = must(listAccounts(admin.id, { limit: 2, offset: 1 }));
    expect(paged.accounts.map((entry) => entry.id)).toEqual(all.accounts.slice(1, 3).map((entry) => entry.id));
    expect(paged.total).toBe(all.total);

    const suspended = must(listAccounts(admin.id, { status: "suspended", limit: 100 })).accounts;
    expect(suspended.every((entry) => entry.status === "suspended")).toBe(true);
  });

  it("sperrt ein Konto: Sitzungen enden, Beiträge und Profil verschwinden", () => {
    const stoerer = makeUser(`stoerer${newId(4)}`);
    const post = thinkle(stoerer.id, "Ein Gedanke über Pfefferminzmetaphysik.");
    const reportId = must(report(tariq.id, stoerer.id, "user")).id;
    const now = Date.now();
    db.insert(schema.sessions).values({ id: newId(), tokenHash: newId(32), userId: stoerer.id, createdAt: now, lastUsedAt: now, expiresAt: now + 60_000 }).run();
    recordPulse({ userId: stoerer.id });

    must(suspendAccount(stoerer.id, admin.id));

    expect(db.select().from(schema.users).where(eq(schema.users.id, stoerer.id)).get()!.status).toBe("suspended");
    expect(db.select().from(schema.sessions).where(eq(schema.sessions.userId, stoerer.id)).all()).toHaveLength(0);
    expect(db.select().from(schema.presence).where(eq(schema.presence.userId, stoerer.id)).all()).toHaveLength(0);
    expect(getPost(post, null)).toBeNull();
    expect(searchPosts("pfefferminzmetaphysik", null).hits).toHaveLength(0);
    expect(statusOf(reportId)).toMatchObject({ status: "resolved", resolvedBy: admin.id });
    // Wiederholen ändert nichts.
    must(suspendAccount(stoerer.id, admin.id));

    must(reinstateAccount(stoerer.id, admin.id));
    expect(getPost(post, null)).not.toBeNull();
    expect(searchPosts("pfefferminzmetaphysik", null).hits).toHaveLength(1);
    must(reinstateAccount(stoerer.id, admin.id));
  });

  it("merkt sich, welche Browser eine Sperre abgemeldet hat – nur solange die Sperre gilt", () => {
    const stoerer = makeUser(`stoerer${newId(4)}`);
    const unbeteiligt = makeUser(`ruhig${newId(4)}`);
    const now = Date.now();
    const session = (userId: string, secret: string) =>
      db.insert(schema.sessions).values({ id: newId(), tokenHash: hashSecret(secret), userId, createdAt: now, lastUsedAt: now, expiresAt: now + 60_000 }).run();
    session(stoerer.id, "geheimnis-telefon");
    session(stoerer.id, "geheimnis-rechner");
    session(unbeteiligt.id, "geheimnis-anderes-konto");
    expect(wasEndedBySuspension("geheimnis-telefon")).toBe(false);

    must(suspendAccount(stoerer.id, admin.id));

    // Die Sitzungen selbst sind fort; geblieben ist nur das Wissen, warum.
    expect(db.select().from(schema.sessions).where(eq(schema.sessions.userId, stoerer.id)).all()).toHaveLength(0);
    expect(wasEndedBySuspension("geheimnis-telefon")).toBe(true);
    expect(wasEndedBySuspension("geheimnis-rechner")).toBe(true);
    // Fremde, erfundene und leere Werte erfahren nichts.
    expect(wasEndedBySuspension("geheimnis-anderes-konto")).toBe(false);
    expect(wasEndedBySuspension("geraten")).toBe(false);
    expect(wasEndedBySuspension("")).toBe(false);
    // Mit einem solchen Wert lässt sich weder ein Passwort zurücksetzen noch eine Adresse bestätigen.
    const marks = db.select().from(schema.authTokens).where(eq(schema.authTokens.userId, stoerer.id)).all();
    expect(marks.map((mark) => mark.type)).toEqual(["suspended_session", "suspended_session"]);
    // Nach 30 Tagen ist der Vermerk abgelaufen.
    expect(wasEndedBySuspension("geheimnis-telefon", now + 31 * 24 * 60 * 60 * 1000)).toBe(false);

    must(reinstateAccount(stoerer.id, admin.id));
    expect(wasEndedBySuspension("geheimnis-telefon")).toBe(false);
    expect(db.select().from(schema.authTokens).where(eq(schema.authTokens.userId, stoerer.id)).all()).toHaveLength(0);
  });

  it("sperrt nie das eigene Konto und nie ein anderes Mitglied der Moderation", () => {
    expect(error(suspendAccount(admin.id, admin.id))).toContain("eigenes Konto");
    expect(error(suspendAccount(zweiteLeitung.id, admin.id))).toContain("Moderation");
    expect(error(suspendAccount("gibtesnicht234", admin.id))).toContain("gibt es nicht mehr");
    expect(error(reinstateAccount("gibtesnicht234", admin.id))).toContain("gibt es nicht mehr");
    expect(db.select().from(schema.users).where(eq(schema.users.id, zweiteLeitung.id)).get()!.status).toBe("active");
  });
});

describe("Moderation: Themen", () => {
  it("legt ein Thema an und ändert es", () => {
    const created = must(createTopic(admin.id, { name: "  Ökonomie der\nAufmerksamkeit ", description: " Wer bezahlt, wenn wir hinsehen. ", hue: 42 }));
    expect(created.slug).toBe("oekonomie-der-aufmerksamkeit");
    const topics = must(listTopicsForAdmin(admin.id)).topics;
    const topic = topics.find((entry) => entry.id === created.id)!;
    expect(topic).toMatchObject({ name: "Ökonomie der Aufmerksamkeit", description: "Wer bezahlt, wenn wir hinsehen.", hue: 42, postCount: 0, isCurated: false });
    expect(topic.position).toBe(Math.max(...topics.map((entry) => entry.position)));
    expect(topics.find((entry) => entry.slug === "zukunft")!.isCurated).toBe(true);

    must(updateTopic(created.id, admin.id, { name: "Aufmerksamkeit", hue: 300, position: 3 }));
    const after = must(listTopicsForAdmin(admin.id)).topics.find((entry) => entry.id === created.id)!;
    // Die Adresse bleibt stabil, auch wenn der Name sich ändert.
    expect(after).toMatchObject({ name: "Aufmerksamkeit", hue: 300, position: 3, slug: "oekonomie-der-aufmerksamkeit", description: "Wer bezahlt, wenn wir hinsehen." });
    must(updateTopic(created.id, admin.id, {}));
    must(updateTopic(created.id, admin.id, { name: "Aufmerksamkeit" }));
  });

  it("zählt „Beiträge“ wie die Themenseite – und daneben alles, was das Thema trägt und sein Entfernen verhindert", () => {
    const created = must(createTopic(admin.id, { name: "Zählweise", hue: 120 }));
    const row = () => must(listTopicsForAdmin(admin.id)).topics.find((entry) => entry.id === created.id)!;
    const onPage = () => ({
      counted: listTopics(null).find((entry) => entry.id === created.id)!.postCount,
      listed: listByTopic({ topicId: created.id, sort: "neu", viewer: null, limit: 50 }).posts.length,
    });
    expect(row()).toMatchObject({ postCount: 0, assignedCount: 0 });

    const top = must(createThinkle({ authorId: helene.id, kind: "text", body: "Ein sichtbarer Gedanke zur Zählweise.", topicIds: [created.id] })).id;
    must(createThinkle({ authorId: tariq.id, kind: "text", body: "Eine Antwort darauf.", replyToId: top, topicIds: [created.id] }));
    const hidden = must(createThinkle({ authorId: helene.id, kind: "text", body: "Dieser Gedanke wird ausgeblendet.", topicIds: [created.id] })).id;
    must(hidePostAsAdmin(hidden, admin.id, "Verstoß gegen die Richtlinien"));
    const gesperrt = makeUser(`gesperrt${newId(4)}`);
    must(createThinkle({ authorId: gesperrt.id, kind: "text", body: "Ein Gedanke eines später gesperrten Kontos.", topicIds: [created.id] }));
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, gesperrt.id)).run();
    const draft = newId();
    db.insert(schema.posts).values({ id: draft, authorId: helene.id, kind: "essay", status: "draft", body: "", createdAt: Date.now() }).run();
    db.insert(schema.postTopics).values({ postId: draft, topicId: created.id }).run();

    // Die Seite des Themas zeigt einen Beitrag; dieselbe Zahl steht in der Verwaltung.
    expect(onPage()).toEqual({ counted: 1, listed: 1 });
    expect(row().postCount).toBe(1);
    // Fünf Beiträge tragen das Thema: solange lässt es sich nicht entfernen.
    const assigned = db.select().from(schema.postTopics).where(eq(schema.postTopics.topicId, created.id)).all().length;
    expect(assigned).toBe(5);
    expect(row().assignedCount).toBe(assigned);
    expect(error(deleteTopic(created.id, admin.id))).toMatch(/^5\sBeiträge tragen dieses Thema\./);

    db.delete(schema.posts).where(inArray(schema.posts.id, db.select({ id: schema.postTopics.postId }).from(schema.postTopics).where(eq(schema.postTopics.topicId, created.id)))).run();
    expect(row()).toMatchObject({ postCount: 0, assignedCount: 0 });
    must(deleteTopic(created.id, admin.id));
  });

  it("prüft Name, Farbton und Position", () => {
    expect(error(createTopic(admin.id, { name: "X", hue: 10 }))).toContain("mindestens 2");
    expect(error(createTopic(admin.id, { name: "y".repeat(41), hue: 10 }))).toContain("höchstens 40");
    expect(error(createTopic(admin.id, { name: "Farbenlehre", hue: 360 }))).toContain("359");
    expect(error(createTopic(admin.id, { name: "Farbenlehre", hue: 12.5 }))).toContain("ganze Zahl");
    expect(error(createTopic(admin.id, { name: "Farbenlehre", hue: "rot" as never }))).toContain("Farbton");
    expect(error(createTopic(admin.id, { name: "Farbenlehre", hue: 10, position: -1 }))).toContain("Position");
    expect(error(createTopic(admin.id, { name: "Farbenlehre", hue: 10, description: "z".repeat(241) }))).toContain("240");
    expect(error(createTopic(admin.id, { name: "!!!", hue: 10 }))).toContain("Buchstaben");
    // Namen sind eindeutig – ohne Rücksicht auf Großschreibung und Akzente.
    expect(error(createTopic(admin.id, { name: "zukunft", hue: 10 }))).toContain("gibt es schon");
    expect(error(createTopic(admin.id, { name: "Asthetik", hue: 10 }))).toContain("gibt es schon");
    const zeit = listTopicRefs().find((topic) => topic.slug === "zeit")!;
    expect(error(updateTopic(zeit.id, admin.id, { name: "Zukunft" }))).toContain("heißt schon so");
    expect(error(updateTopic(zeit.id, admin.id, { hue: -1 }))).toContain("Farbton");
    expect(error(updateTopic("gibtesnicht", admin.id, { hue: 1 }))).toContain("gibt es nicht mehr");
  });

  it("entfernt kein Thema, das Beiträge trägt, und keines aus dem Grundbestand", () => {
    const created = must(createTopic(admin.id, { name: "Vorläufiges", hue: 77 }));
    const post = must(createThinkle({ authorId: helene.id, kind: "text", body: "Ein vorläufiger Gedanke.", topicIds: [created.id] })).id;
    expect(error(deleteTopic(created.id, admin.id))).toContain("Beitrag trägt");
    db.delete(schema.posts).where(eq(schema.posts.id, post)).run();
    must(deleteTopic(created.id, admin.id));
    expect(listTopicRefs().some((topic) => topic.id === created.id)).toBe(false);
    must(deleteTopic(created.id, admin.id));

    const zukunft = listTopicRefs().find((topic) => topic.slug === "zukunft")!;
    expect(error(deleteTopic(zukunft.id, admin.id))).toContain("Grundbestand");
  });
});

/**
 * ADMIN_EMAILS ist in den Tests „chefin@example.org“. Dieser Block steht am Ende der Datei: der
 * Abgleich im Betrieb nimmt auch den Konten der anderen Tests die Rechte (ihre Adressen stehen
 * nicht in der Liste).
 */
describe("Moderation: Rechte folgen ADMIN_EMAILS (Abgleich beim Start des Servers)", () => {
  function roleOf(userId: string) {
    return db.select({ role: schema.users.role }).from(schema.users).where(eq(schema.users.id, userId)).get()!.role;
  }
  function addSession(userId: string) {
    const now = Date.now();
    db.insert(schema.sessions).values({ id: newId(), tokenHash: newId(32), userId, createdAt: now, lastUsedAt: now, expiresAt: now + 60_000 }).run();
  }
  function sessionCount(userId: string) {
    return db.select().from(schema.sessions).where(eq(schema.sessions.userId, userId)).all().length;
  }

  it("außerhalb des Betriebs wird nur hochgestuft: ein direkt gesetztes Konto der Moderation bleibt", () => {
    // So entstehen Konten der Moderation beim Entwickeln und in den Browser-Tests (scripts/dev-session.ts --admin).
    const entwicklung = makeUser(`dev${newId(4)}`, { role: "admin", emailVerifiedAt: Date.now() });
    addSession(entwicklung.id);
    const chefin = makeUser("chefin", { emailVerifiedAt: Date.now() });
    addSession(chefin.id);
    const unbestaetigt = makeUser(`offen${newId(4)}`);

    // Ohne Angabe richtet sich der Abgleich nach der Umgebung – die Tests laufen nicht im Betrieb.
    expect(syncAllRoles()).toEqual({ promoted: 1, demoted: 0 });

    expect(roleOf(entwicklung.id)).toBe("admin");
    expect(sessionCount(entwicklung.id)).toBe(1);
    expect(roleOf(admin.id)).toBe("admin");
    // Die eingetragene, bestätigte Adresse bekommt die Rechte – und meldet sich dafür neu an.
    expect(roleOf(chefin.id)).toBe("admin");
    expect(sessionCount(chefin.id)).toBe(0);
    expect(roleOf(unbestaetigt.id)).toBe("member");
    // Ein zweiter Lauf ändert nichts mehr.
    expect(syncAllRoles({ demote: false })).toEqual({ promoted: 0, demoted: 0 });
  });

  it("im Betrieb verliert die Rechte, wer nicht (mehr) eingetragen ist: Sitzungen enden, das Konto lässt sich sperren", () => {
    const chefin = db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, "chefin")).get()!;
    addSession(chefin.id);
    // Früher eingetragen, inzwischen aus ADMIN_EMAILS entfernt – und noch angemeldet.
    const ehemals = makeUser(`ehemals${newId(4)}`, { role: "admin", emailVerifiedAt: Date.now() });
    addSession(ehemals.id);
    addSession(ehemals.id);
    const mitglied = makeUser(`mitglied${newId(4)}`, { emailVerifiedAt: Date.now() });
    addSession(mitglied.id);

    // Solange die Rechte bestehen, kann die übrige Moderation das Konto nicht sperren.
    expect(error(suspendAccount(ehemals.id, chefin.id))).toContain("ADMIN_EMAILS");

    const result = syncAllRoles({ demote: true });
    expect(result.promoted).toBe(0);
    // ehemals, die beiden Konten der anderen Tests und das Entwicklungskonto von oben
    expect(result.demoted).toBeGreaterThanOrEqual(3);

    expect(roleOf(ehemals.id)).toBe("member");
    expect(sessionCount(ehemals.id)).toBe(0);
    expect(roleOf(admin.id)).toBe("member");
    expect(roleOf(zweiteLeitung.id)).toBe("member");
    // Wer eingetragen und bestätigt ist, behält Rechte und Sitzung; Mitglieder sind nicht betroffen.
    expect(roleOf(chefin.id)).toBe("admin");
    expect(sessionCount(chefin.id)).toBe(1);
    expect(sessionCount(mitglied.id)).toBe(1);

    // Die Rechte sind sofort fort – und das Konto ist jetzt ein gewöhnliches Mitglied.
    expect(error(listAccounts(ehemals.id, {}))).toContain("Moderationsrechte");
    must(suspendAccount(ehemals.id, chefin.id));
    expect(db.select().from(schema.users).where(eq(schema.users.id, ehemals.id)).get()!.status).toBe("suspended");
  });

  it("im Betrieb verliert die Rechte auch, wessen eingetragene Adresse nicht bestätigt ist", () => {
    const chefin = db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, "chefin")).get()!;
    db.update(schema.users).set({ emailVerifiedAt: null }).where(eq(schema.users.id, chefin.id)).run();
    expect(syncAllRoles({ demote: true })).toEqual({ promoted: 0, demoted: 1 });
    expect(roleOf(chefin.id)).toBe("member");
    expect(sessionCount(chefin.id)).toBe(0);
  });
  describe("beim Start des Servers (register() in src/instrumentation.ts)", () => {
    const lockers: ChildProcess[] = [];
    // Jeder Test beginnt abgeglichen: so zählt er nur das Konto, das er selbst anlegt.
    beforeEach(() => void syncAllRoles({ demote: true }));
    afterEach(() => {
      for (const locker of lockers.splice(0)) locker.kill();
      getSqlite().pragma("busy_timeout = 5000");
      vi.restoreAllMocks();
    });

    /** Ein zweiter Prozess, der `ms` lang in die Datenbank schreibt (eine Sicherung, ein Skript, ein zweiter Server). */
    async function lockDatabaseFor(ms: number): Promise<void> {
      const script = `
        const db = require("better-sqlite3")(process.argv[1]);
        db.exec("BEGIN IMMEDIATE");
        db.exec("UPDATE users SET updated_at = updated_at WHERE 0");
        console.log("gesperrt");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.argv[2]));
        db.exec("COMMIT");
        db.close();`;
      const locker = spawn(process.execPath, ["-e", script, databaseFile(), String(ms)], { stdio: ["ignore", "pipe", "inherit"] });
      lockers.push(locker);
      await new Promise<void>((resolve, reject) => {
        locker.stdout!.once("data", () => resolve());
        locker.once("exit", (code) => reject(new Error(`Der sperrende Prozess endete mit ${code}`)));
      });
    }
    /** Startet den Server zum Schein: lädt `register()` mit diesen Einstellungen, wie Next.js es beim Start tut. */
    function startServer(vars: Record<string, string | undefined>): Promise<void> {
      return withEnv({ NEXT_RUNTIME: "nodejs", NEXT_PHASE: undefined, ANTHROPIC_API_KEY: undefined, AI_PROVIDER: undefined, ...vars }, async () => {
        const { register } = await import("@/instrumentation");
        await register();
      });
    }
    function formerAdmin() {
      const user = makeUser(`start${newId(4)}`, { role: "admin", emailVerifiedAt: Date.now() });
      addSession(user.id);
      return user;
    }
    function logged(spy: { mock: { calls: unknown[][] } }, msg: string): unknown[] {
      return spy.mock.calls.flatMap(([line]) => (typeof line === "string" && line.includes(`"msg":"${msg}"`) ? [JSON.parse(line)] : []));
    }

    it("ruft den Abgleich: im Betrieb verliert die Rechte, wer nicht eingetragen ist – beim Entwickeln und beim Bauen nicht", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const info = vi.spyOn(console, "info").mockImplementation(() => {});
      const ehemals = formerAdmin();

      // `next build` und die Edge-Laufzeit: es gibt keine Datenbank, nichts geschieht.
      await startServer({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build" });
      await startServer({ NODE_ENV: "production", NEXT_RUNTIME: "edge" });
      expect(roleOf(ehemals.id)).toBe("admin");
      // Außerhalb des Betriebs wird nur hochgestuft.
      await startServer({ NODE_ENV: "development" });
      expect(roleOf(ehemals.id)).toBe("admin");
      expect(sessionCount(ehemals.id)).toBe(1);
      expect(logged(info, "roles.synced")).toEqual([]);

      await startServer({ NODE_ENV: "production" });
      expect(roleOf(ehemals.id)).toBe("member");
      expect(sessionCount(ehemals.id)).toBe(0);
      expect(logged(info, "roles.synced")).toEqual([{ level: "info", msg: "roles.synced", promoted: 0, demoted: 1 }]);
    });

    it("wartet eine kurze Schreibsperre ab, statt sofort mit „database is locked“ zu scheitern", async () => {
      const ehemals = formerAdmin();
      expect(getSqlite().pragma("busy_timeout", { simple: true })).toBe(5000);
      await lockDatabaseFor(700);
      const started = Date.now();
      expect(syncAllRoles({ demote: true })).toEqual({ promoted: 0, demoted: 1 });
      expect(Date.now() - started).toBeGreaterThan(300);
      expect(roleOf(ehemals.id)).toBe("member");
    });

    it("versucht es bei einer längeren Sperre noch einmal und startet dann", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "info").mockImplementation(() => {});
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
      const ehemals = formerAdmin();
      // Der erste Versuch gibt nach 100 ms auf, die Sperre hält 600 ms: erst der zweite, eine Sekunde später, gelingt.
      getSqlite().pragma("busy_timeout = 100");
      await lockDatabaseFor(600);
      await startServer({ NODE_ENV: "production" });
      expect(roleOf(ehemals.id)).toBe("member");
      expect(errors).not.toHaveBeenCalled();
      expect(exit).not.toHaveBeenCalled();
    });

    it("gelingt der Abgleich gar nicht, endet der Prozess im Betrieb mit einer Zeile im Protokoll – so startet Docker ihn neu", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
      const ehemals = formerAdmin();
      getSqlite().pragma("busy_timeout = 50");
      await lockDatabaseFor(8000);

      await expect(startServer({ NODE_ENV: "production" })).rejects.toThrow("database is locked");
      expect(exit.mock.calls).toEqual([[1]]);
      expect(logged(errors, "roles.sync_failed")).toEqual([{ level: "error", msg: "roles.sync_failed", message: "database is locked" }]);
      // Niemand behält dabei still seine Rechte: der Server hat gar nicht erst geantwortet.
      expect(roleOf(ehemals.id)).toBe("admin");

      // Beim Entwickeln bleibt der Prozess am Leben: Der Fehler steht in der Konsole von `next dev`.
      exit.mockClear();
      await expect(startServer({ NODE_ENV: "development" })).rejects.toThrow("database is locked");
      expect(exit).not.toHaveBeenCalled();
    }, 20_000);
  });
});
