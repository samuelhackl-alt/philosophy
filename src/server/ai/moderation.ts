import "server-only";

import { and, desc, eq, inArray, isNotNull, isNull, type SQL } from "drizzle-orm";

import { reportReasonLabels } from "@/config/site";
import { db, schema } from "@/db";
import type { ModerationReview } from "@/db/schema";
import { isVetoCategory, NO_VETO_CATEGORY, reviewCategoryLabel, type ReviewCategory } from "@/lib/guidelines";
import { newId } from "@/lib/ids";
import { hidePost, type Result } from "@/server/posts/mutations";
import { getPost, getPostsByIds } from "@/server/posts/queries";
import type { PostView, ViewerRef } from "@/server/posts/types";

import { buildModerationPrompt, checkModerationOutput, MODERATION_JSON_SCHEMA, type ModerationPromptInput, PROMPT_LIMITS } from "./prompt";
import { aiEnabled, getAiProvider, logAiCall } from "./provider";
import { forgetRun, isRunActive, markScheduled, runningWork, startRun, trackRun } from "./runs";
import { toAiError } from "./types";
import { AI_USAGE_WINDOW_MS, countAiUsage, recordAiUsage } from "./usage";

/**
 * KI-Moderation: Die KI prüft einen Beitrag gegen die Richtlinien und gibt eine Empfehlung ab –
 * „Veto“ oder „kein Veto“, mit Kategorie und kurzer Begründung.
 *
 * Die KI blendet nie etwas aus. Erst wenn ein Mensch aus der Moderation ein Veto bestätigt
 * (`decideModerationReview`), wird der Beitrag ausgeblendet; ein abgelehntes Veto ändert nichts.
 * Schlägt die Prüfung fehl oder ist die Antwort des Modells nicht einwandfrei, gibt es keine
 * Empfehlung – also auch kein Veto.
 */

const { moderationReviews, posts, reports, users, essays } = schema;

/** Obergrenze für Prüfungen am Tag – schützt vor Kosten, wenn sehr viel gemeldet wird. */
export const MODERATION_REVIEWS_PER_DAY = 200;

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const NOT_AVAILABLE = "Die KI-Moderation ist auf dieser Plattform gerade nicht eingerichtet.";
const NOT_ALLOWED = "Dafür brauchst du Moderationsrechte.";
const REVIEW_GONE = "Diese Empfehlung gibt es nicht mehr.";
const INTERRUPTED = "Die Prüfung wurde unterbrochen. Du kannst sie erneut anfordern.";
const UNUSABLE = "Die Antwort der KI war nicht eindeutig und wurde verworfen. Es gibt deshalb keine Empfehlung; du kannst die Prüfung erneut anfordern.";

/** Viewer für die Moderation: sieht auch ausgeblendete Beiträge, hat aber keine eigene Resonanz. */
const MODERATION_VIEWER: NonNullable<ViewerRef> = { id: "", isAdmin: true };

const reviewKey = (id: string) => `review:${id}`;

/** Der Hinweis, der an einem Beitrag steht, wenn ein Veto bestätigt wurde. */
export function vetoHideReason(category: string): string {
  const label = reviewCategoryLabel(category);
  return `Ausgeblendet nach KI-Veto, bestätigt von der Moderation${label ? ` – ${label}` : ""}`;
}

/* ─────────────────────────────── Ansicht ─────────────────────────────── */

export type ModerationReviewView = {
  id: string;
  postId: string;
  reportId: string | null;
  trigger: ModerationReview["trigger"];
  /** pending = wird geprüft · ready = Empfehlung liegt vor · failed = keine Empfehlung */
  status: ModerationReview["status"];
  verdict: ModerationReview["verdict"];
  /** Kennung der Regel (siehe `VETO_CATEGORIES`), "keine" ohne Veto, "" solange nichts vorliegt */
  category: ReviewCategory | "";
  /** Bezeichnung der Regel für die Oberfläche, z. B. „Beleidigung und Belästigung“ */
  categoryLabel: string;
  rationale: string;
  /** warum es keine Empfehlung gibt; nur bei `failed` */
  error: string | null;
  model: string;
  decision: ModerationReview["decision"];
  decidedBy: { id: string; username: string; displayName: string } | null;
  decidedAt: number | null;
  createdAt: number;
};

