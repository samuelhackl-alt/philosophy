"use server";

import { z } from "zod";

import { type ActionResult, loginRequired } from "@/lib/action-result";
import { getViewer } from "@/server/auth/viewer";
import { setFollow } from "@/server/people";
import { RATE, rateLimit, retryText } from "@/server/rate-limit";
import { runToggleForm } from "@/server/toggle-form";
import { setTopicFollow } from "@/server/topics";

const idSchema = z.string().min(1).max(40);

const INVALID = { ok: false as const, error: "Das hat nicht geklappt. Bitte lade die Seite neu und versuch es noch einmal." };

function tooFast(seconds: number) {
  return { ok: false as const, error: `Das war sehr schnell hintereinander. Versuch es ${retryText(seconds)} noch einmal.` };
}

/** Einem Kopf folgen oder nicht mehr folgen. */
export async function setFollowAction(userId: string, on: boolean): Promise<ActionResult<{ following: boolean; followerCount: number }>> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired("Melde dich an, um Köpfen zu folgen.");
  if (!idSchema.safeParse(userId).success || typeof on !== "boolean") return INVALID;
  const limit = rateLimit(`follow:${viewer.id}`, RATE.followPerUser.limit, RATE.followPerUser.windowMs);
  if (!limit.ok) return tooFast(limit.retryAfterSeconds);
  return setFollow(viewer.id, userId, on);
}

/** Dasselbe für ein Formular (Felder `id`, `on`, `weiter`), damit „Folgen“ auch ohne Skript geht – siehe <ToggleForm>. */
export async function followFormAction(formData: FormData): Promise<void> {
  await runToggleForm(formData, setFollowAction);
}

/** Einem Thema folgen oder nicht mehr folgen. */
export async function setTopicFollowAction(topicId: string, on: boolean): Promise<ActionResult<{ following: boolean }>> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired("Melde dich an, um Themen zu folgen.");
  if (!idSchema.safeParse(topicId).success || typeof on !== "boolean") return INVALID;
  const limit = rateLimit(`follow:${viewer.id}`, RATE.followPerUser.limit, RATE.followPerUser.windowMs);
  if (!limit.ok) return tooFast(limit.retryAfterSeconds);
  return setTopicFollow(viewer.id, topicId, on);
}

/** Dasselbe für ein Formular (Felder `id`, `on`, `weiter`): einem Thema ohne Skript folgen – siehe <ToggleForm>. */
export async function topicFollowFormAction(formData: FormData): Promise<void> {
  await runToggleForm(formData, setTopicFollowAction);
}
