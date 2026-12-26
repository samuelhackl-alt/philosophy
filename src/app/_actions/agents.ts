"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { AGENT_ROLES } from "@/config/site";
import { type ActionResult, loginRequired } from "@/lib/action-result";
import {
  type AgentDraftView,
  agentQuota,
  aiEnabled,
  approveAgentDraft,
  discardAgentDraft,
  getOpenAgentDraft,
  regenerateAgentDraft,
  requestAgentDraft,
} from "@/server/ai";
import { getViewer } from "@/server/auth/viewer";
import { RATE, rateLimit, retryText } from "@/server/rate-limit";

/**
 * KI-Agenten im Gespräch. Ein Mitglied holt einen Agenten dazu (Rückfrage, Gegenrede oder
 * Zusammenfassung), liest dessen Entwurf und gibt ihn frei – erst dann steht der Beitrag im
 * Gespräch, gekennzeichnet als KI-Beitrag mit „freigegeben von …“. Ohne Freigabe erscheint nichts.
 */

const idSchema = z.string().min(1).max(40);
const roleSchema = z.enum(AGENT_ROLES);

const INVALID = { ok: false as const, error: "Das hat nicht geklappt. Bitte lade die Seite neu und versuch es noch einmal." };
const OFF = { ok: false as const, error: "KI-Agenten sind auf dieser Plattform gerade nicht eingerichtet." };
const LOGIN = "Melde dich an, um einen KI-Agenten dazuzuholen.";

export type AgentQuota = { used: number; limit: number; remaining: number };

/**
 * Jede Anfrage, die ein Modell aufrufen kann (neuer Entwurf, „Neu erzeugen“), zählt hier mit –
 * auch die abgelehnten. Die Grenzen pro Tag stehen in der Datenbank; diese hier bremst, bevor
 * überhaupt etwas angelegt wird.
 */
function tooManyAgentRequests(userId: string): { ok: false; error: string } | null {
  const limit = rateLimit(`agent:${userId}`, RATE.agentRequestPerUser.limit, RATE.agentRequestPerUser.windowMs);
  if (limit.ok) return null;
  return { ok: false, error: `Du holst gerade sehr oft einen KI-Agenten dazu. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };
}

/** Holt einen KI-Agenten zu einem Beitrag. Der Entwurf entsteht im Hintergrund (Zustand `pending`). */
export async function requestAgentDraftAction(postId: string, role: string): Promise<ActionResult<{ draft: AgentDraftView; quota: AgentQuota }>> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(LOGIN);
  if (!aiEnabled()) return OFF;
  const parsedRole = roleSchema.safeParse(role);
  if (!idSchema.safeParse(postId).success || !parsedRole.success) return INVALID;
  const limited = tooManyAgentRequests(viewer.id);
  if (limited) return limited;

  const result = requestAgentDraft({ postId, role: parsedRole.data, userId: viewer.id });
  if (!result.ok) return result;
  return { ok: true, draft: result.draft, quota: agentQuota(viewer.id) };
}

/**
 * Der offene Entwurf des Mitglieds zu diesem Beitrag (oder `null`). Die Oberfläche fragt damit
 * alle ein bis zwei Sekunden nach, solange der Zustand `pending` ist.
 */
export async function getAgentDraftAction(postId: string): Promise<ActionResult<{ draft: AgentDraftView | null }>> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(LOGIN);
  if (!idSchema.safeParse(postId).success) return INVALID;
  // großzügig, aber nicht unbegrenzt: Nachfragen kosten nur einen Blick in die Datenbank
  const limit = rateLimit(`agent-poll:${viewer.id}`, 240, 60_000);
  if (!limit.ok) return { ok: false, error: `Das waren sehr viele Nachfragen. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };
  return { ok: true, draft: aiEnabled() ? getOpenAgentDraft(viewer.id, postId) : null };
}

/** Gibt den Entwurf frei: Er erscheint als gekennzeichneter KI-Beitrag im Gespräch. */
export async function approveAgentDraftAction(draftId: string): Promise<ActionResult<{ postId: string; href: string }>> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(LOGIN);
  if (!idSchema.safeParse(draftId).success) return INVALID;
  const limit = rateLimit(`post:${viewer.id}`, RATE.postPerUser.limit, RATE.postPerUser.windowMs);
  if (!limit.ok) return { ok: false, error: `Du teilst gerade sehr viel auf einmal. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };

  const result = approveAgentDraft(draftId, viewer.id);
  if (!result.ok) return result;
  revalidatePath("/", "layout");
  return { ok: true, postId: result.postId, href: `/t/${result.postId}` };
}

/** Lässt den Agenten einen neuen Entwurf schreiben (begrenzt je Entwurf). */
export async function regenerateAgentDraftAction(draftId: string): Promise<ActionResult<{ draft: AgentDraftView }>> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(LOGIN);
  if (!aiEnabled()) return OFF;
  if (!idSchema.safeParse(draftId).success) return INVALID;
  const limited = tooManyAgentRequests(viewer.id);
  if (limited) return limited;
  return regenerateAgentDraft(draftId, viewer.id);
}

/** Verwirft den Entwurf; sein Text wird gelöscht. */
export async function discardAgentDraftAction(draftId: string): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(LOGIN);
  if (!idSchema.safeParse(draftId).success) return INVALID;
  return discardAgentDraft(draftId, viewer.id);
}
