import "server-only";

import { and, count, eq, isNull, like, or } from "drizzle-orm";

import { limits } from "@/config/site";
import { db, type Tx, schema } from "@/db";
import {
  docFromPlainText,
  docToText,
  emptyEssayDoc,
  type EssayDoc,
  essayPublishIssues,
  essayStats,
  parseEssayDoc,
  renderEssayHtml,
} from "@/lib/essay";
import { newId } from "@/lib/ids";
import { cleanLine, countChars, excerpt, slugify } from "@/lib/text";
import { notify } from "@/server/notifications";
import type { Result } from "@/server/posts/mutations";
import { indexPost } from "@/server/search/indexer";
import { forgetShared } from "@/server/shared-memory";

import { existingTopicIds, findOwnEssay, getEssayForEdit, publishedTopicIds } from "./queries";
import type { EssayEditState, PublishEssayResult, SaveEssayDraftInput, SaveEssayDraftResult } from "./types";

const { posts, users, essays, postTopics } = schema;

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** So viele Entwürfe kann ein Konto gleichzeitig haben – genug zum Schreiben, zu wenig zum Vollmüllen. */
const MAX_DRAFTS_PER_AUTHOR = 200;
/** Länge des Auszugs, der im Strom und in der Suche unter dem Titel steht. */
const EXCERPT_CHARS = 300;

const NOT_FOUND = "Diesen Essay gibt es nicht mehr, oder er gehört nicht zu deinem Konto.";
const HIDDEN = "Dieser Essay wurde von der Moderation ausgeblendet. Solange das gilt, kann er nicht veröffentlicht oder zurückgezogen werden.";

const EMPTY_DOC_JSON = JSON.stringify(emptyEssayDoc());

/* ─────────────────────────────── Entwurf anlegen ─────────────────────────────── */

export type CreateEssayDraftOptions = {
  /** „Zum Essay ausbauen“: eine eigene, veröffentlichte Thinkle */
  originId?: string | null;
  /** „Replik schreiben“: der Beitrag, auf den der Essay antwortet */
  replyToId?: string | null;
  isDemo?: boolean;
};

/**
 * Legt einen Entwurf an und gibt seine Kennung zurück (Editor: /schreiben/<id>).
 *
 * - ohne Angaben: ein leerer Entwurf. Gibt es schon einen unberührten leeren Entwurf, wird der
 *   wiederverwendet (`reused`), damit beim wiederholten Öffnen des Editors keine Stapel entstehen.
 * - mit `originId`: der Entwurf beginnt mit Text und Themen der Thinkle und bleibt mit ihr
 *   verbunden. Wurde die Thinkle schon ausgebaut, kommt der vorhandene Essay zurück (`reused`).
 * - mit `replyToId`: eine Replik; sie gehört zum Gespräch des beantworteten Beitrags und beginnt
 *   mit dessen Themen.
 */
