import "server-only";

import { and, count, eq, gte, inArray, isNull, or } from "drizzle-orm";

import { type AgentRole, limits } from "@/config/site";
import { db, schema } from "@/db";
import { newId } from "@/lib/ids";
import { cleanLine, cleanText, countChars, hasVisibleText } from "@/lib/text";
import { removeMediaFiles } from "@/server/media/files";
import { notify } from "@/server/notifications";
import { indexPost, unindexPost } from "@/server/search/indexer";

const { posts, users, media, postTopics, topics, resonances, bookmarks, reports } = schema;

/** Ergebnis einer Änderung: entweder gelungen (mit Daten) oder eine Meldung für die Oberfläche. */
export type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

/* ─────────────────────────────── Thinkle erstellen ─────────────────────────────── */

/** So viel Text wird höchstens angesehen (dieselbe Grenze wie im Formular). */
const THINKLE_RAW_MAX = 10_000;

/**
 * So lange gilt eine zweite, gleiche Anfrage als Wiederholung der ersten: Die Antwort auf „Teilen“
 * ging unterwegs verloren, oder das Blatt wurde geschlossen, während sie noch unterwegs war – der
 * zweite Versuch soll keinen zweiten Beitrag anlegen.
 */
export const REPEAT_WINDOW_MS = 60_000;

export type CreateThinkleInput = {
  authorId: string;
  kind: "text" | "audio" | "video";
  /** Text der Thinkle bzw. Beschreibung der Aufnahme */
  body: string;
  mediaId?: string | null;
  /** bis zu drei Themen; bei Antworten gelten die Themen des Gesprächs */
  topicIds?: string[];
  replyToId?: string | null;
  /** nur für freigegebene KI-Beiträge */
  agentRole?: AgentRole | null;
  isDemo?: boolean;
  publishedAt?: number;
};

/**
 * Legt eine Thinkle an – auch als Antwort. Prüft alles, was gelten muss, damit jede aufrufende
 * Stelle (Formular, KI-Freigabe, Beispielinhalte) dieselben Regeln bekommt.
 *
 * Dieselbe Anfrage noch einmal – gleiches Konto, gleiche Form, gleiches Antwortziel, gleicher Text
 * nach dem Reinigen, gleiche Aufnahme (oder keine), veröffentlicht in der letzten Minute – legt
 * nichts Zweites an: Die Antwort nennt den Beitrag, den es schon gibt, genau wie beim ersten Mal.
 * Wer denselben Text absichtlich zweimal teilen will, wartet eine Minute.
 */
