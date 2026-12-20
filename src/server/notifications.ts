import "server-only";

import { and, count, desc, eq, inArray, isNull, lt } from "drizzle-orm";

import { db, type DbOrTx, schema } from "@/db";
import type { NotificationType } from "@/db/schema";
import { newId } from "@/lib/ids";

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

export function unreadNotificationCount(userId: string): number {
  const row = db
    .select({ total: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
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
    .where(
      and(eq(notifications.userId, userId), options.before ? lt(notifications.createdAt, options.before) : undefined),
    )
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