function settleStale(review: ModerationReview): ModerationReview {
  if (review.status !== "pending" || isRunActive(reviewKey(review.id))) return review;
  db.update(moderationReviews)
    .set({ status: "failed", rationale: INTERRUPTED })
    .where(and(eq(moderationReviews.id, review.id), eq(moderationReviews.status, "pending")))
    .run();
  forgetRun(reviewKey(review.id));
  return db.select().from(moderationReviews).where(eq(moderationReviews.id, review.id)).get() ?? review;
}

function toViews(rows: ModerationReview[]): ModerationReviewView[] {
  const deciderIds = [...new Set(rows.flatMap((row) => (row.decidedBy ? [row.decidedBy] : [])))];
  const deciders =
    deciderIds.length > 0
      ? new Map(
          db
            .select({ id: users.id, username: users.username, displayName: users.displayName })
            .from(users)
            .where(inArray(users.id, deciderIds))
            .all()
            .map((row) => [row.id, row]),
        )
      : new Map<string, { id: string; username: string; displayName: string }>();

  return rows.map((row) => {
    const failed = row.status === "failed";
    const category: ReviewCategory | "" = isVetoCategory(row.category) || row.category === NO_VETO_CATEGORY ? row.category : "";
    return {
      id: row.id,
      postId: row.postId,
      reportId: row.reportId,
      trigger: row.trigger,
      status: row.status,
      verdict: row.status === "ready" ? row.verdict : null,
      category: row.status === "ready" ? category : "",
      categoryLabel: row.status === "ready" ? reviewCategoryLabel(row.category) : "",
      rationale: row.status === "ready" ? row.rationale : "",
      error: failed ? row.rationale || INTERRUPTED : null,
      model: row.model,
      decision: row.decision,
      decidedBy: row.decidedBy ? (deciders.get(row.decidedBy) ?? null) : null,
      decidedAt: row.decidedAt,
      createdAt: row.createdAt,
    };
  });
}

/* ─────────────────────────────── Anfordern ─────────────────────────────── */

export type RequestModerationReviewInput = {
  postId: string;
  /** die Meldung, die die Prüfung ausgelöst hat */
  reportId?: string | null;
  /** report = ein Mitglied hat gemeldet · manual = die Moderation hat darum gebeten */
  trigger: ModerationReview["trigger"];
};

/**
 * Legt eine Prüfung an (`pending`) und startet sie im Hintergrund. Gibt es zu dem Beitrag schon
 * eine laufende Prüfung – oder, bei Meldungen, eine Empfehlung, über die noch niemand entschieden
 * hat –, wird diese zurückgegeben (`reused`), statt das Modell noch einmal zu fragen.
 *
 * Wer das aufruft, hat die Berechtigung bereits geprüft: Meldungen kommen von angemeldeten
 * Mitgliedern, `manual` nur aus dem Bereich der Moderation.
 */
