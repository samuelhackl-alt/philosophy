import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { draftFingerprint, draftKey, isOwnLostSave, storedDraftKey } from "@/components/editor/logic";
import { db, getSqlite, schema } from "@/db";
import { docFromPlainText, docToText, emptyEssayDoc, type EssayDoc, htmlFragmentToDoc } from "@/lib/essay";
import {
  createEssayDraft,
  discardEssayChanges,
  getEssayBySlug,
  getEssayExpandedFrom,
  getEssayForEdit,
  listOwnEssays,
  listRelatedEssays,
  listRepliken,
  publishEssay,
  saveEssayDraft,
  setEssayFeatured,
  unpublishEssay,
} from "@/server/essays";
import { listNotifications } from "@/server/notifications";
import { createThinkle, deletePost, hidePost, unhidePost } from "@/server/posts/mutations";
import { countRepliken, getFeaturedEssay, getPost, getThread, listByAuthor, listByTopic, listStream } from "@/server/posts/queries";
import { listTopicRefs } from "@/server/topics";

import { makeUser } from "../helpers/factories";

type Person = { id: string; isAdmin: boolean };
let helene: Person, tariq: Person, emil: Person, admin: Person;
let topicId: (slug: string) => string;

function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`unerwarteter Fehler: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

/** Ein Text mit genau `count` Wörtern; `marker` macht ihn wiedererkennbar und durchsuchbar. */
function words(count: number, marker = "Zögern"): string {
  return [marker, ...Array.from({ length: count - 1 }, (_, index) => `wort${index}`)].join(" ");
}

function essayDoc(marker: string, wordCount = 200): EssayDoc {
  return htmlFragmentToDoc(`<h2>Der Anfang</h2><p>${words(wordCount - 2, marker)}<fn>Quelle ${marker}quelle.</fn></p>`);
}

function searchHits(term: string): string[] {
  return (getSqlite().prepare("SELECT post_id FROM posts_fts WHERE posts_fts MATCH ?").all(term) as Array<{ post_id: string }>).map((row) => row.post_id);
}

function essayRow(postId: string) {
  return db.select().from(schema.essays).where(eq(schema.essays.postId, postId)).get()!;
}

function postRow(postId: string) {
  return db.select().from(schema.posts).where(eq(schema.posts.id, postId)).get();
}

/** Legt einen Essay an und veröffentlicht ihn – so, wie es auch die Beispielinhalte tun. */
function publishNew(author: Person, title: string, topicSlugs: string[], options: { marker?: string; publishedAt?: number; replyToId?: string } = {}) {
  const draft = must(createEssayDraft(author.id, { replyToId: options.replyToId }));
  const state = getEssayForEdit(draft.id, author.id)!;
  must(
    saveEssayDraft(draft.id, author.id, {
      title,
      subtitle: "",
      doc: essayDoc(options.marker ?? "Fülltext"),
      topicIds: topicSlugs.map(topicId),
      revision: state.revision,
    }),
  );
  const published = must(publishEssay(draft.id, author.id, { publishedAt: options.publishedAt }));
  return { id: draft.id, slug: published.slug };
}

beforeAll(() => {
  helene = makeUser("helene");
  tariq = makeUser("tariq");
  emil = makeUser("emil");
  admin = makeUser("leitung", { role: "admin" });
  const refs = listTopicRefs();
  topicId = (slug) => refs.find((topic) => topic.slug === slug)!.id;
});

describe("Lebenslauf eines Essays", () => {
  let id: string;
  let slug: string;
  let revision: number;
  let publishedAt: number;
  let publicHtml: string;

  it("legt einen leeren Entwurf an und verwendet einen unberührten wieder", () => {
    const created = must(createEssayDraft(helene.id));
    expect(created.reused).toBe(false);
    id = created.id;
    expect(must(createEssayDraft(helene.id))).toStrictEqual({ ok: true, id, reused: true });
    expect(must(createEssayDraft(tariq.id)).id).not.toBe(id);

    const state = getEssayForEdit(id, helene.id);
    expect(state).toMatchObject({
      id,
      status: "draft",
      slug: null,
      publicHref: null,
      title: "",
      subtitle: "",
      topicIds: [],
      revision: 0,
      hasUnpublishedChanges: false,
      publishedAt: null,
      wordCount: 0,
      readingMinutes: 1,
      replyTo: null,
      parentRemoved: false,
      origin: null,
      hiddenReason: null,
    });
    expect(state!.doc).toStrictEqual(emptyEssayDoc());
    revision = state!.revision;

    // Niemand sonst kann die Arbeitsfassung lesen – auch die Moderation nicht.
    expect(getEssayForEdit(id, tariq.id)).toBeNull();
    expect(getEssayForEdit(id, admin.id)).toBeNull();
    expect(getEssayForEdit("gibt-es-nicht", helene.id)).toBeNull();
    // Entwürfe sind nirgends öffentlich.
    expect(getPost(id, null)).toBeNull();
    expect(getPost(id, tariq)).toBeNull();
    expect(getPost(id, helene)).toMatchObject({ kind: "essay", status: "draft", href: `/schreiben/${id}` });
    expect(listStream({ tab: "neu", viewer: helene }).posts.map((post) => post.id)).not.toContain(id);
    expect(listByAuthor({ authorId: helene.id, tab: "essays", viewer: helene }).posts).toHaveLength(0);
  });

  it("speichert die Arbeitsfassung und zählt die Revision hoch", () => {
    const saved = must(
      saveEssayDraft(id, helene.id, {
        title: "  Über das   Zögern\n",
        subtitle: " Warum Langsamkeit kein Mangel ist ",
        doc: JSON.stringify(docFromPlainText("Ein erster Satz.")),
        topicIds: [topicId("zeit"), topicId("zeit"), topicId("lebenskunst")],
        revision,
      }),
    );
    expect(saved).toMatchObject({ revision: 1, hasUnpublishedChanges: false, wordCount: 3, readingMinutes: 1 });
    revision = saved.revision;

    const state = getEssayForEdit(id, helene.id)!;
    expect(state).toMatchObject({
      title: "Über das Zögern",
      subtitle: "Warum Langsamkeit kein Mangel ist",
      topicIds: [topicId("zeit"), topicId("lebenskunst")],
      revision: 1,
      savedAt: saved.savedAt,
      wordCount: 3,
    });
    expect(docToText(state.doc)).toBe("Ein erster Satz.");

    // Dasselbe noch einmal zu speichern ändert nichts und kostet keine Revision.
    const again = must(saveEssayDraft(id, helene.id, { title: state.title, subtitle: state.subtitle, doc: state.doc, topicIds: state.topicIds, revision }));
    expect(again).toMatchObject({ revision: 1, savedAt: saved.savedAt });
    // Ein benutzter Entwurf wird nicht mehr als „leer“ wiederverwendet.
    const other = must(createEssayDraft(helene.id));
    expect(other).toMatchObject({ reused: false });
    expect(other.id).not.toBe(id);
  });

  it("prüft Form und Größe beim Speichern", () => {
    const base = { title: "Titel", subtitle: "", doc: emptyEssayDoc() as unknown, topicIds: [] as string[], revision };
    const invalid = (input: Partial<typeof base>) => saveEssayDraft(id, helene.id, { ...base, ...input });

    expect(invalid({ title: "a".repeat(141) })).toMatchObject({ ok: false, code: "invalid", error: "Der Titel hat höchstens 140 Zeichen." });
    expect(invalid({ subtitle: "a".repeat(221) })).toMatchObject({ ok: false, code: "invalid", error: "Der Untertitel hat höchstens 220 Zeichen." });
    expect(invalid({ topicIds: [topicId("zeit"), topicId("logik"), topicId("ethik"), topicId("sprache")] })).toMatchObject({ ok: false, code: "invalid" });
    expect(invalid({ topicIds: ["gibt-es-nicht"] })).toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("Themen") });
    expect(invalid({ topicIds: [42 as unknown as string] })).toMatchObject({ ok: false, code: "invalid" });
    expect(invalid({ revision: 1.5 })).toMatchObject({ ok: false, code: "invalid" });
    expect(invalid({ revision: -1 })).toMatchObject({ ok: false, code: "invalid" });
    expect(invalid({ doc: "kein json" })).toMatchObject({ ok: false, code: "invalid" });
    expect(invalid({ doc: { type: "doc", content: [{ type: "image", attrs: { src: "x" } }] } })).toMatchObject({ ok: false, code: "invalid" });
    expect(
      invalid({ doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }] }] } }),
    ).toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("Link") });
    expect(invalid({ doc: docFromPlainText("wort ".repeat(24_000)) })).toMatchObject({ ok: true });
    revision += 1;
    expect(invalid({ revision, doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x".repeat(120_001) }] }] } })).toMatchObject({
      ok: false,
      code: "invalid",
      error: expect.stringContaining("zu lang"),
    });

    // Fremde und Unbekannte erfahren nicht mehr als „gibt es nicht“.
    expect(saveEssayDraft(id, tariq.id, { ...base, revision })).toMatchObject({ ok: false, code: "not_found" });
    expect(saveEssayDraft(id, admin.id, { ...base, revision })).toMatchObject({ ok: false, code: "not_found" });
    expect(saveEssayDraft("gibt-es-nicht", helene.id, { ...base, revision })).toMatchObject({ ok: false, code: "not_found" });
    // Nichts davon hat die Arbeitsfassung berührt.
    expect(getEssayForEdit(id, helene.id)).toMatchObject({ title: "Titel", revision, wordCount: 24_000 });
  });

  it("überschreibt nie stillschweigend: ein veralteter Stand ergibt einen Konflikt", () => {
    // Fenster A und Fenster B haben beide dieselbe Revision geladen.
    const loaded = getEssayForEdit(id, helene.id)!;
    const fromA = must(
      saveEssayDraft(id, helene.id, { title: "Über das Zögern", subtitle: "Fassung A", doc: docFromPlainText("Text aus Fenster A."), topicIds: [topicId("zeit")], revision: loaded.revision }),
    );
    const fromB = saveEssayDraft(id, helene.id, { title: "Über das Zögern", subtitle: "Fassung B", doc: docFromPlainText("Text aus Fenster B."), topicIds: [], revision: loaded.revision });
    expect(fromB).toMatchObject({ ok: false, code: "conflict", error: expect.stringContaining("nichts überschrieben") });
    if (fromB.ok || fromB.code !== "conflict") throw new Error("Konflikt erwartet");
    expect(fromB.current).toMatchObject({ subtitle: "Fassung A", revision: fromA.revision, topicIds: [topicId("zeit")] });
    expect(docToText(fromB.current.doc)).toBe("Text aus Fenster A.");
    expect(getEssayForEdit(id, helene.id)).toMatchObject({ subtitle: "Fassung A", revision: fromA.revision });
    // Auch eine Revision aus der Zukunft passt nicht.
    expect(saveEssayDraft(id, helene.id, { title: "x", subtitle: "", doc: emptyEssayDoc(), topicIds: [], revision: fromA.revision + 5 })).toMatchObject({ ok: false, code: "conflict" });
    // Mit dem aktuellen Stand geht es weiter.
    revision = must(saveEssayDraft(id, helene.id, { title: "Über das Zögern", subtitle: "Fassung B", doc: docFromPlainText("Text aus Fenster B."), topicIds: [], revision: fromB.current.revision })).revision;
    expect(revision).toBe(fromA.revision + 1);
  });

  it("nimmt dieselbe Fassung ein zweites Mal an, wenn die Antwort auf das erste Speichern verloren ging", () => {
    const loaded = getEssayForEdit(id, helene.id)!;
    const sent = { title: " Über das Zögern ", subtitle: "Im Tunnel", docJson: JSON.stringify(docFromPlainText("Gespeichert, aber die Antwort kam nie an.")), topicIds: [topicId("zeit")] };
    const input = { title: sent.title, subtitle: sent.subtitle, doc: sent.docJson, topicIds: sent.topicIds };
    const first = must(saveEssayDraft(id, helene.id, { ...input, revision: loaded.revision }));
    expect(first.revision).toBe(loaded.revision + 1);

    // Der Browser hat die Antwort nie gesehen und schickt dieselbe Fassung noch einmal – mit der alten Revision.
    const again = must(saveEssayDraft(id, helene.id, { ...input, revision: loaded.revision }));
    expect(again).toMatchObject({ revision: first.revision, savedAt: first.savedAt, wordCount: first.wordCount });
    expect(essayRow(id).revision).toBe(first.revision);

    // Alles andere auf dem alten Stand bleibt ein Konflikt: anderer Text, anderer Untertitel, andere Themen.
    const more = saveEssayDraft(id, helene.id, { ...input, doc: docFromPlainText("Gespeichert, aber die Antwort kam nie an. Und weiter."), revision: loaded.revision });
    expect(more).toMatchObject({ ok: false, code: "conflict" });
    expect(saveEssayDraft(id, helene.id, { ...input, subtitle: "Im Freien", revision: loaded.revision })).toMatchObject({ ok: false, code: "conflict" });
    expect(saveEssayDraft(id, helene.id, { ...input, topicIds: [], revision: loaded.revision })).toMatchObject({ ok: false, code: "conflict" });
    expect(getEssayForEdit(id, helene.id)).toMatchObject({ subtitle: "Im Tunnel", revision: first.revision });

    // Am Stand auf dem Server erkennt der Editor seine eigene verlorene Sendung wieder.
    if (more.ok || more.code !== "conflict") throw new Error("Konflikt erwartet");
    expect(storedDraftKey(more.current)).toBe(draftKey(sent));
    expect(isOwnLostSave(new Set([draftFingerprint(draftKey(sent))]), more.current)).toBe(true);
    expect(isOwnLostSave(new Set([draftFingerprint(draftKey({ ...sent, subtitle: "Im Freien" }))]), more.current)).toBe(false);
    expect(isOwnLostSave(new Set(), more.current)).toBe(false);
    revision = first.revision;
  });

  it("nennt beim Veröffentlichen alle verletzten Regeln auf einmal", () => {
    revision = must(
      saveEssayDraft(id, helene.id, {
        title: "Ab",
        subtitle: "",
        doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: words(149) }, { type: "footnote", attrs: { text: "" } }] }] },
        topicIds: [],
        revision,
      }),
    ).revision;
    const refused = publishEssay(id, helene.id);
    expect(refused).toMatchObject({ ok: false, code: "rules" });
    if (refused.ok) throw new Error("Ablehnung erwartet");
    expect(refused.issues.map((issue) => issue.field)).toStrictEqual(["title", "text", "footnotes", "topics"]);
    expect(refused.issues.map((issue) => issue.message)).toStrictEqual([
      "Gib dem Essay einen Titel mit mindestens 3 Zeichen.",
      "Ein Essay hat mindestens 150 Wörter. Bisher: 149. Für kürzere Gedanken gibt es Thinkles.",
      "Eine Fußnote ist noch leer. Füll sie aus oder entferne sie.",
      "Wähle mindestens ein Thema (höchstens 3), damit der Essay gefunden wird.",
    ]);
    for (const issue of refused.issues) expect(refused.error).toContain(issue.message);
    // Nichts ist öffentlich geworden.
    expect(postRow(id)).toMatchObject({ status: "draft", publishedAt: null, body: "" });
    expect(essayRow(id)).toMatchObject({ slug: null, contentHtml: "", title: "" });
    expect(searchHits("Zögern")).not.toContain(id);

    // Jede Regel einzeln
    const attempt = (input: { title?: string; subtitle?: string; count?: number; topics?: string[] }) => {
      revision = must(
        saveEssayDraft(id, helene.id, {
          title: input.title ?? "Über das Zögern",
          subtitle: input.subtitle ?? "",
          doc: docFromPlainText(words(input.count ?? 150)),
          topicIds: (input.topics ?? ["zeit"]).map(topicId),
          revision,
        }),
      ).revision;
      const result = publishEssay(id, helene.id);
      return result.ok ? [] : result.issues.map((issue) => issue.field);
    };
    expect(attempt({ title: "Ab" })).toStrictEqual(["title"]);
    expect(attempt({ count: 149 })).toStrictEqual(["text"]);
    expect(attempt({ topics: [] })).toStrictEqual(["topics"]);
    // Ein Thema, das die Moderation inzwischen entfernt hat, zählt nicht.
    const gone = "thema-entfernt";
    db.insert(schema.topics).values({ id: gone, slug: gone, name: "Entfernt", createdAt: Date.now() }).run();
    revision = must(saveEssayDraft(id, helene.id, { title: "Über das Zögern", subtitle: "", doc: docFromPlainText(words(150)), topicIds: [gone, topicId("zeit")], revision })).revision;
    db.delete(schema.topics).where(eq(schema.topics.id, gone)).run();
    const stale = publishEssay(id, helene.id);
    expect(stale).toMatchObject({ ok: false, code: "rules", issues: [{ field: "topics", message: expect.stringContaining("gibt es nicht mehr") }] });
    expect(getEssayForEdit(id, helene.id)!.topicIds).toStrictEqual([topicId("zeit")]);

    expect(publishEssay(id, tariq.id)).toMatchObject({ ok: false, code: "not_found", issues: [] });
    expect(publishEssay(id, admin.id)).toMatchObject({ ok: false, code: "not_found" });
    expect(postRow(id)).toMatchObject({ status: "draft" });
  });

  it("veröffentlicht: Adresse, Datum, öffentlicher Stand, Themen und Suchindex", () => {
    const doc = htmlFragmentToDoc(
      `<p>Wer zögert, gilt als schwach.<fn>So schon Seneca; https://example.org/seneca.</fn> ${words(160)}</p><h2>Der erste Grund</h2><p>Zögern ist <strong>Denken</strong> unter Zeitdruck.</p><h3>Ein Einwand</h3><p>Aber nicht jedes.</p>`,
    );
    revision = must(
      saveEssayDraft(id, helene.id, { title: "Über das Zögern", subtitle: "Warum Langsamkeit kein Mangel ist", doc, topicIds: [topicId("zeit"), topicId("lebenskunst")], revision }),
    ).revision;

    // Wer einen veralteten Stand vor sich hat, veröffentlicht nicht versehentlich einen anderen.
    expect(publishEssay(id, helene.id, { expectedRevision: revision - 1 })).toMatchObject({ ok: false, code: "conflict", issues: [] });

    const before = Date.now();
    const published = must(publishEssay(id, helene.id, { expectedRevision: revision }));
    expect(published).toMatchObject({ id, slug: "ueber-das-zoegern", href: "/essay/ueber-das-zoegern", firstPublication: true });
    expect(published.publishedAt).toBeGreaterThanOrEqual(before);
    slug = published.slug;
    publishedAt = published.publishedAt;

    const post = postRow(id)!;
    expect(post).toMatchObject({ status: "published", publishedAt, isReply: false });
    expect(post.body.startsWith("Wer zögert, gilt als schwach. Zögern wort0")).toBe(true);
    expect(post.body.endsWith(" …")).toBe(true);
    expect(post.body.length).toBeLessThanOrEqual(302);

    const essay = essayRow(id);
    expect(essay).toMatchObject({
      slug,
      title: "Über das Zögern",
      subtitle: "Warum Langsamkeit kein Mangel ist",
      wordCount: 178,
      readingMinutes: 1,
      hasUnpublishedChanges: false,
      updatedAt: publishedAt,
      revision,
    });
    expect(essay.contentJson).toBe(essay.draftJson);
    expect(essay.contentHtml).toContain(`<h2 id="abschnitt-der-erste-grund">Der erste Grund</h2>`);
    expect(essay.contentText).toContain("Zögern ist Denken unter Zeitdruck.");
    expect(essay.contentText.endsWith("So schon Seneca; https://example.org/seneca.")).toBe(true);
    publicHtml = essay.contentHtml;

    const view = getEssayBySlug(slug, null)!;
    expect(view.post).toMatchObject({
      id,
      kind: "essay",
      status: "published",
      href: "/essay/ueber-das-zoegern",
      publishedAt,
      essay: { slug, title: "Über das Zögern", subtitle: "Warum Langsamkeit kein Mangel ist", readingMinutes: 1 },
      viewer: { isAuthor: false },
    });
    expect(view.post.topics.map((topic) => topic.slug)).toStrictEqual(["zeit", "lebenskunst"]);
    expect(view.html).toBe(publicHtml);
    expect(view.toc).toStrictEqual([
      { id: "abschnitt-der-erste-grund", level: 2, text: "Der erste Grund" },
      { id: "abschnitt-ein-einwand", level: 3, text: "Ein Einwand" },
    ]);
    expect(view.footnotes).toStrictEqual([{ number: 1, id: "fussnote-1", refId: "fussnote-ref-1", text: "So schon Seneca; https://example.org/seneca." }]);
    expect(view).toMatchObject({ wordCount: 178, revisedAt: null, replyTo: null, parentRemoved: false, origin: null, isFeatured: false, hasUnpublishedChanges: false });

    // überall sichtbar, wo veröffentlichte Beiträge erscheinen
    expect(listStream({ tab: "neu", viewer: null }).posts.map((entry) => entry.id)).toContain(id);
    expect(listByAuthor({ authorId: helene.id, tab: "essays", viewer: null }).posts.map((entry) => entry.id)).toStrictEqual([id]);
    expect(listByTopic({ topicId: topicId("zeit"), sort: "neu", viewer: null }).posts.map((entry) => entry.id)).toContain(id);
    // Suchindex: Titel, Text und Fußnote
    expect(searchHits("Zögern")).toContain(id);
    expect(searchHits("Zeitdruck")).toContain(id);
    expect(searchHits("Seneca")).toContain(id);
    expect(searchHits("Langsamkeit")).toContain(id);

    // Noch einmal ohne Änderungen: nichts passiert, auch das Datum bleibt.
    expect(must(publishEssay(id, helene.id))).toMatchObject({ slug, firstPublication: false, publishedAt });
    expect(essayRow(id).updatedAt).toBe(publishedAt);
    expect(getEssayForEdit(id, helene.id)).toMatchObject({ status: "published", slug, publicHref: `/essay/${slug}`, hasUnpublishedChanges: false, publishedAt });
  });

  it("ändert den öffentlichen Text beim Bearbeiten nicht", () => {
    const edited = htmlFragmentToDoc(`<h2>Ganz neu</h2><p>Überarbeitung mit Nachgedanke. ${words(170, "Besonnenheit")}</p>`);
    const saved = must(
      saveEssayDraft(id, helene.id, { title: "Über das Zögern und das Warten", subtitle: "Neu gefasst", doc: edited, topicIds: [topicId("ethik")], revision }),
    );
    expect(saved.hasUnpublishedChanges).toBe(true);
    revision = saved.revision;

    // Die Arbeitsfassung ist die neue …
    expect(getEssayForEdit(id, helene.id)).toMatchObject({ title: "Über das Zögern und das Warten", hasUnpublishedChanges: true, topicIds: [topicId("ethik")], status: "published" });
    // … öffentlich steht unverändert die alte.
    for (const viewer of [null, tariq, helene]) {
      const view = getEssayBySlug(slug, viewer)!;
      expect(view.html).toBe(publicHtml);
      expect(view.post.essay).toMatchObject({ title: "Über das Zögern", subtitle: "Warum Langsamkeit kein Mangel ist" });
      expect(view.post.topics.map((topic) => topic.slug)).toStrictEqual(["zeit", "lebenskunst"]);
      // Nur die Verfasserin erfährt, dass es unveröffentlichte Änderungen gibt.
      expect(view.hasUnpublishedChanges).toBe(viewer === helene);
    }
    expect(essayRow(id).contentHtml).toBe(publicHtml);
    expect(searchHits("Besonnenheit")).not.toContain(id);
    expect(searchHits("Nachgedanke")).not.toContain(id);
    expect(listOwnEssays(helene.id).find((item) => item.id === id)).toMatchObject({
      status: "published",
      title: "Über das Zögern und das Warten",
      hasUnpublishedChanges: true,
      wasPublished: false,
      publicHref: `/essay/${slug}`,
      editHref: `/schreiben/${id}`,
      publishedAt,
    });

    // Wer die Änderung von Hand zurücknimmt, hat wieder genau den öffentlichen Stand.
    const snapshot = essayRow(id);
    const reverted = must(
      saveEssayDraft(id, helene.id, { title: snapshot.title, subtitle: snapshot.subtitle, doc: snapshot.contentJson, topicIds: [topicId("zeit"), topicId("lebenskunst")], revision }),
    );
    expect(reverted.hasUnpublishedChanges).toBe(false);
    // Eine andere Reihenfolge der Themen ist eine Änderung (das erste Thema färbt die Blase).
    const reordered = must(
      saveEssayDraft(id, helene.id, { title: snapshot.title, subtitle: snapshot.subtitle, doc: snapshot.contentJson, topicIds: [topicId("lebenskunst"), topicId("zeit")], revision: reverted.revision }),
    );
    expect(reordered.hasUnpublishedChanges).toBe(true);
    revision = must(
      saveEssayDraft(id, helene.id, { title: "Über das Zögern und das Warten", subtitle: "Neu gefasst", doc: edited, topicIds: [topicId("ethik")], revision: reordered.revision }),
    ).revision;
  });

  it("verwirft Änderungen und kehrt zum öffentlichen Stand zurück", () => {
    expect(discardEssayChanges(id, tariq.id)).toMatchObject({ ok: false });
    const discarded = must(discardEssayChanges(id, helene.id));
    expect(discarded.state).toMatchObject({
      title: "Über das Zögern",
      subtitle: "Warum Langsamkeit kein Mangel ist",
      topicIds: [topicId("zeit"), topicId("lebenskunst")],
      hasUnpublishedChanges: false,
      revision: revision + 1,
    });
    expect(JSON.stringify(discarded.state.doc)).toBe(essayRow(id).contentJson);
    // Das alte Fenster kann danach nicht mehr darüberschreiben.
    expect(saveEssayDraft(id, helene.id, { title: "Alt", subtitle: "", doc: emptyEssayDoc(), topicIds: [], revision })).toMatchObject({ ok: false, code: "conflict" });
    revision = discarded.state.revision;
    expect(getEssayBySlug(slug, null)!.html).toBe(publicHtml);
  });

  it("veröffentlicht Änderungen: neuer Stand, gleiche Adresse, gleiches Datum", () => {
    const edited = htmlFragmentToDoc(`<h2>Ganz neu</h2><p>Überarbeitung mit Nachgedanke. ${words(170, "Besonnenheit")}</p>`);
    revision = must(
      saveEssayDraft(id, helene.id, { title: "Über das Zögern und das Warten", subtitle: "", doc: edited, topicIds: [topicId("ethik")], revision }),
    ).revision;
    // Regeln gelten auch für Änderungen: ein zu kurzer Stand ersetzt den öffentlichen nicht.
    const short = must(saveEssayDraft(id, helene.id, { title: "Über das Zögern und das Warten", subtitle: "", doc: docFromPlainText("Zu kurz."), topicIds: [topicId("ethik")], revision }));
    expect(publishEssay(id, helene.id)).toMatchObject({ ok: false, code: "rules", issues: [{ field: "text" }] });
    expect(getEssayBySlug(slug, null)!.html).toBe(publicHtml);
    revision = must(saveEssayDraft(id, helene.id, { title: "Über das Zögern und das Warten", subtitle: "", doc: edited, topicIds: [topicId("ethik")], revision: short.revision })).revision;

    const republished = must(publishEssay(id, helene.id, { publishedAt: 1_000 }));
    // Adresse und Datum der ersten Veröffentlichung bleiben, auch wenn der Titel jetzt anders lautet.
    expect(republished).toMatchObject({ slug, firstPublication: false, publishedAt });

    const view = getEssayBySlug(slug, null)!;
    expect(view.html).not.toBe(publicHtml);
    expect(view.html).toContain(`<h2 id="abschnitt-ganz-neu">Ganz neu</h2>`);
    expect(view.post.essay).toMatchObject({ slug, title: "Über das Zögern und das Warten", subtitle: "" });
    expect(view.post.topics.map((topic) => topic.slug)).toStrictEqual(["ethik"]);
    expect(view.post.body.startsWith("Ganz neu Überarbeitung mit Nachgedanke.")).toBe(true);
    expect(view.footnotes).toStrictEqual([]);
    expect(view.revisedAt).toBeGreaterThanOrEqual(publishedAt);
    expect(getEssayBySlug("ueber-das-zoegern-und-das-warten", null)).toBeNull();

    expect(searchHits("Besonnenheit")).toContain(id);
    expect(searchHits("Warten")).toContain(id);
    expect(searchHits("Seneca")).not.toContain(id);
    expect(listByTopic({ topicId: topicId("zeit"), sort: "neu", viewer: null }).posts.map((entry) => entry.id)).not.toContain(id);
    expect(listByTopic({ topicId: topicId("ethik"), sort: "neu", viewer: null }).posts.map((entry) => entry.id)).toContain(id);
    expect(getEssayForEdit(id, helene.id)).toMatchObject({ hasUnpublishedChanges: false, revision });
  });

  it("zieht den Essay in die Entwürfe zurück und veröffentlicht ihn wieder unter derselben Adresse", () => {
    must(setEssayFeatured(id, true));
    expect(unpublishEssay(id, tariq.id)).toMatchObject({ ok: false });
    expect(unpublishEssay(id, admin.id)).toMatchObject({ ok: false });
    must(unpublishEssay(id, helene.id));

    expect(postRow(id)).toMatchObject({ status: "draft", publishedAt });
    expect(essayRow(id)).toMatchObject({ slug, featuredAt: null });
    expect(searchHits("Besonnenheit")).not.toContain(id);
    // Öffentlich ist er weg; die Verfasserin und die Moderation sehen den letzten Stand noch.
    expect(getEssayBySlug(slug, null)).toBeNull();
    expect(getEssayBySlug(slug, tariq)).toBeNull();
    expect(getEssayBySlug(slug, helene)).toMatchObject({ post: { status: "draft" }, hasUnpublishedChanges: false });
    expect(getEssayBySlug(slug, admin)).toMatchObject({ post: { status: "draft" } });
    expect(getPost(id, null)).toBeNull();
    expect(listStream({ tab: "neu", viewer: null }).posts.map((entry) => entry.id)).not.toContain(id);
    expect(listByAuthor({ authorId: helene.id, tab: "essays", viewer: null }).posts).toHaveLength(0);
    expect(getFeaturedEssay(null)?.id).not.toBe(id);

    expect(getEssayForEdit(id, helene.id)).toMatchObject({ status: "draft", slug, publicHref: null, hasUnpublishedChanges: false });
    expect(listOwnEssays(helene.id).find((item) => item.id === id)).toMatchObject({ status: "draft", wasPublished: true, publicHref: null, publishedAt: null, hasUnpublishedChanges: false });
    expect(discardEssayChanges(id, helene.id)).toMatchObject({ ok: false, error: expect.stringContaining("nicht veröffentlicht") });
    // zweimal zurückziehen schadet nicht
    must(unpublishEssay(id, helene.id));

    const again = must(publishEssay(id, helene.id));
    expect(again).toMatchObject({ slug, firstPublication: false, publishedAt });
    expect(getEssayBySlug(slug, null)).not.toBeNull();
    expect(searchHits("Besonnenheit")).toContain(id);
  });

  it("schützt Entscheidungen der Moderation", () => {
    must(hidePost(id, "Verstoß gegen die Richtlinien"));
    expect(getEssayBySlug(slug, null)).toBeNull();
    expect(getEssayBySlug(slug, tariq)).toBeNull();
    expect(getEssayBySlug(slug, helene)).toMatchObject({ post: { status: "hidden", hiddenReason: "Verstoß gegen die Richtlinien" } });
    expect(getEssayBySlug(slug, admin)).toMatchObject({ post: { status: "hidden" } });
    expect(getEssayForEdit(id, helene.id)).toMatchObject({ status: "hidden", hiddenReason: "Verstoß gegen die Richtlinien", publicHref: null });
    expect(searchHits("Besonnenheit")).not.toContain(id);

    // Weiterschreiben geht, aber weder Veröffentlichen noch der Umweg über die Entwürfe.
    const state = getEssayForEdit(id, helene.id)!;
    const saved = must(saveEssayDraft(id, helene.id, { title: state.title, subtitle: "Entschärft", doc: state.doc, topicIds: state.topicIds, revision: state.revision }));
    expect(saved.hasUnpublishedChanges).toBe(true);
    expect(publishEssay(id, helene.id)).toMatchObject({ ok: false, code: "hidden", issues: [] });
    expect(unpublishEssay(id, helene.id)).toMatchObject({ ok: false, error: expect.stringContaining("Moderation") });
    expect(setEssayFeatured(id, true)).toMatchObject({ ok: false });
    expect(postRow(id)).toMatchObject({ status: "hidden" });

    must(unhidePost(id));
    expect(getEssayBySlug(slug, null)).toMatchObject({ post: { essay: { subtitle: "" } } });
    must(publishEssay(id, helene.id));
    expect(getEssayBySlug(slug, null)).toMatchObject({ post: { essay: { subtitle: "Entschärft" } } });
  });

  it("löscht veröffentlichte Essays und Entwürfe über deletePost", async () => {
    const reply = must(createThinkle({ authorId: tariq.id, kind: "text", body: "Eine Antwort auf den Essay.", replyToId: id })).id;
    expect(await deletePost(id, tariq)).toMatchObject({ ok: false });
    must(await deletePost(id, helene));

    expect(postRow(id)).toBeUndefined();
    expect(db.select().from(schema.essays).where(eq(schema.essays.postId, id)).get()).toBeUndefined();
    expect(db.select().from(schema.postTopics).where(eq(schema.postTopics.postId, id)).all()).toHaveLength(0);
    expect(getEssayBySlug(slug, helene)).toBeNull();
    expect(getEssayForEdit(id, helene.id)).toBeNull();
    expect(searchHits("Besonnenheit")).not.toContain(id);
    expect(listOwnEssays(helene.id).map((item) => item.id)).not.toContain(id);
    // Antworten bleiben stehen und wissen, dass ihr Bezug fehlt.
    expect(getThread(reply, null)).toMatchObject({ parentRemoved: true, post: { isReply: true, replyToId: null } });
    // Die Adresse ist wieder frei.
    expect(publishNew(helene, "Über das Zögern", ["zeit"]).slug).toBe("ueber-das-zoegern");

    const draft = must(createEssayDraft(emil.id)).id;
    must(saveEssayDraft(draft, emil.id, { title: "Nur ein Entwurf", subtitle: "", doc: docFromPlainText("Anfang."), topicIds: [], revision: 0 }));
    expect(await deletePost(draft, helene)).toMatchObject({ ok: false });
    must(await deletePost(draft, emil));
    expect(getEssayForEdit(draft, emil.id)).toBeNull();
    expect(listOwnEssays(emil.id)).toStrictEqual([]);
    // Die Moderation darf auch Essays löschen.
    const foreign = publishNew(emil, "Wird entfernt", ["logik"], { marker: "Löschmarke" });
    expect(searchHits("Löschmarke")).toContain(foreign.id);
    must(await deletePost(foreign.id, admin));
    expect(getEssayBySlug(foreign.slug, emil)).toBeNull();
    expect(searchHits("Löschmarke")).toStrictEqual([]);
  });
});

