import "server-only";

import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { AGENT_ROLES, type AgentRole, agentRoleLabels } from "@/config/site";
import { db, schema } from "@/db";
import type { AgentDraft } from "@/db/schema";
import { newId } from "@/lib/ids";
import { notify } from "@/server/notifications";
import { createThinkle, type Result } from "@/server/posts/mutations";
import { getPostsByIds, getThread } from "@/server/posts/queries";
import type { PostView } from "@/server/posts/types";
import { RATE } from "@/server/rate-limit";

import { buildAgentPrompt, checkAgentOutput, PROMPT_LIMITS, threadToAgentInput } from "./prompt";
import { aiEnabled, getAiProvider, logAiCall } from "./provider";
import { forgetRun, isRunActive, markScheduled, runningWork, startRun, trackRun } from "./runs";
import { type AiPurpose, toAiError } from "./types";
import { AI_USAGE_WINDOW_MS, countAiUsage, recordAiUsage } from "./usage";

/**
 * KI-Agenten: Ein Mitglied holt einen Agenten in ein Gespräch, der Agent schreibt einen Entwurf,
 * und nur das Mitglied entscheidet, ob daraus ein Beitrag wird.
 *
 *   requestAgentDraft → (im Hintergrund) runAgentDraft → ready | failed
 *   ready  → approveAgentDraft (veröffentlicht als gekennzeichnete Antwort) | regenerateAgentDraft | discardAgentDraft
 *
 * Ein Entwurf ist nur für das Mitglied sichtbar, das ihn angefordert hat. Nichts hier
 * veröffentlicht von selbst.
 */

const { agentDrafts, users, essays, notifications } = schema;

const OPEN_STATUSES = ["pending", "ready", "failed"] as const;

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const NOT_AVAILABLE = "Die KI-Agenten sind auf dieser Plattform gerade nicht eingerichtet.";
const DRAFT_GONE = "Diesen Entwurf gibt es nicht mehr.";
const POST_GONE = "Der Beitrag, zu dem der Entwurf gehört, ist nicht mehr verfügbar. Du kannst den Entwurf verwerfen.";
const INTERRUPTED = "Die Erzeugung wurde unterbrochen. Erzeuge den Entwurf neu oder verwirf ihn.";

const draftKey = (id: string) => `draft:${id}`;

/* ─────────────────────────────── Ansicht ─────────────────────────────── */

/** Ein Entwurf, wie ihn das Mitglied sieht, das ihn angefordert hat. */
export type AgentDraftView = {
  id: string;
  /** der Beitrag, auf den der Entwurf antwortet */
  postId: string;
  role: AgentRole;
  roleName: string;
  status: AgentDraft["status"];
  /** der Text des Entwurfs; nur bei `ready` und `approved` gefüllt */
  body: string;
  /** Meldung für die Oberfläche; nur bei `failed` */
  error: string | null;
  /** wie oft sich der Entwurf noch neu erzeugen lässt */
  regenerationsLeft: number;
  createdAt: number;
  /** die veröffentlichte Antwort, nach der Freigabe */
  publishedPostId: string | null;
};

function toView(draft: AgentDraft): AgentDraftView {
  const visible = draft.status === "ready" || draft.status === "approved";
  const open = draft.status === "pending" || draft.status === "ready" || draft.status === "failed";
  return {
    id: draft.id,
    postId: draft.postId,
    role: draft.role,
    roleName: agentRoleLabels[draft.role].name,
    status: draft.status,
    body: visible ? draft.body : "",
    error: draft.status === "failed" ? draft.error || INTERRUPTED : null,
    regenerationsLeft: open ? Math.max(0, 1 + RATE.agentRegenerations - draft.attempts) : 0,
    createdAt: draft.createdAt,
    publishedPostId: draft.publishedPostId,
  };
}

/**
 * Ein Entwurf, der „pending“ ist, obwohl in diesem Prozess nichts mehr für ihn läuft, wurde von
 * einem Neustart abgebrochen. Er wird beim Lesen als fehlgeschlagen markiert, damit das Mitglied
 * nicht endlos wartet.
 */
