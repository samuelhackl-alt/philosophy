import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as feedRoute } from "@/app/feed.xml/route";

import { db, schema } from "@/db";
import { newId } from "@/lib/ids";
import { listFeedEssays, listSitemapEntries } from "@/server/feeds";
import { createThinkle, hidePost } from "@/server/posts/mutations";
import { listTopicRefs } from "@/server/topics";

import { makeUser } from "../helpers/factories";
import { findAll, parseXml } from "../helpers/xml";

// Die Route liest die eigene Adresse aus den Kopfzeilen der Anfrage.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "thinkle.example" }) }));

/** Legt einen veröffentlichten Essay direkt in der Datenbank an (die Essay-Funktionen prüft ihr eigener Test). */
function makeEssay(authorId: string, slug: string, title: string, publishedAt: number): string {
  const id = newId();
  db.insert(schema.posts)
    .values({ id, authorId, kind: "essay", status: "published", body: `Auszug: ${title}`, createdAt: publishedAt, publishedAt })
    .run();
  db.insert(schema.essays)
    .values({ postId: id, slug, title, subtitle: "Ein Untertitel", draftUpdatedAt: publishedAt, updatedAt: publishedAt + 1000, hasUnpublishedChanges: false })
    .run();
  return id;
}

let thinkleId: string;
let hiddenId: string;

beforeAll(() => {
  const helene = makeUser("helene");
  const gesperrt = makeUser("gesperrt", { status: "suspended" });
  makeUser("stille"); // hat nichts veröffentlicht
  const topic = listTopicRefs()[0]!;

  const thinkle = createThinkle({ authorId: helene.id, kind: "text", body: "Ein öffentlicher Gedanke.", topicIds: [topic.id] });
  if (!thinkle.ok) throw new Error(thinkle.error);
  thinkleId = thinkle.id;
  const hidden = createThinkle({ authorId: helene.id, kind: "text", body: "Dieser Gedanke wird ausgeblendet." });
  if (!hidden.ok) throw new Error(hidden.error);
  hiddenId = hidden.id;
  hidePost(hiddenId, "Test");
  const reply = createThinkle({ authorId: helene.id, kind: "text", body: "Eine Antwort.", replyToId: thinkleId });
  if (!reply.ok) throw new Error(reply.error);

  makeEssay(helene.id, "ueber-maschinen", "Über Maschinen & <Zweifel>", Date.now() - 5000);
  makeEssay(helene.id, "zweiter-essay", "Zweiter Essay", Date.now() - 1000);
  const draft = makeEssay(helene.id, "entwurf", "Noch nicht fertig", Date.now());
  db.update(schema.posts).set({ status: "draft" }).where(eq(schema.posts.id, draft)).run();
  makeEssay(gesperrt.id, "von-gesperrt", "Vom gesperrten Konto", Date.now());
});