export function createThinkle(input: CreateThinkleInput): Result<{ id: string }> {
  const isText = input.kind === "text";
  // Grob begrenzen, bevor gereinigt und gezählt wird: gleich, von welcher Stelle der Text kommt.
  if (typeof input.body !== "string" || input.body.length > THINKLE_RAW_MAX) {
    return fail(isText ? `Eine Thinkle hat höchstens ${limits.thinkleChars} Zeichen. Für mehr gibt es Essays.` : `Die Beschreibung hat höchstens ${limits.captionChars} Zeichen.`);
  }
  const body = isText ? cleanText(input.body) : cleanLine(input.body);
  const length = countChars(body);
  // Unsichtbare Zeichen allein sind kein Gedanke und keine Beschreibung. Ein Emoji oder „?“ schon.
  const visible = hasVisibleText(body);

  if (isText) {
    if (!visible) return fail("Schreib zuerst einen Gedanken.");
    if (length > limits.thinkleChars) return fail(`Eine Thinkle hat höchstens ${limits.thinkleChars} Zeichen. Für mehr gibt es Essays.`);
    if (input.mediaId) return fail("Eine Text-Thinkle hat keine Aufnahme.");
  } else {
    if (!visible) return fail("Beschreib in einem Satz, worum es in der Aufnahme geht.");
    if (length > limits.captionChars) return fail(`Die Beschreibung hat höchstens ${limits.captionChars} Zeichen.`);
    if (!input.mediaId) return fail("Die Aufnahme fehlt. Nimm sie bitte noch einmal auf.");
  }

  const topicIds = [...new Set(input.topicIds ?? [])];
  if (topicIds.length > limits.topicsPerPost) return fail(`Wähle höchstens ${limits.topicsPerPost} Themen.`);

  const now = Date.now();
  const id = newId();

  const outcome = db.transaction((tx): Result<{ id: string; repeated: boolean }> => {
    // Zuerst: Gibt es genau diesen Beitrag schon? Die Suche beginnt bei den Beiträgen dieses Kontos aus
    // der letzten Minute (posts_author_idx) – höchstens eine Handvoll Zeilen. Ein Beitrag mit eigenem
    // Zeitpunkt (Beispielinhalte) ist nie eine Wiederholung.
    if (input.publishedAt === undefined) {
      const twin = tx
        .select({ id: posts.id })
        .from(posts)
        .where(
          and(
            eq(posts.authorId, input.authorId),
            eq(posts.status, "published"),
            gte(posts.publishedAt, now - REPEAT_WINDOW_MS),
            eq(posts.kind, input.kind),
            eq(posts.body, body),
            input.replyToId ? eq(posts.replyToId, input.replyToId) : isNull(posts.replyToId),
            input.mediaId ? eq(posts.mediaId, input.mediaId) : isNull(posts.mediaId),
            input.agentRole ? eq(posts.agentRole, input.agentRole) : isNull(posts.agentRole),
          ),
        )
        .limit(1)
        .get();
      if (twin) return { ok: true, id: twin.id, repeated: true };
    }

    if (input.mediaId) {
      const recording = tx.select().from(media).where(eq(media.id, input.mediaId)).get();
      if (!recording || recording.ownerId !== input.authorId) return fail("Die Aufnahme wurde nicht gefunden. Nimm sie bitte noch einmal auf.");
      if (recording.kind !== input.kind) return fail("Die Aufnahme passt nicht zur gewählten Form.");
      if (recording.status === "failed") return fail("Die Aufnahme konnte nicht verarbeitet werden. Nimm sie bitte noch einmal auf.");
      // Veröffentlicht wird nur, was fertig umgewandelt ist: ein Beitrag hat immer eine abspielbare Aufnahme.
      if (recording.status !== "ready") return fail("Die Aufnahme wird noch vorbereitet. Einen Moment noch, dann kannst du sie teilen.");
      const used = tx.select({ id: posts.id }).from(posts).where(eq(posts.mediaId, input.mediaId)).get();
      if (used) return fail("Diese Aufnahme wurde schon geteilt.");
    }

    let parentAuthorId: string | null = null;
    let rootId: string | null = null;
    let effectiveTopics = topicIds;

    if (input.replyToId) {
      const parent = tx
        .select({ id: posts.id, authorId: posts.authorId, rootId: posts.rootId, status: posts.status, authorStatus: users.status })
        .from(posts)
        .innerJoin(users, eq(users.id, posts.authorId))
        .where(eq(posts.id, input.replyToId))
        .get();
      if (!parent || parent.status !== "published" || parent.authorStatus !== "active") {
        return fail("Der Beitrag, auf den du antwortest, ist nicht mehr verfügbar.");
      }
      parentAuthorId = parent.authorId;
      rootId = parent.rootId ?? parent.id;
      // Antworten gehören zum Gespräch und übernehmen dessen Themen.
      effectiveTopics = tx
        .select({ topicId: postTopics.topicId })
        .from(postTopics)
        .where(eq(postTopics.postId, rootId))
        .orderBy(postTopics.position)
        .all()
        .map((row) => row.topicId);
    } else if (effectiveTopics.length > 0) {
      const known = tx.select({ id: topics.id }).from(topics).where(inArray(topics.id, effectiveTopics)).all();
      if (known.length !== effectiveTopics.length) return fail("Eines der gewählten Themen gibt es nicht mehr.");
    }

    tx.insert(posts)
      .values({
        id,
        authorId: input.authorId,
        kind: input.kind,
        status: "published",
        body,
        mediaId: input.mediaId ?? null,
        isReply: Boolean(input.replyToId),
        replyToId: input.replyToId ?? null,
        rootId,
        agentRole: input.agentRole ?? null,
        createdAt: now,
        publishedAt: input.publishedAt ?? now,
        isDemo: input.isDemo ?? false,
      })
      .run();

    effectiveTopics.forEach((topicId, position) => {
      tx.insert(postTopics).values({ postId: id, topicId, position }).run();
    });

    if (parentAuthorId) notify({ userId: parentAuthorId, type: "reply", actorId: input.authorId, postId: id }, tx);
    return { ok: true, id, repeated: false };
  });

  if (!outcome.ok) return outcome;
  // Der Beitrag von vorhin steht schon im Suchindex.
  if (!outcome.repeated) indexPost(id);
  return { ok: true, id: outcome.id };
}

/* ─────────────────────────────── Löschen und Ausblenden ─────────────────────────────── */

type Actor = { id: string; isAdmin: boolean };

/**
 * Löscht einen Beitrag samt Aufnahme. Antworten anderer bleiben bestehen; sie zeigen dann den
 * Hinweis, dass der ursprüngliche Beitrag entfernt wurde.
 */