function settleStale(draft: AgentDraft): AgentDraft {
  if (draft.status !== "pending" || isRunActive(draftKey(draft.id))) return draft;
  db.update(agentDrafts)
    .set({ status: "failed", error: INTERRUPTED })
    .where(and(eq(agentDrafts.id, draft.id), eq(agentDrafts.status, "pending")))
    .run();
  forgetRun(draftKey(draft.id));
  return db.select().from(agentDrafts).where(eq(agentDrafts.id, draft.id)).get() ?? draft;
}

function ownDraft(draftId: string, userId: string): AgentDraft | null {
  if (!draftId || !userId) return null;
  const draft = db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId)).get();
  if (!draft || draft.requestedBy !== userId) return null;
  return settleStale(draft);
}

/* ─────────────────────────────── Grenzen ─────────────────────────────── */

/**
 * Wie viele Entwürfe das Mitglied in den letzten 24 Stunden angefordert hat und noch anfordern
 * kann. Gezählt wird im Verbrauchsbuch (`ai_usage`), nicht an den Entwürfen: die verschwinden,
 * wenn ihr Beitrag gelöscht wird.
 */
export function agentQuota(userId: string, now = Date.now()): { used: number; limit: number; remaining: number } {
  const used = countAiUsage("agent_draft", now - AI_USAGE_WINDOW_MS, { userId });
  return { used, limit: RATE.agentPerUserPerDay, remaining: Math.max(0, RATE.agentPerUserPerDay - used) };
}

/* ─────────────────────────────── Anfordern ─────────────────────────────── */

export type RequestAgentDraftInput = { postId: string; role: AgentRole; userId: string };

/**
 * Legt einen Entwurf an (`pending`) und startet die Erzeugung im Hintergrund; die Anfrage des
 * Mitglieds wartet nicht auf das Modell. Mit `start: false` wird nur angelegt – dann führt die
 * aufrufende Stelle `runAgentDraft` selbst aus.
 */
export function requestAgentDraft(input: RequestAgentDraftInput, options: { start?: boolean } = {}): Result<{ draft: AgentDraftView }> {
  if (!aiEnabled()) return fail(NOT_AVAILABLE);
  if (!(AGENT_ROLES as readonly string[]).includes(input.role)) return fail("Wähle eine Rolle: Rückfrage, Gegenrede oder Zusammenfassung.");

  const member = db.select({ status: users.status }).from(users).where(eq(users.id, input.userId)).get();
  if (!member || member.status !== "active") return fail("Melde dich an, um einen KI-Agenten dazuzuholen.");

  // Öffentlich sichtbar heißt: veröffentlicht und von einem aktiven Konto – so sieht es ein Gast.
  const thread = getThread(input.postId, null, { replies: "none" });
  if (!thread) return fail("Diesen Beitrag gibt es nicht mehr, oder er ist nicht öffentlich.");

  const now = Date.now();
  const outcome = db.transaction((tx): Result<{ id: string }> => {
    const existing = tx
      .select({ id: agentDrafts.id, status: agentDrafts.status })
      .from(agentDrafts)
      .where(and(eq(agentDrafts.requestedBy, input.userId), eq(agentDrafts.postId, input.postId), inArray(agentDrafts.status, OPEN_STATUSES)))
      .all();
    if (existing.some((draft) => draft.status !== "failed")) {
      return fail("Zu diesem Beitrag wartet schon ein KI-Entwurf auf dich. Gib ihn frei oder verwirf ihn, bevor du einen neuen anforderst.");
    }

    const since = now - AI_USAGE_WINDOW_MS;
    if (countAiUsage("agent_draft", since, { userId: input.userId, executor: tx }) >= RATE.agentPerUserPerDay) {
      return fail(`Du hast in den letzten 24 Stunden schon ${RATE.agentPerUserPerDay} KI-Entwürfe angefordert. Mehr sind pro Tag nicht vorgesehen – morgen geht es weiter.`);
    }
    if (countAiUsage("agent_draft", since, { executor: tx }) >= RATE.agentGlobalPerDay) {
      return fail("Die KI-Agenten haben heute schon sehr viele Entwürfe geschrieben und machen eine Pause. Morgen stehen sie wieder bereit.");
    }

    // Ein fehlgeschlagener Entwurf macht Platz für den neuen (auch mit anderer Rolle).
    for (const draft of existing) {
      tx.update(agentDrafts).set({ status: "discarded", decidedAt: now }).where(eq(agentDrafts.id, draft.id)).run();
    }

    const id = newId();
    tx.insert(agentDrafts).values({ id, postId: input.postId, requestedBy: input.userId, role: input.role, status: "pending", createdAt: now }).run();
    recordAiUsage(tx, { purpose: "agent_draft", userId: input.userId, now });
    return { ok: true, id };
  });
  if (!outcome.ok) return outcome;

  schedule(outcome.id, options.start !== false);
  const draft = db.select().from(agentDrafts).where(eq(agentDrafts.id, outcome.id)).get();
  return draft ? { ok: true, draft: toView(draft) } : fail(DRAFT_GONE);
}

