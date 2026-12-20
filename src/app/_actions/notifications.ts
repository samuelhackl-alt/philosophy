"use server";

import { revalidatePath } from "next/cache";

import { type ActionResult, loginRequired } from "@/lib/action-result";
import { getViewer } from "@/server/auth/viewer";
import { markNotificationsRead } from "@/server/notifications";

/** Markiert Mitteilungen als gelesen: bestimmte (`ids`) oder alle. */
export async function markNotificationsReadAction(ids?: string[]): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired("Bitte melde dich neu an.");
  const list = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && id.length <= 40).slice(0, 200) : undefined;
  markNotificationsRead(viewer.id, list);
  revalidatePath("/", "layout");
  return { ok: true };
}