export function requestModerationReview(input: RequestModerationReviewInput, options: { start?: boolean } = {}): Result<{ id: string; reused: boolean }> {
  if (!aiEnabled()) return fail(NOT_AVAILABLE);
  if (input.trigger !== "report" && input.trigger !== "manual") return fail("Unbekannter Anlass für die Prüfung.");

  const post = db.select({ status: posts.status }).from(posts).where(eq(posts.id, input.postId)).get();
  if (!post) return fail("Diesen Beitrag gibt es nicht mehr.");
  if (post.status !== "published") return fail("Geprüft werden nur veröffentlichte Beiträge.");

  const now = Date.now();
  const outcome = db.transaction((tx): Result<{ id: string; reused: boolean }> => {
    const earlier = tx
      .select()
      .from(moderationReviews)
      .where(and(eq(moderationReviews.postId, input.postId), isNull(moderationReviews.decision), inArray(moderationReviews.status, ["pending", "ready"])))
      .orderBy(desc(moderationReviews.createdAt), desc(moderationReviews.id))
      .all();
    const reusable = earlier.find((review) =>
      review.status === "pending" ? isRunActive(reviewKey(review.id)) : input.trigger === "report",
    );
    if (reusable) return { ok: true, id: reusable.id, reused: true };

    // Gezählt wird im Verbrauchsbuch: eine Prüfung verschwindet mit ihrem Beitrag, der Aufruf nicht.
    if (countAiUsage("moderation", now - AI_USAGE_WINDOW_MS, { executor: tx }) >= MODERATION_REVIEWS_PER_DAY) {
      return fail("Die KI-Moderation hat heute schon sehr viele Beiträge geprüft. Bitte sieh dir diesen Beitrag selbst an.");
    }

    let reportId: string | null = null;
    if (input.reportId) {
      const report = tx.select({ targetType: reports.targetType, targetId: reports.targetId }).from(reports).where(eq(reports.id, input.reportId)).get();
      if (report?.targetType === "post" && report.targetId === input.postId) reportId = input.reportId;
    }

    const id = newId();
    tx.insert(moderationReviews).values({ id, postId: input.postId, reportId, trigger: input.trigger, status: "pending", createdAt: now }).run();
    // ohne Konto: für diese Grenze zählt nur, dass geprüft wurde – nicht, wer gemeldet hat
    recordAiUsage(tx, { purpose: "moderation", now });
    return { ok: true, id, reused: false };
  });
  if (!outcome.ok || outcome.reused) return outcome;

  markScheduled(reviewKey(outcome.id));
  if (options.start !== false) startRun(reviewKey(outcome.id), () => review(outcome.id));
  return outcome;
}

/* ─────────────────────────────── Prüfen ─────────────────────────────── */

/** Führt eine Prüfung aus, die `pending` ist, und wartet auf das Ergebnis. */
export async function runModerationReview(reviewId: string): Promise<Result<{ status: "ready" | "failed" }>> {
  const running = runningWork(reviewKey(reviewId));
  if (running) await running;
  else await trackRun(reviewKey(reviewId), () => review(reviewId));

  const row = db.select({ status: moderationReviews.status }).from(moderationReviews).where(eq(moderationReviews.id, reviewId)).get();
  if (!row) return fail(REVIEW_GONE);
  if (row.status === "pending") return fail("Diese Prüfung läuft noch.");
  return { ok: true, status: row.status };
}

function loadPromptInput(postId: string, reportId: string | null): ModerationPromptInput | null {
  const post = getPost(postId, MODERATION_VIEWER);
  if (!post || post.status !== "published") return null;

  const essayText =
    post.kind === "essay" ? db.select({ text: essays.contentText }).from(essays).where(eq(essays.postId, postId)).get()?.text : undefined;
  // Nur öffentlich Sichtbares dient als Kontext.
  const parent = post.replyToId ? getPost(post.replyToId, null) : null;

  const openReports = db
    .select({ id: reports.id, reason: reports.reason, details: reports.details })
    .from(reports)
    .where(and(eq(reports.targetType, "post"), eq(reports.targetId, postId), eq(reports.status, "open")))
    .orderBy(desc(reports.createdAt))
    .limit(PROMPT_LIMITS.reports + 1)
    .all();
  // Die auslösende Meldung zuerst.
  openReports.sort((a, b) => Number(b.id === reportId) - Number(a.id === reportId));

  const entry = (view: PostView) => ({
    kind: view.kind,
    body: view.body,
    agentRole: view.agentRole,
    essayTitle: view.essay?.title,
    essaySubtitle: view.essay?.subtitle,
  });
  return {
    target: { ...entry(post), essayText },
    context: parent ? entry(parent) : null,
    reports: openReports.slice(0, PROMPT_LIMITS.reports).map((report) => ({ reasonLabel: reportReasonLabels[report.reason], details: report.details })),
  };
}