describe("Adressen", () => {
  it("vergibt bei gleichem Titel fortlaufende, nie leere Adressen", () => {
    const first = publishNew(tariq, "Was ist Zeit?", ["zeit"]);
    const second = publishNew(emil, "Was ist Zeit", ["zeit"]);
    const third = publishNew(tariq, "WAS IST ZEIT!", ["zeit"]);
    expect([first.slug, second.slug, third.slug]).toStrictEqual(["was-ist-zeit", "was-ist-zeit-2", "was-ist-zeit-3"]);
    // Ein Titel, der wie eine nummerierte Adresse aussieht, bekommt trotzdem eine eigene.
    expect(publishNew(emil, "Was ist Zeit 2", ["zeit"]).slug).toBe("was-ist-zeit-2-2");
    expect(publishNew(emil, "Was ist Zeitlosigkeit", ["zeit"]).slug).toBe("was-ist-zeitlosigkeit");

    // Titel ohne Buchstaben und Ziffern
    expect(publishNew(tariq, "???", ["logik"]).slug).toBe("essay");
    expect(publishNew(tariq, "– – –", ["logik"]).slug).toBe("essay-2");
    // Sehr lange Titel werden gekürzt, ohne mit einem Bindestrich zu enden.
    const long = publishNew(tariq, `${"Unendlichkeit ".repeat(9)}Ende`, ["logik"]).slug;
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(publishNew(tariq, "Größe, Maß & Übermut – ein Versuch", ["ethik"]).slug).toBe("groesse-mass-uebermut-ein-versuch");

    for (const hostile of ["", "Was-Ist-Zeit", "was-ist-zeit/", "../was-ist-zeit", "was-ist-zeit%", "a".repeat(200), "was_ist_zeit", "-was-ist-zeit", "was--ist"]) {
      expect(getEssayBySlug(hostile, admin), hostile).toBeNull();
    }
    expect(getEssayBySlug("was-ist-zeit-2", null)!.post.author.id).toBe(emil.id);
  });

  it("übernimmt ein Datum nur bei der ersten Veröffentlichung und nie aus der Zukunft", () => {
    const past = Date.now() - 40 * 24 * 60 * 60 * 1000;
    const seeded = publishNew(tariq, "Ein älterer Essay", ["zukunft"], { publishedAt: past });
    expect(getEssayBySlug(seeded.slug, null)).toMatchObject({ post: { publishedAt: past }, revisedAt: null });
    const future = publishNew(tariq, "Ein Essay von morgen", ["zukunft"], { publishedAt: Date.now() + 86_400_000 });
    expect(getEssayBySlug(future.slug, null)!.post.publishedAt).toBeLessThanOrEqual(Date.now());
  });
});

