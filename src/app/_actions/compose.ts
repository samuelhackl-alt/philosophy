"use server";

import { z } from "zod";

import { type ReplyTarget, toReplyTarget, type TopicSuggestion } from "@/components/compose/logic";
import { getViewer } from "@/server/auth/viewer";
import { getPost } from "@/server/posts/queries";
import { RATE, rateLimit } from "@/server/rate-limit";
import { suggestTopicIds } from "@/server/topics";

/* Der Composer fragt beim Tippen nach: so viel Text genügt, um Themen zu erkennen. */
const textSchema = z.string().max(10_000);
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);

/**
 * Themen-Vorschläge für den Composer: `matched` passt zum Text, `own` sind die zuletzt selbst
 * verwendeten und die gefolgten Themen. `null`, wenn niemand angemeldet ist oder zu oft gefragt
 * wurde – der Composer behält dann, was er hat.
 */
export async function suggestTopicsAction(text: string): Promise<TopicSuggestion | null> {
  const viewer = await getViewer();
  if (!viewer) return null;
  const parsed = textSchema.safeParse(text);
  if (!parsed.success) return null;
  const limit = rateLimit(`suggest:${viewer.id}`, RATE.searchPerClient.limit, RATE.searchPerClient.windowMs);
  if (!limit.ok) return null;
  return {
    // Ohne Mitglied bleiben nur die Treffer aus dem Text übrig.
    matched: suggestTopicIds("", parsed.data.slice(0, 2000), 3),
    own: suggestTopicIds(viewer.id, "", 6),
  };
}

/**
 * Der Beitrag, auf den im Blatt geantwortet wird (Verfasserin oder Verfasser, Anfang des Textes).
 * `null`, wenn es ihn nicht gibt oder er nicht öffentlich ist.
 */
export async function loadReplyTargetAction(postId: string): Promise<ReplyTarget | null> {
  const viewer = await getViewer();
  if (!viewer) return null;
  const parsed = idSchema.safeParse(postId);
  if (!parsed.success) return null;
  const post = getPost(parsed.data, { id: viewer.id, isAdmin: viewer.isAdmin });
  if (!post || post.status !== "published") return null;
  return toReplyTarget(post);
}