describe("Sitemap und Feed", () => {
  it("die Sitemap enthält nur, was öffentlich ist", () => {
    const paths = listSitemapEntries().map((entry) => entry.path);
    expect(paths).toContain("/");
    expect(paths).toContain("/themen/zukunft");
    expect(paths.filter((path) => path.startsWith("/themen/")).length).toBe(24);
    expect(paths).toContain("/essay/ueber-maschinen");
    expect(paths).toContain(`/t/${thinkleId}`);
    expect(paths).toContain("/koepfe/helene");

    expect(paths).not.toContain(`/t/${hiddenId}`);
    expect(paths).not.toContain("/essay/entwurf");
    expect(paths).not.toContain("/essay/von-gesperrt");
    expect(paths).not.toContain("/koepfe/gesperrt");
    expect(paths).not.toContain("/koepfe/stille");
    // Antworten stehen nicht einzeln in der Sitemap, nur das Gespräch.
    expect(paths.filter((path) => path.startsWith("/t/")).length).toBe(1);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("der Feed zeigt die neuesten Essays zuerst", () => {
    const feed = listFeedEssays();
    expect(feed.map((entry) => entry.post.essay?.slug)).toEqual(["zweiter-essay", "ueber-maschinen"]);
    expect(feed[0]!.post.href).toBe("/essay/zweiter-essay");
    expect(feed[0]!.updatedAt).toBeGreaterThanOrEqual(feed[0]!.post.publishedAt);
  });

  it("der Feed bleibt gültiges XML, auch wenn Titel und Namen verbotene Zeichen tragen", async () => {
    // So etwas lässt die Eingabe heute nicht mehr durch – ältere Einträge können es aber enthalten.
    // (Ein einzelnes Surrogat speichert die Datenbank als U+FFFD; das ist in XML erlaubt.)
    const author = makeUser("stoerung", { displayName: "St\u0001ör \ufffe& <Name>\uffff" });
    const id = makeEssay(author.id, "xmlprobe", "XMLPROBE T\u0001i\u000bt\ufffee\uffffl \ud800 \"Ende\" \u{1F642}", Date.now() + 5000);
    db.update(schema.posts).set({ body: "Auszug\u0000 mit \udfff Rest & mehr\u0008" }).where(eq(schema.posts.id, id)).run();
    db.update(schema.essays).set({ subtitle: "Unter\u001ftitel \ufffe]]>" }).where(eq(schema.essays.postId, id)).run();

    const response = await feedRoute();
    expect(response.headers.get("Content-Type")).toContain("application/atom+xml");
    const feed = parseXml(await response.text());
    expect(feed.name).toBe("feed");

    const entries = findAll(feed, "entry");
    expect(entries.map((entry) => findAll(entry, "title")[0]?.text)).toEqual(['XMLPROBE Titel \ufffd "Ende" \u{1F642}', "Zweiter Essay", "Über Maschinen & <Zweifel>"]);
    const probe = entries[0]!;
    expect(findAll(probe, "name")[0]?.text).toBe("Stör & <Name>");
    expect(findAll(probe, "summary")[0]?.text).toBe("Untertitel ]]> – Auszug mit \ufffd Rest & mehr");
    expect(findAll(probe, "link")[0]?.attributes.href).toBe("https://thinkle.example/essay/xmlprobe");
  });

  it("der Feed nennt ein Beispielprofil beim Namen der Verfasserin", async () => {
    const demo = makeUser("adasommerfeld", { displayName: "Ada Sommerfeld", isDemo: true });
    makeEssay(demo.id, "freiheit-ohne-alternative", "Freiheit ohne Alternative", Date.now() + 9000);

    const feed = parseXml(await (await feedRoute()).text());
    const names = findAll(feed, "entry").map((entry) => findAll(entry, "name")[0]?.text);
    expect(names[0]).toBe("Ada Sommerfeld (Beispielprofil)");
    // Echte Mitglieder bleiben, wie sie heißen.
    expect(names).toContain("Helene");
    expect(names.filter((name) => name?.includes("Beispielprofil"))).toHaveLength(1);
  });

  it("der XML-Prüfer der Tests erkennt, was Feed-Leser ablehnen", () => {
    expect(() => parseXml("<a>T\ufffee</a>")).toThrow(/U\+FFFE/);
    expect(() => parseXml("<a>\u0001</a>")).toThrow(/U\+0001/);
    expect(() => parseXml("<a>\ud800</a>")).toThrow(/U\+D800/);
    expect(() => parseXml("<a>Tom & Jerry</a>")).toThrow();
    expect(() => parseXml("<a><b></a></b>")).toThrow();
    expect(() => parseXml('<a href="x<y"/>')).toThrow();
    expect(parseXml('<?xml version="1.0" encoding="utf-8"?>\n<a x="1 &amp; 2"><b/>T&#xE4;&lt;</a>')).toMatchObject({ name: "a", attributes: { x: "1 & 2" }, text: "Tä<" });
  });
});