describe("Ausbauen und Repliken", () => {
  it("baut eine eigene Thinkle zum Essay aus", async () => {
    const thinkle = must(
      createThinkle({
        authorId: helene.id,
        kind: "text",
        body: "Geduld ist keine Tugend der Langsamen.\nSie ist eine Form von Mut.\n\nSiehe https://example.org/geduld",
        topicIds: [topicId("lebenskunst"), topicId("zeit")],
      }),
    ).id;
    const foreign = must(createThinkle({ authorId: tariq.id, kind: "text", body: "Ein fremder Gedanke." })).id;

    expect(createEssayDraft(helene.id, { originId: foreign })).toMatchObject({ ok: false, error: expect.stringContaining("eigene") });
    expect(createEssayDraft(helene.id, { originId: "gibt-es-nicht" })).toMatchObject({ ok: false });
    expect(createEssayDraft(helene.id, { originId: thinkle, replyToId: foreign })).toMatchObject({ ok: false });

    const draft = must(createEssayDraft(helene.id, { originId: thinkle }));
    expect(draft.reused).toBe(false);
    // Zweimal tippen ergibt keinen zweiten Entwurf.
    expect(must(createEssayDraft(helene.id, { originId: thinkle }))).toStrictEqual({ ok: true, id: draft.id, reused: true });
    // Ein Essay lässt sich nicht weiter „ausbauen“.
    expect(createEssayDraft(helene.id, { originId: draft.id })).toMatchObject({ ok: false });

    const state = getEssayForEdit(draft.id, helene.id)!;
    expect(state).toMatchObject({ title: "", topicIds: [topicId("lebenskunst"), topicId("zeit")], revision: 0, origin: { id: thinkle }, replyTo: null });
    expect(state.doc).toStrictEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Geduld ist keine Tugend der Langsamen." }, { type: "hardBreak" }, { type: "text", text: "Sie ist eine Form von Mut." }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "Siehe " }, { type: "text", text: "https://example.org/geduld", marks: [{ type: "link", attrs: { href: "https://example.org/geduld" } }] }],
        },
      ],
    });
    expect(postRow(draft.id)).toMatchObject({ originId: thinkle, isReply: false, replyToId: null, status: "draft" });
    expect(listOwnEssays(helene.id).find((item) => item.id === draft.id)).toMatchObject({ isExpandedThinkle: true, isReplik: false, excerpt: expect.stringContaining("Geduld ist keine Tugend") });

    // Der Hinweis an der Thinkle: für andere erst nach der Veröffentlichung.
    expect(getEssayExpandedFrom(thinkle, null)).toBeNull();
    expect(getEssayExpandedFrom(thinkle, admin)).toBeNull();
    expect(getEssayExpandedFrom(thinkle, helene)).toMatchObject({ id: draft.id, href: `/schreiben/${draft.id}` });

    must(saveEssayDraft(draft.id, helene.id, { title: "Geduld als Mut", subtitle: "", doc: essayDoc("Geduld"), topicIds: state.topicIds, revision: 0 }));
    const published = must(publishEssay(draft.id, helene.id));
    expect(getEssayBySlug(published.slug, tariq)).toMatchObject({ origin: { id: thinkle, kind: "text" }, replyTo: null, parentRemoved: false });
    expect(getEssayExpandedFrom(thinkle, null)).toMatchObject({ id: draft.id, href: "/essay/geduld-als-mut" });
    // Ausbauen ist keine Antwort: niemand wird benachrichtigt.
    expect(listNotifications(helene.id).filter((note) => note.postId === draft.id)).toHaveLength(0);

    // Wird die Thinkle gelöscht, bleibt der Essay – ohne Hinweis auf seine Herkunft.
    must(await deletePost(thinkle, helene));
    expect(getEssayBySlug(published.slug, null)).toMatchObject({ origin: null, post: { originId: null } });
    // Eine ausgeblendete oder entfernte Thinkle kann nicht ausgebaut werden.
    const hidden = must(createThinkle({ authorId: helene.id, kind: "text", body: "Wird ausgeblendet." })).id;
    must(hidePost(hidden, "Test"));
    expect(createEssayDraft(helene.id, { originId: hidden })).toMatchObject({ ok: false });
  });

  it("schreibt eine Replik und benachrichtigt bei der ersten Veröffentlichung", async () => {
    const root = must(createThinkle({ authorId: helene.id, kind: "text", body: "Freiheit beginnt mit einem Nein.", topicIds: [topicId("freiheit"), topicId("ethik")] })).id;
    const answer = must(createThinkle({ authorId: emil.id, kind: "text", body: "Oder mit einem Ja zu sich selbst.", replyToId: root })).id;
    const before = listNotifications(emil.id).length;

    expect(createEssayDraft(tariq.id, { replyToId: "gibt-es-nicht" })).toMatchObject({ ok: false });
    const draft = must(createEssayDraft(tariq.id, { replyToId: answer }));
    // Jede Replik ist ein eigener Entwurf, auch auf denselben Beitrag.
    const secondDraft = must(createEssayDraft(tariq.id, { replyToId: answer }));
    expect(secondDraft.id).not.toBe(draft.id);
    await deletePost(secondDraft.id, tariq);

    // wie bei Thinkles: Bezug, Anfang des Gesprächs und dessen Themen
    expect(postRow(draft.id)).toMatchObject({ isReply: true, replyToId: answer, rootId: root, status: "draft", originId: null });
    const state = getEssayForEdit(draft.id, tariq.id)!;
    expect(state).toMatchObject({ replyTo: { id: answer, author: { id: emil.id } }, parentRemoved: false, topicIds: [topicId("freiheit"), topicId("ethik")] });
    expect(listOwnEssays(tariq.id).find((item) => item.id === draft.id)).toMatchObject({ isReplik: true });

    // Ein Entwurf ist noch keine Antwort.
    expect(listNotifications(emil.id)).toHaveLength(before);
    expect(getThread(answer, null)!.replies).toHaveLength(0);
    expect(listRepliken(answer, null)).toStrictEqual([]);
    expect(getPost(answer, null)!.replyCount).toBe(0);

    must(saveEssayDraft(draft.id, tariq.id, { title: "Das Nein und das Ja", subtitle: "Eine Replik", doc: essayDoc("Replikmarke"), topicIds: [topicId("freiheit")], revision: 0 }));
    const published = must(publishEssay(draft.id, tariq.id));
    expect(published.firstPublication).toBe(true);

    const notes = listNotifications(emil.id);
    expect(notes).toHaveLength(before + 1);
    expect(notes[0]).toMatchObject({ type: "replik", postId: draft.id, read: false, actor: { id: tariq.id } });
    // Nur wer direkt beantwortet wurde, bekommt die Mitteilung.
    expect(listNotifications(helene.id).filter((note) => note.type === "replik")).toHaveLength(0);

    const view = getEssayBySlug(published.slug, null)!;
    expect(view).toMatchObject({ replyTo: { id: answer }, parentRemoved: false, origin: null, post: { isReply: true, replyToId: answer, rootId: root } });
    expect(view.post.topics.map((topic) => topic.slug)).toStrictEqual(["freiheit"]);
    expect(listRepliken(answer, null).map((post) => post.id)).toStrictEqual([draft.id]);
    expect(listRepliken(root, null)).toStrictEqual([]);
    expect(getThread(answer, null)!.replies.map((post) => post.id)).toStrictEqual([draft.id]);
    expect(getPost(answer, null)!.replyCount).toBe(1);
    // Eine Replik gehört ins Gespräch, nicht in den Strom.
    expect(listStream({ tab: "neu", viewer: null }).posts.map((post) => post.id)).not.toContain(draft.id);
    expect(listByAuthor({ authorId: tariq.id, tab: "essays", viewer: null }).posts.map((post) => post.id)).toContain(draft.id);

    // Änderungen, Zurückziehen und erneutes Veröffentlichen benachrichtigen nicht noch einmal.
    const current = getEssayForEdit(draft.id, tariq.id)!;
    must(saveEssayDraft(draft.id, tariq.id, { title: current.title, subtitle: "Überarbeitet", doc: current.doc, topicIds: current.topicIds, revision: current.revision }));
    must(publishEssay(draft.id, tariq.id));
    must(unpublishEssay(draft.id, tariq.id));
    expect(listRepliken(answer, null)).toStrictEqual([]);
    must(publishEssay(draft.id, tariq.id));
    expect(listNotifications(emil.id).filter((note) => note.type === "replik")).toHaveLength(1);

    // Eine Replik auf einen eigenen Beitrag benachrichtigt niemanden.
    const own = publishNew(emil, "Antwort an mich selbst", ["freiheit"], { replyToId: answer });
    expect(listNotifications(emil.id).filter((note) => note.postId === own.id)).toHaveLength(0);
    expect(listRepliken(answer, emil).map((post) => post.id)).toStrictEqual([draft.id, own.id]);

    // Verschwindet der beantwortete Beitrag, bleibt die Replik stehen und weiß es.
    must(await deletePost(answer, emil));
    expect(getEssayBySlug(published.slug, null)).toMatchObject({ replyTo: null, parentRemoved: true, post: { isReply: true, replyToId: null, rootId: root } });
    expect(getEssayForEdit(draft.id, tariq.id)).toMatchObject({ replyTo: null, parentRemoved: true });
  });

  it("zählt Repliken so, wie die Liste sie zeigt – ohne die eines gesperrten Kontos", () => {
    const target = must(createThinkle({ authorId: emil.id, kind: "text", body: "Ein Gedanke, auf den zwei Repliken folgen." })).id;
    const blocked = makeUser("replikspam");
    const kept = publishNew(tariq, "Eine Replik, die bleibt", ["logik"], { replyToId: target });
    publishNew(blocked, "Eine Replik vom gesperrten Konto", ["logik"], { replyToId: target });
    expect(countRepliken(target)).toBe(2);
    expect(listRepliken(target, null)).toHaveLength(2);

    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, blocked.id)).run();
    expect(listRepliken(target, null).map((post) => post.id)).toStrictEqual([kept.id]);
    expect(countRepliken(target)).toBe(1);
    expect(getPost(target, null)!.replyCount).toBe(getThread(target, null)!.replies.length);
  });

  it("veröffentlicht eine Replik auch, wenn der Bezug inzwischen fehlt – ohne Mitteilung", async () => {
    const parent = must(createThinkle({ authorId: emil.id, kind: "text", body: "Ein Gedanke, der verschwinden wird." })).id;
    const hiddenParent = must(createThinkle({ authorId: emil.id, kind: "text", body: "Ein Gedanke, der ausgeblendet wird." })).id;
    const first = must(createEssayDraft(tariq.id, { replyToId: parent })).id;
    const second = must(createEssayDraft(tariq.id, { replyToId: hiddenParent })).id;
    must(await deletePost(parent, emil));
    must(hidePost(hiddenParent, "Test"));
    expect(createEssayDraft(tariq.id, { replyToId: hiddenParent })).toMatchObject({ ok: false, error: expect.stringContaining("nicht mehr verfügbar") });

    const before = listNotifications(emil.id).filter((note) => note.type === "replik").length;
    for (const [draftId, title] of [[first, "Replik ohne Bezug"], [second, "Replik auf Ausgeblendetes"]] as const) {
      must(saveEssayDraft(draftId, tariq.id, { title, subtitle: "", doc: essayDoc("Bezuglos"), topicIds: [topicId("logik")], revision: 0 }));
      const published = must(publishEssay(draftId, tariq.id));
      expect(getEssayBySlug(published.slug, null)).toMatchObject({ replyTo: null, parentRemoved: true });
    }
    expect(listNotifications(emil.id).filter((note) => note.type === "replik")).toHaveLength(before);
  });
});