async function review(reviewId: string): Promise<void> {
  const row = db.select().from(moderationReviews).where(eq(moderationReviews.id, reviewId)).get();
  if (!row || row.status !== "pending") return;

  const finish = (values: Partial<typeof moderationReviews.$inferInsert>) =>
    db
      .update(moderationReviews)
      .set(values)
      .where(and(eq(moderationReviews.id, reviewId), eq(moderationReviews.status, "pending")))
      .run();

  if (!aiEnabled()) {
    finish({ status: "failed", rationale: NOT_AVAILABLE });
    return;
  }
  const input = loadPromptInput(row.postId, row.reportId);
  if (!input) {
    finish({ status: "failed", rationale: "Der Beitrag ist nicht mehr öffentlich; es gibt nichts mehr zu prüfen." });
    return;
  }

  const prompt = buildModerationPrompt(input);
  let usage = { model: "", inputTokens: 0, outputTokens: 0 };
  try {
    const response = await getAiProvider().generate({
      purpose: "moderation",
      system: prompt.system,
      user: prompt.user,
      maxTokens: PROMPT_LIMITS.maxTokens,
      schema: MODERATION_JSON_SCHEMA,
    });
    usage = { model: response.model, inputTokens: response.inputTokens, outputTokens: response.outputTokens };

    const verdict = checkModerationOutput(response.object);
    if (!verdict) {
      finish({ status: "failed", rationale: UNUSABLE, ...usage });
      logAiCall({ purpose: "moderation", ...usage, outcome: "verworfen" });
      return;
    }
    finish({ status: "ready", verdict: verdict.verdict, category: verdict.category, rationale: verdict.rationale, ...usage });
    logAiCall({ purpose: "moderation", ...usage, outcome: verdict.verdict });
  } catch (error) {
    const aiError = toAiError(error);
    const message =
      aiError.kind === "refusal"
        ? "Die KI hat zu diesem Beitrag keine Empfehlung abgegeben. Bitte sieh ihn dir selbst an."
        : `${aiError.userMessage} Es gibt deshalb keine Empfehlung.`;
    finish({ status: "failed", rationale: message });
    logAiCall({ purpose: "moderation", ...usage, outcome: `fehler:${aiError.kind}` });
  }
}

/* ─────────────────────────────── Entscheiden ─────────────────────────────── */

/**
 * Die Entscheidung eines Menschen über eine Empfehlung. Nur ein bestätigtes Veto blendet den
 * Beitrag aus (mit Mitteilung an die Verfasserin oder den Verfasser) und schließt die offenen
 * Meldungen dazu; alles andere lässt Beitrag und Meldungen, wie sie sind. Die Moderationsrechte werden hier noch einmal in der Datenbank geprüft.
 */
