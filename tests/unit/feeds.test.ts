import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { db, schema } from "@/db";
import { newId } from "@/lib/ids";
import { listFeedEssays, listSitemapEntries } from "@/server/feeds";
import { createThinkle, hidePost } from "@/server/posts/mutations";
import { listTopicRefs } from "@/server/topics";

import { makeUser } from "../helpers/factories";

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
});