function schedule(draftId: string, start: boolean): void {
  markScheduled(draftKey(draftId));
  if (start) startRun(draftKey(draftId), () => generate(draftId));
}

/* ─────────────────────────────── Erzeugen ─────────────────────────────── */

/**
 * Erzeugt den Text eines Entwurfs, der `pending` ist, und wartet auf das Ergebnis. Läuft die
 * Erzeugung schon im Hintergrund, wird auf sie gewartet statt ein zweites Mal zu fragen.
 */
export async function runAgentDraft(draftId: string): Promise<Result<{ status: "ready" | "failed" }>> {
  const running = runningWork(draftKey(draftId));
  if (running) await running;
  else await trackRun(draftKey(draftId), () => generate(draftId));

  const draft = db.select({ status: agentDrafts.status }).from(agentDrafts).where(eq(agentDrafts.id, draftId)).get();
  if (!draft) return fail(DRAFT_GONE);
  if (draft.status === "ready" || draft.status === "failed") return { ok: true, status: draft.status };
  return fail("Dieser Entwurf wird nicht mehr erzeugt.");
}

async function generate(draftId: string): Promise<void> {
  const draft = db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId)).get();
  if (!draft || draft.status !== "pending") return;

  const purpose: AiPurpose = `agent:${draft.role}`;
  /** Schreibt den Ausgang nur, wenn der Entwurf inzwischen weder verworfen noch neu angestoßen wurde. */
  const finish = (values: Partial<typeof agentDrafts.$inferInsert>): boolean =>
    db
      .update(agentDrafts)
      .set(values)
      .where(and(eq(agentDrafts.id, draftId), eq(agentDrafts.status, "pending"), eq(agentDrafts.attempts, draft.attempts)))
      .run().changes === 1;

  if (!aiEnabled()) {
    finish({ status: "failed", error: NOT_AVAILABLE });
    return;
  }

  // Der Agent schließt an das Ende des Gesprächs an: Er liest die neuesten Antworten, nicht die erste Seite.
  const thread = getThread(draft.postId, null, { replies: "latest", replyLimit: PROMPT_LIMITS.replies });
  if (!thread) {
    finish({ status: "failed", error: POST_GONE });
    return;
  }

  const essayText =
    thread.post.kind === "essay"
      ? db.select({ text: essays.contentText }).from(essays).where(eq(essays.postId, draft.postId)).get()?.text
      : undefined;
  const prompt = buildAgentPrompt(
    threadToAgentInput(thread, { role: draft.role, attempt: draft.attempts, previousDraft: draft.body, essayText }),
  );

  let usage = { model: "", inputTokens: 0, outputTokens: 0 };
  try {
    const response = await getAiProvider().generate({ purpose, system: prompt.system, user: prompt.user, maxTokens: PROMPT_LIMITS.maxTokens });
    usage = { model: response.model, inputTokens: response.inputTokens, outputTokens: response.outputTokens };
    const tokens = { model: usage.model, inputTokens: draft.inputTokens + usage.inputTokens, outputTokens: draft.outputTokens + usage.outputTokens };

    const checked = checkAgentOutput(draft.role, response.text);
    if (!checked.ok) {
      finish({ status: "failed", error: checked.error, body: "", ...tokens });
      logAiCall({ purpose, ...usage, outcome: "verworfen" });
      return;
    }

    const stored = finish({ status: "ready", body: checked.body, error: "", ...tokens });
    logAiCall({ purpose, ...usage, outcome: stored ? "bereit" : "nicht_mehr_gefragt" });
    if (stored) announceReady(draft.requestedBy, draft.postId);
  } catch (error) {
    const aiError = toAiError(error);
    const message =
      aiError.kind === "refusal"
        ? "Die KI hat zu diesem Gespräch keinen Entwurf geschrieben. Du kannst es mit einer anderen Rolle versuchen."
        : aiError.userMessage;
    finish({ status: "failed", error: message, body: "" });
    logAiCall({ purpose, ...usage, outcome: `fehler:${aiError.kind}` });
  }
}