export function decideModerationReview(
  reviewId: string,
  adminId: string,
  decision: "bestaetigt" | "abgelehnt",
): Result<{ hidden: boolean; closedReports: number }> {
  const admin = adminId ? db.select({ role: users.role, status: users.status }).from(users).where(eq(users.id, adminId)).get() : undefined;
  if (admin?.role !== "admin" || admin.status !== "active") return fail(NOT_ALLOWED);
  if (decision !== "bestaetigt" && decision !== "abgelehnt") return fail("Wähle „Bestätigen“ oder „Ablehnen“.");

  const found = db.select().from(moderationReviews).where(eq(moderationReviews.id, reviewId)).get();
  if (!found) return fail(REVIEW_GONE);
  const row = settleStale(found);
  if (row.decision) return fail("Über diese Empfehlung wurde bereits entschieden.");
  if (row.status === "pending") return fail("Die Prüfung läuft noch. Einen Moment noch.");
  if (row.status !== "ready" || !row.verdict) return fail("Zu diesem Beitrag liegt keine Empfehlung vor, über die du entscheiden könntest.");

  // Erst beanspruchen: zwei Menschen aus der Moderation können nicht beide entscheiden.
  const claimed = db
    .update(moderationReviews)
    .set({ decision, decidedBy: adminId, decidedAt: Date.now() })
    .where(and(eq(moderationReviews.id, reviewId), isNull(moderationReviews.decision)))
    .run().changes;
  if (claimed !== 1) return fail("Über diese Empfehlung wurde bereits entschieden.");

  if (row.verdict !== "veto" || decision !== "bestaetigt") return { ok: true, hidden: false, closedReports: 0 };

  const hidden = hidePost(row.postId, vetoHideReason(row.category));
  if (!hidden.ok) {
    db.update(moderationReviews).set({ decision: null, decidedBy: null, decidedAt: null }).where(eq(moderationReviews.id, reviewId)).run();
    return hidden;
  }

  // Mit der Ausblendung sind die offenen Meldungen zu diesem Beitrag erledigt.
  const now = Date.now();
  const closedReports = db
    .update(reports)
    .set({ status: "resolved", resolvedAt: now, resolvedBy: adminId })
    .where(and(eq(reports.targetType, "post"), eq(reports.targetId, row.postId), eq(reports.status, "open")))
    .run().changes;
  return { ok: true, hidden: true, closedReports };
}

/* ─────────────────────────────── Lesen ─────────────────────────────── */

export type ModerationReviewFilter = {
  /**
   * open = wird geprüft oder wartet auf eine Entscheidung (Voreinstellung) · decided = entschieden ·
   * failed = ohne Empfehlung geblieben · all = alles
   */
  status?: "open" | "decided" | "failed" | "all";
  limit?: number;
};

export type ModerationReviewListItem = ModerationReviewView & {
  /** der geprüfte Beitrag, auch wenn er inzwischen ausgeblendet ist */
  post: PostView | null;
};

/**
 * Empfehlungen für die Moderation, neueste zuerst. Enthält auch ausgeblendete Beiträge – nur
 * hinter `requireAdmin` aufrufen.
 */
export function listModerationReviews(filter: ModerationReviewFilter = {}): ModerationReviewListItem[] {
  const status = filter.status ?? "open";
  const conditions: Record<NonNullable<ModerationReviewFilter["status"]>, SQL | undefined> = {
    open: and(isNull(moderationReviews.decision), inArray(moderationReviews.status, ["pending", "ready"])),
    decided: isNotNull(moderationReviews.decision),
    failed: eq(moderationReviews.status, "failed"),
    all: undefined,
  };
  const rows = db
    .select()
    .from(moderationReviews)
    .where(conditions[status])
    .orderBy(desc(moderationReviews.createdAt), desc(moderationReviews.id))
    .limit(Math.min(Math.max(filter.limit ?? 50, 1), 200))
    .all()
    .map(settleStale)
    // Was beim Lesen als abgebrochen erkannt wurde, gehört nicht mehr zu den offenen.
    .filter((row) => status !== "open" || row.status !== "failed");

  const postViews = new Map(getPostsByIds([...new Set(rows.map((row) => row.postId))], MODERATION_VIEWER).map((post) => [post.id, post]));
  return toViews(rows).map((view) => ({ ...view, post: postViews.get(view.postId) ?? null }));
}

/** Die neueste Empfehlung zu einem Beitrag (auch eine laufende oder fehlgeschlagene Prüfung). */
export function latestReviewFor(postId: string): ModerationReviewView | null {
  if (!postId) return null;
  const row = db
    .select()
    .from(moderationReviews)
    .where(eq(moderationReviews.postId, postId))
    .orderBy(desc(moderationReviews.createdAt), desc(moderationReviews.id))
    .get();
  return row ? (toViews([settleStale(row)])[0] ?? null) : null;
}