export async function deletePost(postId: string, actor: Actor): Promise<Result> {
  const post = db
    .select({ id: posts.id, authorId: posts.authorId, mediaId: posts.mediaId })
    .from(posts)
    .where(eq(posts.id, postId))
    .get();
  if (!post) return fail("Diesen Beitrag gibt es nicht mehr.");
  if (post.authorId !== actor.id && !actor.isAdmin) return fail("Du kannst nur eigene Beiträge löschen.");

  const recording = post.mediaId
    ? db.select({ storageKey: media.storageKey, posterKey: media.posterKey }).from(media).where(eq(media.id, post.mediaId)).get()
    : undefined;

  db.transaction((tx) => {
    tx.delete(reports).where(and(eq(reports.targetType, "post"), eq(reports.targetId, postId))).run();
    tx.delete(posts).where(eq(posts.id, postId)).run();
    if (post.mediaId) tx.delete(media).where(eq(media.id, post.mediaId)).run();
  });
  unindexPost(postId);
  if (recording) await removeMediaFiles([recording.storageKey, recording.posterKey]);
  return { ok: true };
}

/** Moderation: blendet einen Beitrag aus und benachrichtigt die Verfasserin oder den Verfasser. */
export function hidePost(postId: string, reason: string): Result {
  const post = db.select({ authorId: posts.authorId, status: posts.status }).from(posts).where(eq(posts.id, postId)).get();
  if (!post) return fail("Diesen Beitrag gibt es nicht mehr.");
  if (post.status === "draft") return fail("Entwürfe sind nicht öffentlich und können nicht ausgeblendet werden.");
  db.transaction((tx) => {
    tx.update(posts).set({ status: "hidden", hiddenReason: cleanLine(reason).slice(0, 300) }).where(eq(posts.id, postId)).run();
    if (post.status !== "hidden") notify({ userId: post.authorId, type: "hidden", postId }, tx);
  });
  unindexPost(postId);
  return { ok: true };
}

/** Moderation: macht eine Ausblendung rückgängig. */
export function unhidePost(postId: string): Result {
  const post = db.select({ status: posts.status }).from(posts).where(eq(posts.id, postId)).get();
  if (!post) return fail("Diesen Beitrag gibt es nicht mehr.");
  if (post.status !== "hidden") return { ok: true };
  db.update(posts).set({ status: "published", hiddenReason: null }).where(eq(posts.id, postId)).run();
  indexPost(postId);
  return { ok: true };
}

/* ─────────────────────────────── Resonanz und Bibliothek ─────────────────────────────── */

function visiblePost(postId: string) {
  return db
    .select({ id: posts.id, authorId: posts.authorId })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(eq(posts.id, postId), eq(posts.status, "published"), eq(users.status, "active")))
    .get();
}

/** Gibt Resonanz oder nimmt sie zurück. `on` erzwingt einen Zustand; ohne Angabe wird gewechselt. */
export function setResonance(userId: string, postId: string, on?: boolean): Result<{ resonated: boolean; count: number }> {
  const post = visiblePost(postId);
  if (!post) return fail("Diesen Beitrag gibt es nicht mehr.");
  if (post.authorId === userId) return fail("Eigenen Beiträgen kannst du keine Resonanz geben.");

  const key = and(eq(resonances.userId, userId), eq(resonances.postId, postId));
  const result = db.transaction((tx) => {
    const exists = Boolean(tx.select({ postId: resonances.postId }).from(resonances).where(key).get());
    const target = on ?? !exists;
    if (target && !exists) {
      tx.insert(resonances).values({ userId, postId, createdAt: Date.now() }).run();
      notify({ userId: post.authorId, type: "resonance", actorId: userId, postId }, tx);
    } else if (!target && exists) {
      tx.delete(resonances).where(key).run();
    }
    const total = tx.select({ total: count() }).from(resonances).where(eq(resonances.postId, postId)).get();
    return { resonated: target, count: total?.total ?? 0 };
  });
  return { ok: true, ...result };
}

/** Legt einen Beitrag in die Bibliothek oder nimmt ihn heraus. */
export function setBookmark(userId: string, postId: string, on?: boolean): Result<{ bookmarked: boolean }> {
  const key = and(eq(bookmarks.userId, userId), eq(bookmarks.postId, postId));
  const exists = Boolean(db.select({ postId: bookmarks.postId }).from(bookmarks).where(key).get());
  const target = on ?? !exists;
  if (target && !exists) {
    if (!visiblePost(postId)) return fail("Diesen Beitrag gibt es nicht mehr.");
    db.insert(bookmarks).values({ userId, postId, createdAt: Date.now() }).onConflictDoNothing().run();
  } else if (!target && exists) {
    db.delete(bookmarks).where(key).run();
  }
  return { ok: true, bookmarked: target };
}

/** Meldungen, die sich auf gelöschte Ziele beziehen, haben keinen Zweck mehr. */
export function dropReportsFor(targetIds: string[]): void {
  if (targetIds.length === 0) return;
  db.delete(reports).where(or(inArray(reports.targetId, targetIds))).run();
}