/** „KI-Beitrag wartet auf deine Freigabe“ – höchstens eine ungelesene Mitteilung je Beitrag. */
function announceReady(userId: string, postId: string): void {
  const unread = db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, "agent_draft"), eq(notifications.postId, postId), isNull(notifications.readAt)))
    .get();
  if (!unread) notify({ userId, type: "agent_draft", postId });
}

/** Ist über den Entwurf entschieden, hat sich die Mitteilung dazu erledigt. */
function settleNotification(userId: string, postId: string): void {
  db.update(notifications)
    .set({ readAt: Date.now() })
    .where(and(eq(notifications.userId, userId), eq(notifications.type, "agent_draft"), eq(notifications.postId, postId), isNull(notifications.readAt)))
    .run();
}

/* ─────────────────────────────── Freigeben, neu erzeugen, verwerfen ─────────────────────────────── */

/**
 * Gibt einen Entwurf frei: Er erscheint als Antwort mit der Kennzeichnung „KI“ und der Rolle;
 * Verfasserin oder Verfasser ist das Mitglied, das freigibt („freigegeben von …“).
 */
export function approveAgentDraft(draftId: string, userId: string): Result<{ postId: string }> {
  const draft = ownDraft(draftId, userId);
  if (!draft) return fail(DRAFT_GONE);
  if (draft.status === "approved") return fail("Diesen Entwurf hast du schon freigegeben.");
  if (draft.status === "pending") return fail("Der Entwurf wird noch geschrieben. Einen Moment noch.");
  if (draft.status !== "ready") return fail("Dieser Entwurf lässt sich nicht freigeben. Erzeuge ihn neu oder verwirf ihn.");

  // Erst beanspruchen, dann veröffentlichen: so kann ein doppelter Klick nicht zweimal veröffentlichen.
  const now = Date.now();
  const claimed = db
    .update(agentDrafts)
    .set({ status: "approved", decidedAt: now })
    .where(and(eq(agentDrafts.id, draftId), eq(agentDrafts.status, "ready")))
    .run().changes;
  if (claimed !== 1) return fail("Diesen Entwurf hast du schon freigegeben.");

  const published = createThinkle({ authorId: userId, kind: "text", body: draft.body, replyToId: draft.postId, agentRole: draft.role });
  if (!published.ok) {
    db.update(agentDrafts).set({ status: "ready", decidedAt: null }).where(eq(agentDrafts.id, draftId)).run();
    return published;
  }

  db.update(agentDrafts).set({ publishedPostId: published.id }).where(eq(agentDrafts.id, draftId)).run();
  settleNotification(userId, draft.postId);
  return { ok: true, postId: published.id };
}

