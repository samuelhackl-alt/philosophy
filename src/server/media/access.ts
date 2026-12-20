import "server-only";

import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import type { Media } from "@/db/schema";
import { isMediaId } from "@/lib/media/rules";
import type { ViewerRef } from "@/server/posts/types";

const { media, posts, users } = schema;

export type PlayableMedia = {
  media: Media;
  /** true, wenn jede und jeder die Aufnahme sehen darf (veröffentlichter Beitrag eines aktiven Kontos) */
  isPublic: boolean;
};

/**
 * Wer darf eine Aufnahme abspielen?
 *  - die Person, der sie gehört: immer;
 *  - alle, sobald die Aufnahme zu einem veröffentlichten Beitrag eines aktiven Kontos gehört;
 *  - die Moderation auch bei ausgeblendeten Beiträgen und gesperrten Konten.
 * In jedem anderen Fall `null` – die Route antwortet dann wie bei einer falschen Adresse (404),
 * damit niemand erfährt, ob es die Aufnahme gibt. Nur fertige Aufnahmen (`ready`) sind abspielbar.
 */
export function findPlayableMedia(id: string, viewer: ViewerRef): PlayableMedia | null {
  if (!isMediaId(id)) return null;
  const row = db.select().from(media).where(eq(media.id, id)).get();
  if (!row || row.status !== "ready") return null;

  const post = db
    .select({ status: posts.status, authorStatus: users.status })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(eq(posts.mediaId, id))
    .get();
  const isPublic = post?.status === "published" && post.authorStatus === "active";

  if (isPublic) return { media: row, isPublic: true };
  if (viewer && viewer.id === row.ownerId) return { media: row, isPublic: false };
  if (viewer?.isAdmin && post && post.status !== "draft") return { media: row, isPublic: false };
  return null;
}