export function createEssayDraft(authorId: string, options: CreateEssayDraftOptions = {}): Result<{ id: string; reused: boolean }> {
  const originId = options.originId || null;
  const replyToId = options.replyToId || null;
  if (originId && replyToId) return fail("Ein Essay kann entweder aus einer Thinkle ausgebaut werden oder eine Replik sein – nicht beides.");

  return db.transaction((tx): Result<{ id: string; reused: boolean }> => {
    let doc: EssayDoc = emptyEssayDoc();
    let topicIds: string[] = [];
    let rootId: string | null = null;

    if (originId) {
      const origin = tx
        .select({ id: posts.id, authorId: posts.authorId, kind: posts.kind, status: posts.status, body: posts.body })
        .from(posts)
        .where(eq(posts.id, originId))
        .get();
      if (!origin || origin.authorId !== authorId || origin.kind === "essay" || origin.status !== "published") {
        return fail("Diese Thinkle ist nicht mehr verfügbar. Ausbauen kannst du nur eigene, veröffentlichte Thinkles.");
      }
      const existing = tx
        .select({ id: posts.id })
        .from(posts)
        .where(and(eq(posts.originId, originId), eq(posts.authorId, authorId), eq(posts.kind, "essay")))
        .get();
      if (existing) return { ok: true, id: existing.id, reused: true };
      doc = docFromPlainText(origin.body);
      topicIds = publishedTopicIds(origin.id, tx);
    } else if (replyToId) {
      const parent = tx
        .select({ id: posts.id, rootId: posts.rootId, status: posts.status, authorStatus: users.status })
        .from(posts)
        .innerJoin(users, eq(users.id, posts.authorId))
        .where(eq(posts.id, replyToId))
        .get();
      if (!parent || parent.status !== "published" || parent.authorStatus !== "active") {
        return fail("Der Beitrag, auf den du antworten möchtest, ist nicht mehr verfügbar.");
      }
      rootId = parent.rootId ?? parent.id;
      topicIds = publishedTopicIds(rootId, tx);
    } else {
      const untouched = tx
        .select({ id: posts.id })
        .from(posts)
        .innerJoin(essays, eq(essays.postId, posts.id))
        .where(
          and(
            eq(posts.authorId, authorId),
            eq(posts.kind, "essay"),
            eq(posts.status, "draft"),
            eq(posts.isReply, false),
            eq(posts.isDemo, options.isDemo ?? false),
            isNull(posts.originId),
            isNull(essays.slug),
            eq(essays.revision, 0),
            eq(essays.draftTitle, ""),
            eq(essays.draftSubtitle, ""),
            eq(essays.draftJson, EMPTY_DOC_JSON),
          ),
        )
        .get();
      if (untouched) return { ok: true, id: untouched.id, reused: true };
    }

    if (!options.isDemo) {
      const drafts = tx
        .select({ total: count() })
        .from(posts)
        .where(and(eq(posts.authorId, authorId), eq(posts.kind, "essay"), eq(posts.status, "draft")))
        .get();
      if ((drafts?.total ?? 0) >= MAX_DRAFTS_PER_AUTHOR) {
        return fail(`Du hast schon ${MAX_DRAFTS_PER_AUTHOR} Entwürfe. Lösch einen, den du nicht mehr brauchst, und versuch es noch einmal.`);
      }
    }

    const id = newId();
    const now = Date.now();
    tx.insert(posts)
      .values({
        id,
        authorId,
        kind: "essay",
        status: "draft",
        body: "",
        isReply: Boolean(replyToId),
        replyToId,
        rootId,
        originId,
        createdAt: now,
        publishedAt: null,
        isDemo: options.isDemo ?? false,
      })
      .run();
    tx.insert(essays)
      .values({
        postId: id,
        draftJson: JSON.stringify(doc),
        draftTopicIds: topicIds.slice(0, limits.topicsPerPost),
        draftUpdatedAt: now,
        revision: 0,
        hasUnpublishedChanges: true,
        updatedAt: now,
      })
      .run();
    return { ok: true, id, reused: false };
  });
}

/* ─────────────────────────────── Speichern ─────────────────────────────── */

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function conflict(postId: string, userId: string): SaveEssayDraftResult {
  const current = getEssayForEdit(postId, userId);
  if (!current) return { ok: false, code: "not_found", error: NOT_FOUND };
  return {
    ok: false,
    code: "conflict",
    error:
      "Dieser Essay wurde inzwischen in einem anderen Fenster oder auf einem anderen Gerät gespeichert. Es wurde nichts überschrieben. Übernimm den neueren Stand oder sichere deinen Text, bevor du weiterschreibst.",
    current,
  };
}

/**
 * Speichert die Arbeitsfassung. Der öffentliche Text ändert sich dadurch nie.
 *
 * `revision` ist die Revision, auf der die Fassung aufbaut. Ist auf dem Server schon eine neuere
 * gespeichert, wird nichts geschrieben; das Ergebnis trägt dann den aktuellen Stand (`current`).
 * Liegt genau diese Fassung schon dort, ist das kein Konflikt: das Speichern lässt sich wiederholen,
 * und die Antwort nennt die aktuelle Revision.
 * Die Funktion ist für das automatische Speichern alle paar Sekunden gedacht: eine Prüfung des
 * Dokuments, ein Lesen, ein Schreiben.
 */