/** Lässt den Entwurf neu schreiben – höchstens `RATE.agentRegenerations`-mal je Entwurf. */
export function regenerateAgentDraft(draftId: string, userId: string, options: { start?: boolean } = {}): Result<{ draft: AgentDraftView }> {
  if (!aiEnabled()) return fail(NOT_AVAILABLE);
  const draft = ownDraft(draftId, userId);
  if (!draft) return fail(DRAFT_GONE);
  if (draft.status === "pending") return fail("Der Entwurf wird gerade geschrieben. Einen Moment noch.");
  if (draft.status !== "ready" && draft.status !== "failed") return fail("Über diesen Entwurf ist schon entschieden.");
  if (draft.attempts >= 1 + RATE.agentRegenerations) {
    return fail(
      draft.status === "ready"
        ? `Ein Entwurf lässt sich höchstens ${RATE.agentRegenerations}-mal neu erzeugen. Gib ihn frei oder verwirf ihn.`
        : `Ein Entwurf lässt sich höchstens ${RATE.agentRegenerations}-mal neu erzeugen. Verwirf ihn; danach kannst du einen neuen anfordern.`,
    );
  }

  // Auch der neue Versuch ist ein Aufruf des Modells und steht im Verbrauchsbuch.
  const changed = db.transaction((tx) => {
    const changes = tx
      .update(agentDrafts)
      .set({ status: "pending", attempts: draft.attempts + 1, error: "" })
      .where(and(eq(agentDrafts.id, draftId), eq(agentDrafts.status, draft.status), eq(agentDrafts.attempts, draft.attempts)))
      .run().changes;
    if (changes === 1) recordAiUsage(tx, { purpose: "agent_regeneration", userId, now: Date.now() });
    return changes;
  });
  if (changed !== 1) return fail("Der Entwurf wird gerade geschrieben. Einen Moment noch.");

  schedule(draftId, options.start !== false);
  return { ok: true, draft: toView({ ...draft, status: "pending", attempts: draft.attempts + 1, error: "" }) };
}

/** Verwirft einen offenen Entwurf. Er wird nie veröffentlicht. */
export function discardAgentDraft(draftId: string, userId: string): Result {
  const draft = ownDraft(draftId, userId);
  if (!draft) return fail(DRAFT_GONE);
  if (draft.status === "approved") return fail("Dieser Entwurf ist schon freigegeben. Den veröffentlichten Beitrag kannst du im Gespräch löschen.");
  if (draft.status === "discarded") return { ok: true };

  db.update(agentDrafts)
    .set({ status: "discarded", body: "", error: "", decidedAt: Date.now() })
    .where(and(eq(agentDrafts.id, draftId), inArray(agentDrafts.status, OPEN_STATUSES)))
    .run();
  settleNotification(userId, draft.postId);
  return { ok: true };
}

/* ─────────────────────────────── Lesen ─────────────────────────────── */

/** Der offene Entwurf (wird geschrieben, wartet auf Freigabe oder ist fehlgeschlagen) dieses Mitglieds zu einem Beitrag. */
export function getOpenAgentDraft(userId: string, postId: string): AgentDraftView | null {
  if (!userId || !postId) return null;
  const draft = db
    .select()
    .from(agentDrafts)
    .where(and(eq(agentDrafts.requestedBy, userId), eq(agentDrafts.postId, postId), inArray(agentDrafts.status, OPEN_STATUSES)))
    .orderBy(desc(agentDrafts.createdAt), desc(agentDrafts.id))
    .get();
  return draft ? toView(settleStale(draft)) : null;
}

export type AgentDraftListItem = AgentDraftView & {
  /** der Beitrag, auf den der Entwurf antwortet; null, wenn er nicht mehr sichtbar ist */
  post: PostView | null;
};

/** Alle offenen Entwürfe eines Mitglieds, neueste zuerst – mit dem Beitrag, zu dem sie gehören. */
export function listAgentDrafts(userId: string, limit = 50): AgentDraftListItem[] {
  if (!userId) return [];
  const drafts = db
    .select()
    .from(agentDrafts)
    .where(and(eq(agentDrafts.requestedBy, userId), inArray(agentDrafts.status, OPEN_STATUSES)))
    .orderBy(desc(agentDrafts.createdAt), desc(agentDrafts.id))
    .limit(limit)
    .all()
    .map(settleStale);
  const posts = new Map(getPostsByIds([...new Set(drafts.map((draft) => draft.postId))], { id: userId, isAdmin: false }).map((post) => [post.id, post]));
  return drafts.map((draft) => ({ ...toView(draft), post: posts.get(draft.postId) ?? null }));
}

/** Der knappe Stand für die Abfrage aus dem Browser, solange ein Entwurf geschrieben wird. */
export function getAgentDraftStatus(draftId: string, userId: string): { status: AgentDraft["status"]; error: string | null } | null {
  const draft = ownDraft(draftId, userId);
  if (!draft) return null;
  const view = toView(draft);
  return { status: view.status, error: view.error };
}
