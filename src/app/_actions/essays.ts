"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { type ActionResult, loginRequired } from "@/lib/action-result";
import { type FormState, formText } from "@/lib/form-state";
import { getViewer } from "@/server/auth/viewer";
import {
  createEssayDraft,
  discardEssayChanges,
  type EssayEditState,
  publishEssay,
  type PublishEssayResult,
  saveEssayDraft,
  type SaveEssayDraftResult,
  setEssayFeatured,
  unpublishEssay,
} from "@/server/essays";
import { RATE, rateLimit, retryText } from "@/server/rate-limit";

const idSchema = z.string().min(1).max(40);

const SIGNED_OUT = "Deine Sitzung ist abgelaufen. Bitte melde dich in einem neuen Fenster an – dein Text bleibt hier erhalten.";
const INVALID = "Das hat nicht geklappt. Bitte lade die Seite neu und versuch es noch einmal.";

/** Zusätzliche Antworten der Essay-Aktionen, die nicht aus der Fachlogik kommen. */
export type EssayActionFailure = { ok: false; code: "signed_out" | "rate" | "invalid"; error: string };

/**
 * Beginnt einen Essay und öffnet den Editor. Felder (beide optional): `originId` („Zum Essay
 * ausbauen“: eine eigene Thinkle) oder `replyToId` („Replik schreiben“: der Beitrag, auf den
 * geantwortet wird). Als `action` eines Formulars gedacht (`useActionState`).
 */
export async function startEssayAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const viewer = await getViewer();
  if (!viewer) redirect("/anmelden?weiter=/schreiben");

  const originId = formText(formData, "originId") || undefined;
  const replyToId = formText(formData, "replyToId") || undefined;
  if (!idSchema.optional().safeParse(originId).success || !idSchema.optional().safeParse(replyToId).success) {
    return { ok: false, message: INVALID };
  }
  const limit = rateLimit(`post:${viewer.id}`, RATE.postPerUser.limit, RATE.postPerUser.windowMs);
  if (!limit.ok) return { ok: false, message: `Das waren viele neue Entwürfe in kurzer Zeit. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };

  const result = createEssayDraft(viewer.id, { originId, replyToId });
  if (!result.ok) return { ok: false, message: result.error };
  redirect(`/schreiben/${result.id}`);
}

/**
 * Speichert die Arbeitsfassung (auch automatisch alle paar Sekunden). `doc` ist das Dokument aus
 * dem Editor als JSON-Text; `revision` die Fassung, auf der die Änderung aufbaut. Bei
 * `code: "conflict"` wurde nichts überschrieben – `current` ist der Stand auf dem Server.
 */
export async function saveEssayDraftAction(
  postId: string,
  input: { title: string; subtitle: string; doc: string; topicIds: string[]; revision: number },
): Promise<SaveEssayDraftResult | EssayActionFailure> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, code: "signed_out", error: SIGNED_OUT };

  const parsed = z
    .object({
      postId: idSchema,
      title: z.string().max(2000),
      subtitle: z.string().max(2000),
      doc: z.string().max(1_300_000),
      topicIds: z.array(idSchema).max(20),
      revision: z.number().int().min(0),
    })
    .safeParse({ postId, ...input });
  if (!parsed.success) return { ok: false, code: "invalid", error: INVALID };

  const limit = rateLimit(`essay:${viewer.id}`, RATE.essaySavePerUser.limit, RATE.essaySavePerUser.windowMs);
  if (!limit.ok) {
    return { ok: false, code: "rate", error: `Es wurde sehr oft gespeichert. Der nächste Versuch klappt ${retryText(limit.retryAfterSeconds)}.` };
  }

  const { postId: id, ...draft } = parsed.data;
  return saveEssayDraft(id, viewer.id, draft);
}

/** Veröffentlicht den Essay bzw. die Änderungen an einem veröffentlichten Essay. */
export async function publishEssayAction(postId: string, expectedRevision?: number): Promise<PublishEssayResult | EssayActionFailure> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, code: "signed_out", error: SIGNED_OUT };
  if (!idSchema.safeParse(postId).success || !z.number().int().min(0).optional().safeParse(expectedRevision).success) {
    return { ok: false, code: "invalid", error: INVALID };
  }
  const limit = rateLimit(`post:${viewer.id}`, RATE.postPerUser.limit, RATE.postPerUser.windowMs);
  if (!limit.ok) return { ok: false, code: "rate", error: `Das war sehr viel auf einmal. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };

  const result = publishEssay(postId, viewer.id, { expectedRevision });
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** „Zurück in die Entwürfe“: der Essay ist nicht mehr öffentlich, der Text bleibt erhalten. */
export async function unpublishEssayAction(postId: string): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(SIGNED_OUT);
  if (!idSchema.safeParse(postId).success) return { ok: false, error: INVALID };
  const result = unpublishEssay(postId, viewer.id);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** Verwirft unveröffentlichte Änderungen: die Arbeitsfassung entspricht wieder dem öffentlichen Text. */
export async function discardEssayChangesAction(postId: string): Promise<ActionResult<{ state: EssayEditState }>> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(SIGNED_OUT);
  if (!idSchema.safeParse(postId).success) return { ok: false, error: INVALID };
  return discardEssayChanges(postId, viewer.id);
}

/** Moderation: wählt den „Essay der Woche“ aus oder nimmt die Auswahl zurück. */
export async function setEssayFeaturedAction(postId: string, on: boolean): Promise<ActionResult<{ featured: boolean }>> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(SIGNED_OUT);
  if (!viewer.isAdmin) return { ok: false, error: "Das darf nur die Moderation." };
  if (!idSchema.safeParse(postId).success || typeof on !== "boolean") return { ok: false, error: INVALID };
  const result = setEssayFeatured(postId, on);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