export function saveEssayDraft(postId: string, userId: string, input: SaveEssayDraftInput): SaveEssayDraftResult {
  const invalid = (error: string): SaveEssayDraftResult => ({ ok: false, code: "invalid", error });

  if (typeof input.title !== "string" || typeof input.subtitle !== "string" || input.title.length > 4000 || input.subtitle.length > 4000) {
    return invalid("Titel oder Untertitel sind zu lang.");
  }
  const title = cleanLine(input.title);
  const subtitle = cleanLine(input.subtitle);
  if (countChars(title) > limits.essayTitleChars) return invalid(`Der Titel hat höchstens ${limits.essayTitleChars} Zeichen.`);
  if (countChars(subtitle) > limits.essaySubtitleChars) return invalid(`Der Untertitel hat höchstens ${limits.essaySubtitleChars} Zeichen.`);

  if (!Number.isInteger(input.revision) || input.revision < 0) {
    return invalid("Der Stand des Entwurfs ist unklar. Lade die Seite neu und versuch es noch einmal.");
  }
  if (!Array.isArray(input.topicIds) || input.topicIds.some((id) => typeof id !== "string" || id.length === 0 || id.length > 40)) {
    return invalid("Die Themen konnten nicht gelesen werden. Lade die Seite neu und wähle sie noch einmal.");
  }
  const topicIds = [...new Set(input.topicIds)];
  if (topicIds.length > limits.topicsPerPost) return invalid(`Wähle höchstens ${limits.topicsPerPost} Themen.`);

  const parsed = parseEssayDoc(input.doc);
  if (!parsed.ok) return invalid(parsed.error);
  const stats = essayStats(parsed.doc);

  const outcome = db.transaction((tx): SaveEssayDraftResult | "conflict" => {
    const row = findOwnEssay(postId, userId, tx);
    if (!row) return { ok: false, code: "not_found", error: NOT_FOUND };
    const { post, essay } = row;
    const unchanged =
      essay.draftTitle === title && essay.draftSubtitle === subtitle && essay.draftJson === parsed.json && sameList(essay.draftTopicIds, topicIds);
    // Eine andere Revision ist nur dann ein Konflikt, wenn auch etwas anderes gespeichert werden soll.
    // Dieselbe Fassung noch einmal heißt: die Antwort auf das erste Speichern kam nie an (Funkloch).
    if (essay.revision !== input.revision && !unchanged) return "conflict";

    if (existingTopicIds(topicIds, tx).length !== topicIds.length) {
      return invalid("Eines der gewählten Themen gibt es nicht mehr. Wähle die Themen bitte neu.");
    }

    if (unchanged) {
      return {
        ok: true,
        revision: essay.revision,
        savedAt: essay.draftUpdatedAt,
        hasUnpublishedChanges: post.status !== "draft" && essay.hasUnpublishedChanges,
        ...stats,
      };
    }

    // Wer eine Änderung von Hand zurücknimmt, hat wieder genau den öffentlichen Stand.
    const differsFromPublished =
      post.status === "draft" ||
      essay.title !== title ||
      essay.subtitle !== subtitle ||
      essay.contentJson !== parsed.json ||
      !sameList(publishedTopicIds(postId, tx), topicIds);

    const now = Date.now();
    const revision = essay.revision + 1;
    tx.update(essays)
      .set({
        draftTitle: title,
        draftSubtitle: subtitle,
        draftJson: parsed.json,
        draftTopicIds: topicIds,
        draftUpdatedAt: now,
        revision,
        hasUnpublishedChanges: differsFromPublished,
      })
      .where(eq(essays.postId, postId))
      .run();
    return { ok: true, revision, savedAt: now, hasUnpublishedChanges: post.status !== "draft" && differsFromPublished, ...stats };
  });

  return outcome === "conflict" ? conflict(postId, userId) : outcome;
}

/**
 * „Änderungen verwerfen“: setzt die Arbeitsfassung auf den veröffentlichten Stand zurück und
 * liefert sie für den Editor.
 */