describe("Übersichten", () => {
  it("zeigt in „Entwürfe“ nur Eigenes, zuletzt Bearbeitetes zuerst", () => {
    const person = makeUser("ordnung");
    const older = must(createEssayDraft(person.id)).id;
    must(saveEssayDraft(older, person.id, { title: "Älterer Entwurf", subtitle: "Mit Untertitel", doc: htmlFragmentToDoc(`<h2>Anfang</h2><p>${words(30, "Entwurfstext")}</p>`), topicIds: [topicId("logik"), topicId("sprache")], revision: 0 }));
    const published = publishNew(person, "Schon veröffentlicht", ["wahrheit"]);
    const state = getEssayForEdit(published.id, person.id)!;
    must(saveEssayDraft(published.id, person.id, { title: "Schon veröffentlicht, aber geändert", subtitle: "", doc: state.doc, topicIds: state.topicIds, revision: state.revision }));
    const untouched = must(createEssayDraft(person.id)).id;
    db.update(schema.essays).set({ draftUpdatedAt: 1_000 }).where(eq(schema.essays.postId, older)).run();
    db.update(schema.essays).set({ draftUpdatedAt: 3_000 }).where(eq(schema.essays.postId, published.id)).run();
    db.update(schema.essays).set({ draftUpdatedAt: 2_000 }).where(eq(schema.essays.postId, untouched)).run();

    const items = listOwnEssays(person.id);
    expect(items.map((item) => item.id)).toStrictEqual([published.id, untouched, older]);
    expect(items[0]).toMatchObject({ status: "published", title: "Schon veröffentlicht, aber geändert", hasUnpublishedChanges: true, publicHref: `/essay/${published.slug}`, wordCount: 200, wasPublished: false });
    expect(items[1]).toMatchObject({ status: "draft", title: "", excerpt: "", wordCount: 0, readingMinutes: 1, topics: [], publicHref: null, hasUnpublishedChanges: false, publishedAt: null });
    expect(items[2]).toMatchObject({
      status: "draft",
      title: "Älterer Entwurf",
      subtitle: "Mit Untertitel",
      wordCount: 31,
      updatedAt: 1_000,
      editHref: `/schreiben/${older}`,
      isReplik: false,
      isExpandedThinkle: false,
    });
    expect(items[2]!.topics.map((topic) => topic.slug)).toStrictEqual(["logik", "sprache"]);
    expect(items[2]!.excerpt.startsWith("Anfang Entwurfstext wort0")).toBe(true);
    expect(listOwnEssays(person.id, 2)).toHaveLength(2);
    expect(listOwnEssays(makeUser("niemand").id)).toStrictEqual([]);
  });

  it("begrenzt die Zahl der Entwürfe je Konto", () => {
    const person = makeUser("vielschreiber");
    const now = Date.now();
    db.transaction((tx) => {
      for (let index = 0; index < 200; index++) {
        const postId = `entwurf${String(index).padStart(4, "0")}`;
        tx.insert(schema.posts).values({ id: postId, authorId: person.id, kind: "essay", status: "draft", createdAt: now }).run();
        tx.insert(schema.essays).values({ postId, draftTitle: `Entwurf ${index}`, draftJson: JSON.stringify(emptyEssayDoc()), draftUpdatedAt: now, updatedAt: now }).run();
      }
    });
    expect(createEssayDraft(person.id)).toMatchObject({ ok: false, error: expect.stringContaining("200 Entwürfe") });
    // Beispielinhalte sind davon ausgenommen.
    expect(createEssayDraft(person.id, { isDemo: true })).toMatchObject({ ok: true, reused: false });
  });

  it("schlägt zum Weiterlesen zuerst Essays mit gemeinsamen Themen vor, dann dieselbe Person, dann Neues", async () => {
    const anna = makeUser("anna");
    const boris = makeUser("boris");
    const day = 24 * 60 * 60 * 1000;
    const at = (daysAgo: number) => Date.now() - daysAgo * day;

    const base = publishNew(anna, "Ausgangspunkt", ["religion", "metaphysik"], { publishedAt: at(1) });
    const twoShared = publishNew(boris, "Zwei gemeinsame Themen", ["metaphysik", "religion"], { publishedAt: at(30) });
    const oneSharedNew = publishNew(boris, "Ein gemeinsames Thema, neu", ["religion"], { publishedAt: at(2) });
    const oneSharedOld = publishNew(boris, "Ein gemeinsames Thema, alt", ["metaphysik", "aesthetik"], { publishedAt: at(20) });
    const sameAuthor = publishNew(anna, "Von derselben Person", ["aesthetik"], { publishedAt: at(25) });
    const draft = must(createEssayDraft(anna.id)).id;
    must(saveEssayDraft(draft, anna.id, { title: "Nur ein Entwurf", subtitle: "", doc: essayDoc("Entwurf"), topicIds: [topicId("religion"), topicId("metaphysik")], revision: 0 }));
    const hidden = publishNew(boris, "Ausgeblendet", ["religion", "metaphysik"], { publishedAt: at(3) });
    must(hidePost(hidden.id, "Test"));
    const thinkle = must(createThinkle({ authorId: boris.id, kind: "text", body: "Eine Thinkle mit denselben Themen.", topicIds: [topicId("religion"), topicId("metaphysik")] })).id;

    const related = listRelatedEssays(base.id, 12, anna);
    const ids = related.map((post) => post.id);
    expect(ids.slice(0, 4)).toStrictEqual([twoShared.id, oneSharedNew.id, oneSharedOld.id, sameAuthor.id]);
    // danach: alle übrigen Essays, neueste zuerst
    const rest = related.slice(4);
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.map((post) => post.publishedAt)).toStrictEqual([...rest.map((post) => post.publishedAt)].sort((a, b) => b - a));
    for (const excluded of [base.id, draft, hidden.id, thinkle]) expect(ids).not.toContain(excluded);
    expect(related.every((post) => post.kind === "essay" && post.status === "published" && post.href.startsWith("/essay/"))).toBe(true);
    expect(related[3]!.viewer.isAuthor).toBe(true);

    expect(listRelatedEssays(base.id).map((post) => post.id)).toStrictEqual([twoShared.id, oneSharedNew.id, oneSharedOld.id]);
    expect(listRelatedEssays(base.id, 1)).toHaveLength(1);
    expect(listRelatedEssays("gibt-es-nicht", 3)).toStrictEqual([]);

    // Essays gesperrter Konten erscheinen nicht.
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, boris.id)).run();
    expect(listRelatedEssays(base.id, 12).map((post) => post.author.id)).not.toContain(boris.id);
    expect(getEssayBySlug(twoShared.slug, null)).toBeNull();
    expect(getEssayBySlug(twoShared.slug, admin)).not.toBeNull();
    db.update(schema.users).set({ status: "active" }).where(eq(schema.users.id, boris.id)).run();
  });

  it("wählt den Essay der Woche aus", () => {
    const first = publishNew(tariq, "Erste Wahl der Woche", ["zukunft"]);
    const second = publishNew(emil, "Zweite Wahl der Woche", ["zukunft"]);
    const draft = must(createEssayDraft(emil.id, { isDemo: true })).id;
    const thinkle = must(createThinkle({ authorId: emil.id, kind: "text", body: "Keine Essay." })).id;

    expect(setEssayFeatured("gibt-es-nicht", true)).toMatchObject({ ok: false });
    expect(setEssayFeatured(thinkle, true)).toMatchObject({ ok: false });
    expect(setEssayFeatured(draft, true)).toMatchObject({ ok: false, error: "Nur veröffentlichte Essays können Essay der Woche werden." });

    expect(must(setEssayFeatured(first.id, true))).toMatchObject({ featured: true });
    expect(getFeaturedEssay(null)?.id).toBe(first.id);
    expect(getEssayBySlug(first.slug, null)!.isFeatured).toBe(true);
    // Der zuletzt ausgewählte gilt.
    db.update(schema.essays).set({ featuredAt: 1_000 }).where(eq(schema.essays.postId, first.id)).run();
    must(setEssayFeatured(second.id, true));
    expect(getFeaturedEssay(null)?.id).toBe(second.id);
    expect(must(setEssayFeatured(second.id, false))).toMatchObject({ featured: false });
    expect(getFeaturedEssay(null)?.id).toBe(first.id);
    expect(getEssayBySlug(second.slug, null)!.isFeatured).toBe(false);
    must(setEssayFeatured(first.id, false));
    expect(essayRow(first.id).featuredAt).toBeNull();
  });
});
