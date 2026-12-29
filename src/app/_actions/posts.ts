"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { limits } from "@/config/site";
import { type ActionResult, loginRequired, thinkleLoginRequired, type ThinkleFormState } from "@/lib/action-result";
import { formText } from "@/lib/form-state";
import { cleanText } from "@/lib/text";
import { getViewer } from "@/server/auth/viewer";
import { createThinkle, deletePost, setBookmark, setResonance } from "@/server/posts/mutations";
import { RATE, rateLimit, retryText } from "@/server/rate-limit";
import { runToggleForm } from "@/server/toggle-form";

const idSchema = z.string().min(1).max(40);

const thinkleSchema = z.object({
  kind: z.enum(["text", "audio", "video"]),
  body: z.string().max(10_000),
  mediaId: idSchema.optional(),
  replyToId: idSchema.optional(),
  topicIds: z.array(idSchema).max(limits.topicsPerPost),
});

const INVALID = { ok: false as const, error: "Das hat nicht geklappt. Bitte lade die Seite neu und versuch es noch einmal." };

/** So viel vom abgeschickten Text geht nach einem Fehlschlag zurück ins Feld (die Grenze des Formulars). */
const KEPT_BODY_MAX = 10_000;

/**
 * Teilt eine Thinkle (auch als Antwort). Formularfelder: `kind` (text | audio | video), `body`,
 * `mediaId` (bei Audio und Video), `replyToId` (bei Antworten), `topic` (mehrfach, Themen-IDs) und
 * `viewerId` – das Konto, für das das Formular gezeichnet wurde.
 *
 * Jede Ablehnung trägt den abgeschickten Text in `values` (gereinigt und begrenzt): Ohne Skript zeichnet
 * der Server das Formular damit neu, und wer zu viel geschrieben hat, kann kürzen statt neu zu tippen.
 * Dieselbe Anfrage ein zweites Mal (die erste Antwort ging verloren) bekommt dieselbe Antwort wie beim
 * ersten Mal – siehe `createThinkle`.
 */
export async function createThinkleAction(_previous: ThinkleFormState, formData: FormData): Promise<ThinkleFormState> {
  const viewer = await getViewer();
  if (!viewer) return thinkleLoginRequired(formText(formData, "replyToId") !== "");

  const values = { body: cleanText(formText(formData, "body").slice(0, KEPT_BODY_MAX)) };
  const refuse = (message: string): ThinkleFormState => ({ ok: false, message, values });

  // Das Formular wurde für ein anderes Konto gezeichnet: Im selben Browser hat sich inzwischen (in einem
  // anderen Tab) jemand anderes angemeldet. Der Beitrag erschiene sonst unter einem anderen Namen, als das
  // Formular zeigt.
  const drawnFor = formText(formData, "viewerId");
  if (drawnFor !== "" && drawnFor !== viewer.id) {
    return refuse("Du bist in diesem Browser inzwischen mit einem anderen Konto angemeldet. Lade die Seite neu, bevor du teilst.");
  }

  const parsed = thinkleSchema.safeParse({
    kind: formText(formData, "kind") || "text",
    body: formText(formData, "body"),
    mediaId: formText(formData, "mediaId") || undefined,
    replyToId: formText(formData, "replyToId") || undefined,
    topicIds: [...new Set(formData.getAll("topic").filter((value): value is string => typeof value === "string"))],
  });
  if (!parsed.success) {
    const tooManyTopics = parsed.error.issues.some((issue) => issue.path[0] === "topicIds");
    return refuse(tooManyTopics ? `Wähle höchstens ${limits.topicsPerPost} Themen.` : INVALID.error);
  }

  const limit = rateLimit(`post:${viewer.id}`, RATE.postPerUser.limit, RATE.postPerUser.windowMs);
  if (!limit.ok) {
    return refuse(`Du teilst gerade sehr viel auf einmal. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.`);
  }

  const result = createThinkle({ authorId: viewer.id, ...parsed.data });
  if (!result.ok) return refuse(result.error);

  revalidatePath("/", "layout");
  return { ok: true, postId: result.id, href: `/t/${result.id}` };
}

/** Resonanz geben oder zurücknehmen. */
export async function setResonanceAction(postId: string, on: boolean): Promise<ActionResult<{ resonated: boolean; count: number }>> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired("Melde dich an, um Resonanz zu geben.");
  if (!idSchema.safeParse(postId).success || typeof on !== "boolean") return INVALID;
  const limit = rateLimit(`reaction:${viewer.id}`, RATE.reactionPerUser.limit, RATE.reactionPerUser.windowMs);
  if (!limit.ok) return { ok: false, error: `Das war sehr schnell hintereinander. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };
  return setResonance(viewer.id, postId, on);
}

/** Dasselbe für ein Formular (Felder `id`, `on`, `weiter`), damit Resonanz auch ohne Skript geht – siehe <ToggleForm>. */
export async function resonanceFormAction(formData: FormData): Promise<void> {
  await runToggleForm(formData, setResonanceAction);
}

/** In die Bibliothek legen oder daraus entfernen. */
export async function setBookmarkAction(postId: string, on: boolean): Promise<ActionResult<{ bookmarked: boolean }>> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired("Melde dich an, um Beiträge in deiner Bibliothek zu sammeln.");
  if (!idSchema.safeParse(postId).success || typeof on !== "boolean") return INVALID;
  const limit = rateLimit(`reaction:${viewer.id}`, RATE.reactionPerUser.limit, RATE.reactionPerUser.windowMs);
  if (!limit.ok) return { ok: false, error: `Das war sehr schnell hintereinander. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };
  return setBookmark(viewer.id, postId, on);
}

/** Dasselbe für ein Formular (Felder `id`, `on`, `weiter`): die Bibliothek ohne Skript – siehe <ToggleForm>. */
export async function bookmarkFormAction(formData: FormData): Promise<void> {
  await runToggleForm(formData, setBookmarkAction);
}

/** Löscht einen eigenen Beitrag (die Moderation darf jeden löschen). */
export async function deletePostAction(postId: string): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired("Melde dich an, um Beiträge zu löschen.");
  if (!idSchema.safeParse(postId).success) return INVALID;
  const result = await deletePost(postId, { id: viewer.id, isAdmin: viewer.isAdmin });
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