export function discardEssayChanges(postId: string, userId: string): Result<{ state: EssayEditState }> {
  const outcome = db.transaction((tx): Result => {
    const row = findOwnEssay(postId, userId, tx);
    if (!row) return fail(NOT_FOUND);
    const { post, essay } = row;
    if (post.status === "draft" || !essay.slug) {
      return fail("Dieser Essay ist nicht veröffentlicht. Es gibt keinen öffentlichen Stand, zu dem du zurückkehren könntest.");
    }
    tx.update(essays)
      .set({
        draftTitle: essay.title,
        draftSubtitle: essay.subtitle,
        draftJson: essay.contentJson,
        draftTopicIds: publishedTopicIds(postId, tx),
        draftUpdatedAt: Date.now(),
        revision: essay.revision + 1,
        hasUnpublishedChanges: false,
      })
      .where(eq(essays.postId, postId))
      .run();
    return { ok: true };
  });
  if (!outcome.ok) return outcome;
  const state = getEssayForEdit(postId, userId);
  return state ? { ok: true, state } : fail(NOT_FOUND);
}

/* ─────────────────────────────── Veröffentlichen ─────────────────────────────── */

/** Eine freie Adresse aus dem Titel: „Über das Zögern“ → „ueber-das-zoegern“, bei Gleichstand „…-2“, „…-3“. */
function uniqueSlug(tx: Tx, title: string): string {
  const base = slugify(title, 80) || "essay";
  // `base` besteht nur aus a–z, 0–9 und „-“: im LIKE-Muster gibt es also keine Platzhalter.
  const taken = new Set(
    tx
      .select({ slug: essays.slug })
      .from(essays)
      .where(or(eq(essays.slug, base), like(essays.slug, `${base}-%`)))
      .all()
      .map((row) => row.slug),
  );
  if (!taken.has(base)) return base;
  for (let counter = 2; ; counter++) {
    const candidate = `${base}-${counter}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export type PublishEssayOptions = {
  /** Zeitpunkt der ersten Veröffentlichung (für Beispielinhalte); später nicht mehr änderbar */
  publishedAt?: number;
  /** die Revision, die die schreibende Person vor sich hat; weicht sie ab, wird nicht veröffentlicht */
  expectedRevision?: number;
};

/**
 * Veröffentlicht die Arbeitsfassung: beim ersten Mal entstehen Adresse und Datum, jedes Mal wird
 * der öffentliche Stand (Titel, Untertitel, Text, Themen) aus der Arbeitsfassung neu gebildet.
 * Schlägt eine Regel fehl, nennt `issues` alle verletzten Regeln auf einmal.
 */
export function publishEssay(postId: string, userId: string, options: PublishEssayOptions = {}): PublishEssayResult {
  const refuse = (code: "not_found" | "hidden" | "conflict", error: string): PublishEssayResult => ({ ok: false, code, error, issues: [] });

  const outcome = db.transaction((tx): PublishEssayResult => {
    const row = findOwnEssay(postId, userId, tx);
    if (!row) return refuse("not_found", NOT_FOUND);
    const { post, essay } = row;
    if (post.status === "hidden") return refuse("hidden", HIDDEN);
    if (options.expectedRevision !== undefined && options.expectedRevision !== essay.revision) {
      return refuse(
        "conflict",
        "Dieser Essay wurde inzwischen in einem anderen Fenster oder auf einem anderen Gerät geändert. Lade die Seite neu und prüfe den Text, bevor du veröffentlichst.",
      );
    }
    if (post.status === "published" && essay.slug && !essay.hasUnpublishedChanges) {
      // Nichts Neues: der öffentliche Stand ist schon die Arbeitsfassung.
      return { ok: true, id: postId, slug: essay.slug, href: `/essay/${essay.slug}`, firstPublication: false, publishedAt: post.publishedAt ?? post.createdAt };
    }

    const parsed = parseEssayDoc(essay.draftJson);
    if (!parsed.ok) return { ok: false, code: "rules", error: parsed.error, issues: [{ field: "text", message: parsed.error }] };

    const title = essay.draftTitle;
    const subtitle = essay.draftSubtitle;
    const topicIds = existingTopicIds(essay.draftTopicIds, tx);
    const issues = essayPublishIssues({ title, subtitle, doc: parsed.doc, topicCount: essay.draftTopicIds.length });
    if (topicIds.length !== essay.draftTopicIds.length && !issues.some((issue) => issue.field === "topics")) {
      issues.push({ field: "topics", message: "Eines der gewählten Themen gibt es nicht mehr. Wähle die Themen bitte neu." });
    }
    if (issues.length > 0) return { ok: false, code: "rules", error: issues.map((issue) => issue.message).join(" "), issues };

    const now = Date.now();
    const firstPublication = essay.slug === null;
    const slug = essay.slug ?? uniqueSlug(tx, title);
    const requested = options.publishedAt;
    const publishedAt =
      post.publishedAt ?? (typeof requested === "number" && Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), now) : now);

    const rendered = renderEssayHtml(parsed.doc);
    const stats = essayStats(parsed.doc);

    tx.update(essays)
      .set({
        slug,
        title,
        subtitle,
        contentJson: parsed.json,
        contentHtml: rendered.html,
        contentText: docToText(parsed.doc, { includeFootnotes: true }),
        wordCount: stats.wordCount,
        readingMinutes: stats.readingMinutes,
        hasUnpublishedChanges: false,
        // Erste Veröffentlichung: derselbe Zeitpunkt wie das Datum des Essays; danach: jetzt.
        updatedAt: firstPublication ? publishedAt : now,
      })
      .where(eq(essays.postId, postId))
      .run();
    tx.update(posts)
      .set({ status: "published", body: excerpt(docToText(parsed.doc), EXCERPT_CHARS), publishedAt, hiddenReason: null })
      .where(eq(posts.id, postId))
      .run();

    tx.delete(postTopics).where(eq(postTopics.postId, postId)).run();
    topicIds.forEach((topicId, position) => {
      tx.insert(postTopics).values({ postId, topicId, position }).run();
    });

    if (firstPublication && post.replyToId) {
      const parent = tx.select({ authorId: posts.authorId, status: posts.status }).from(posts).where(eq(posts.id, post.replyToId)).get();
      if (parent && parent.status === "published") notify({ userId: parent.authorId, type: "replik", actorId: userId, postId }, tx);
    }

    return { ok: true, id: postId, slug, href: `/essay/${slug}`, firstPublication, publishedAt };
  });

  if (outcome.ok) indexPost(postId);
  return outcome;
}

/**
 * „Zurück in die Entwürfe“: der Essay ist nicht mehr öffentlich und nicht mehr in der Suche.
 * Adresse und Datum bleiben für eine spätere Veröffentlichung erhalten; Antworten bleiben stehen.
 */
export function unpublishEssay(postId: string, userId: string): Result {
  const outcome = db.transaction((tx): Result => {
    const row = findOwnEssay(postId, userId, tx);
    if (!row) return fail(NOT_FOUND);
    if (row.post.status === "hidden") return fail(HIDDEN);
    if (row.post.status === "draft") return { ok: true };
    tx.update(posts).set({ status: "draft" }).where(eq(posts.id, postId)).run();
    tx.update(essays).set({ hasUnpublishedChanges: true, featuredAt: null }).where(eq(essays.postId, postId)).run();
    return { ok: true };
  });
  // Liest den neuen Stand und nimmt den Essay damit aus dem Suchindex.
  if (outcome.ok) indexPost(postId);
  return outcome;
}

/* ─────────────────────────────── Essay der Woche ─────────────────────────────── */

/**
 * Moderation: wählt einen veröffentlichten Essay als „Essay der Woche“ aus oder nimmt die Auswahl
 * zurück. Gezeigt wird der zuletzt ausgewählte (`getFeaturedEssay`). Die aufrufende Stelle prüft,
 * dass ein Mitglied der Moderation handelt (`requireAdmin`).
 */
export function setEssayFeatured(postId: string, on: boolean): Result<{ featured: boolean }> {
  const row = db
    .select({ status: posts.status, slug: essays.slug })
    .from(posts)
    .innerJoin(essays, eq(essays.postId, posts.id))
    .where(and(eq(posts.id, postId), eq(posts.kind, "essay")))
    .get();
  if (!row) return fail("Diesen Essay gibt es nicht mehr.");
  if (on && (row.status !== "published" || !row.slug)) return fail("Nur veröffentlichte Essays können Essay der Woche werden.");
  db.update(essays)
    .set({ featuredAt: on ? Date.now() : null })
    .where(eq(essays.postId, postId))
    .run();
  // Welcher Essay der Woche ist, merkt sich der Server kurz – die Auswahl gilt sofort.
  forgetShared();
  return { ok: true, featured: on };
}
