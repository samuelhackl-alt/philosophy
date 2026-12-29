import "server-only";

import { and, count, desc, eq, inArray, isNull, lt, type SQL, sql } from "drizzle-orm";

import { db, type DbOrTx, schema } from "@/db";
import type { NotificationType } from "@/db/schema";
import { newId } from "@/lib/ids";
import { aiEnabled } from "@/server/ai/provider";

const { notifications, users, userAvatars } = schema;

type NotifyInput = { userId: string; type: NotificationType; actorId?: string | null; postId?: string | null };

/**
 * Legt eine Mitteilung an. Niemand bekommt eine Mitteilung über die eigene Handlung, und
 * dieselbe Handlung (z. B. Resonanz geben, zurücknehmen, wieder geben) erzeugt nur eine.
 */
export function notify(input: NotifyInput, tx: DbOrTx = db): void {
  const actorId = input.actorId ?? null;
  const postId = input.postId ?? null;
  if (actorId && actorId === input.userId) return;

  if (input.type === "resonance" || input.type === "follow") {
    const existing = tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, input.userId),
          eq(notifications.type, input.type),
          actorId ? eq(notifications.actorId, actorId) : isNull(notifications.actorId),
          postId ? eq(notifications.postId, postId) : isNull(notifications.postId),
        ),
      )
      .get();
    if (existing) return;
  }

  tx.insert(notifications)
    .values({ id: newId(), userId: input.userId, type: input.type, actorId, postId, createdAt: Date.now() })
    .run();
}

/**
 * Welche Mitteilungen eines Mitglieds gerade gelten. Die Liste und der Zähler in der Navigation
 * benutzen beide genau diese Bedingung, damit die Zahl nie etwas ankündigt, das die Liste nicht zeigt.
 *
 * - Wer gehandelt hat, hat ein aktives Konto (ein gesperrtes Profil gibt es öffentlich nicht mehr).
 * - Der Beitrag ist für das Mitglied zu sehen: öffentlich sichtbar oder der eigene (so bleibt
 *   „Dein Beitrag wurde ausgeblendet.“ stehen, obwohl der Beitrag gerade nicht öffentlich ist).
 * - „Ein KI-Beitrag wartet auf deine Freigabe.“ folgt dem Entwurf: Die Mitteilung gilt nur, solange
 *   zu diesem Beitrag wirklich ein fertiger Entwurf auf die Entscheidung wartet (nicht mehr nach
 *   Freigeben oder Verwerfen, nicht während neu erzeugt wird, nicht ohne eingerichtete KI) – und
 *   je Beitrag nur die neueste. Für sie gilt die Ausnahme „oder der eigene“ nicht: Freigeben lässt
 *   sich ein Entwurf nur zu einem öffentlich sichtbaren Beitrag. Ist der eigene Beitrag
 *   ausgeblendet, ruht die Mitteilung, bis er wieder zu sehen ist.
 */
function currentNotifications(userId: string): SQL | undefined {
  const waitingDraft = aiEnabled()
    ? sql`(
        EXISTS (
          SELECT 1 FROM agent_drafts d
           WHERE d.requested_by = ${userId} AND d.post_id = ${notifications.postId} AND d.status = 'ready'
        )
        AND EXISTS (
          SELECT 1 FROM posts target JOIN users target_author ON target_author.id = target.author_id
           WHERE target.id = ${notifications.postId} AND target.status = 'published' AND target_author.status = 'active'
        )
        AND NOT EXISTS (
          SELECT 1 FROM notifications newer
           WHERE newer.user_id = ${userId} AND newer.type = 'agent_draft' AND newer.post_id = ${notifications.postId}
             AND (newer.created_at > ${notifications.createdAt} OR (newer.created_at = ${notifications.createdAt} AND newer.id > ${notifications.id}))
        )
      )`
    : sql`0`;
  return and(
    eq(notifications.userId, userId),
    sql`(${notifications.actorId} IS NULL OR EXISTS (SELECT 1 FROM users actor WHERE actor.id = ${notifications.actorId} AND actor.status = 'active'))`,
    sql`(${notifications.postId} IS NULL OR EXISTS (
      SELECT 1 FROM posts p JOIN users author ON author.id = p.author_id
       WHERE p.id = ${notifications.postId}
         AND (p.author_id = ${userId} OR (p.status = 'published' AND author.status = 'active'))
    ))`,
    sql`(${notifications.type} <> 'agent_draft' OR ${waitingDraft})`,
  );
}

export function unreadNotificationCount(userId: string): number {
  const row = db
    .select({ total: count() })
    .from(notifications)
    .where(and(currentNotifications(userId), isNull(notifications.readAt)))
    .get();
  return row?.total ?? 0;
}

export type NotificationView = {
  id: string;
  type: NotificationType;
  createdAt: number;
  read: boolean;
  postId: string | null;
  actor: { id: string; username: string; displayName: string; avatarVersion: number | null } | null;
};

/** Die geltenden Mitteilungen eines Mitglieds, neueste zuerst (siehe `currentNotifications`). */
export function listNotifications(userId: string, options: { limit?: number; before?: number } = {}): NotificationView[] {
  const rows = db
    .select({
      id: notifications.id,
      type: notifications.type,
      createdAt: notifications.createdAt,
      readAt: notifications.readAt,
      postId: notifications.postId,
      actorId: users.id,
      actorUsername: users.username,
      actorName: users.displayName,
      actorAvatar: userAvatars.updatedAt,
    })
    .from(notifications)
    .leftJoin(users, eq(users.id, notifications.actorId))
    .leftJoin(userAvatars, eq(userAvatars.userId, users.id))
    .where(and(currentNotifications(userId), options.before ? lt(notifications.createdAt, options.before) : undefined))
    .orderBy(desc(notifications.createdAt))
    .limit(options.limit ?? 50)
    .all();
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    createdAt: row.createdAt,
    read: row.readAt !== null,
    postId: row.postId,
    actor: row.actorId
      ? { id: row.actorId, username: row.actorUsername!, displayName: row.actorName!, avatarVersion: row.actorAvatar ?? null }
      : null,
  }));
}

export function markNotificationsRead(userId: string, ids?: string[]): void {
  db.update(notifications)
    .set({ readAt: Date.now() })
    .where(
      and(
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
        ids && ids.length > 0 ? inArray(notifications.id, ids) : undefined,
      ),
    )
    .run();
}
