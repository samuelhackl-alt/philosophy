import "server-only";

import { and, asc, count, desc, eq, gt, inArray, lt, ne, or, type SQL } from "drizzle-orm";
import { z } from "zod";

import { limits, REPORT_REASONS, type ReportReason, reportReasonLabels } from "@/config/site";
import { db, schema } from "@/db";
import type { ModerationReview } from "@/db/schema";
import { newId } from "@/lib/ids";
import { cleanLine, cleanText, countChars } from "@/lib/text";
import { hydratePosts, selectPosts } from "@/server/posts/hydrate";
import { hidePost, type Result, unhidePost } from "@/server/posts/mutations";
import type { PostView } from "@/server/posts/types";
import { RATE, rateLimit, retryText } from "@/server/rate-limit";

import { type AccountView, loadAccounts } from "./accounts";
import { fail, isActiveAdmin, NOT_ALLOWED, type PersonRef } from "./guard";

const { reports, posts, users, userAvatars, moderationReviews } = schema;

/* ─────────────────────────────── Melden ─────────────────────────────── */

/** Mehr wird von einer Erläuterung nicht angesehen: die Grenze gilt VOR dem Reinigen und Zählen. */
export const REPORT_DETAILS_RAW_MAX = limits.reportDetailsChars * 4;

const reportSchema = z.object({
  reporterId: z.string().min(1),
  targetType: z.enum(["post", "user"], { error: "Gemeldet werden können Beiträge und Konten." }),
  targetId: z.string().regex(/^[a-z0-9]{6,40}$/, "Das Ziel der Meldung ist ungültig."),
  reason: z.enum(REPORT_REASONS, { error: "Wähle einen Grund für die Meldung." }),
  details: z
    .string()
    .max(REPORT_DETAILS_RAW_MAX, `Die Erläuterung hat höchstens ${limits.reportDetailsChars} Zeichen.`)
    .default("")
    .transform(cleanText)
    .refine((value) => countChars(value) <= limits.reportDetailsChars, `Die Erläuterung hat höchstens ${limits.reportDetailsChars} Zeichen.`),
});

export type CreateReportInput = {
  reporterId: string;
  targetType: "post" | "user";
  targetId: string;
  reason: ReportReason;
  details?: string;
};

/**
 * Nimmt eine Meldung entgegen. Regeln: nur aktive Mitglieder, nichts Eigenes, nur öffentlich
 * Sichtbares, je Mitglied und Ziel höchstens eine offene Meldung, begrenzte Zahl von Versuchen
 * pro Stunde. Eine Meldung blendet nichts aus – darüber entscheidet die Moderation.
 */
export function createReport(input: CreateReportInput): Result<{ id: string }> {
  const sender = typeof input?.reporterId === "string" ? input.reporterId.slice(0, 64) : "";
  const reporter = sender ? db.select({ status: users.status }).from(users).where(eq(users.id, sender)).get() : undefined;
  if (!reporter || reporter.status !== "active") return fail("Melde dich an, um etwas zu melden.");

  // Gezählt wird jeder Versuch, noch vor aller Arbeit: auch einer, der danach abgelehnt wird.
  // Sonst ließe sich die Prüfung beliebig oft anstoßen, ohne dass die Grenze je greift.
  const limited = rateLimit(`report:${sender}`, RATE.reportPerUser.limit, RATE.reportPerUser.windowMs);
  if (!limited.ok) return fail(`Du hast in kurzer Zeit viel gemeldet. Versuch es ${retryText(limited.retryAfterSeconds)} noch einmal.`);

  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Die Meldung ist unvollständig.");
  const { reporterId, targetType, targetId, reason, details } = parsed.data;
  if (reason === "sonstiges" && details === "") return fail("Beschreib bitte kurz, worum es geht.");

  if (targetType === "post") {
    const post = db
      .select({ authorId: posts.authorId, status: posts.status, authorStatus: users.status })
      .from(posts)
      .innerJoin(users, eq(users.id, posts.authorId))
      .where(eq(posts.id, targetId))
      .get();
    if (!post || post.status !== "published" || post.authorStatus !== "active") return fail("Diesen Beitrag gibt es nicht mehr.");
    if (post.authorId === reporterId) return fail("Eigene Beiträge kannst du nicht melden. Du kannst sie löschen.");
  } else {
    if (targetId === reporterId) return fail("Dein eigenes Konto kannst du nicht melden.");
    const target = db.select({ status: users.status }).from(users).where(eq(users.id, targetId)).get();
    if (!target || target.status !== "active") return fail("Dieses Konto gibt es nicht mehr.");
  }

  const sameOpen = and(eq(reports.reporterId, reporterId), eq(reports.targetType, targetType), eq(reports.targetId, targetId), eq(reports.status, "open"));
  if (db.select({ id: reports.id }).from(reports).where(sameOpen).get()) {
    return fail("Das hast du bereits gemeldet. Die Moderation sieht es sich an.");
  }

  const id = newId();
  db.insert(reports).values({ id, reporterId, targetType, targetId, reason, details, status: "open", createdAt: Date.now() }).run();
  return { ok: true, id };
}

/* ─────────────────────────────── Warteschlange ─────────────────────────────── */

/** Empfehlung der KI-Moderation zu einem Beitrag, soweit die Warteschlange sie zeigt. */
export type ReviewView = Pick<
  ModerationReview,
  "id" | "trigger" | "status" | "verdict" | "category" | "rationale" | "model" | "decision" | "decidedAt" | "createdAt"
>;

export type ReportTarget =
  /** `post` ist null, wenn der Beitrag inzwischen gelöscht wurde */
  | { type: "post"; id: string; post: PostView | null; review: ReviewView | null }
  /** `account` ist null, wenn das Konto inzwischen gelöscht wurde */
  | { type: "user"; id: string; account: AccountView | null };

export type ReportView = {
  id: string;
  reason: ReportReason;
  reasonLabel: string;
  details: string;
  status: "open" | "resolved" | "dismissed";
  createdAt: number;
  resolvedAt: number | null;
  /** null, wenn das meldende Konto gelöscht wurde */
  reporter: PersonRef | null;
  resolvedBy: PersonRef | null;
  target: ReportTarget;
  /** offene Meldungen zu demselben Ziel (diese eingeschlossen, falls sie offen ist) */
  openCount: number;
};

export type ReportStatusFilter = "open" | "resolved" | "dismissed" | "closed";

function loadPeople(ids: Array<string | null>): Map<string, PersonRef> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const rows = db
    .select({ id: users.id, username: users.username, displayName: users.displayName, avatarVersion: userAvatars.updatedAt })
    .from(users)
    .leftJoin(userAvatars, eq(userAvatars.userId, users.id))
    .where(inArray(users.id, unique))
    .all();
  return new Map(rows.map((row) => [row.id, { ...row, avatarVersion: row.avatarVersion ?? null }]));
}

/** Die jeweils neueste Empfehlung der KI-Moderation je Beitrag. */
function latestReviews(postIds: string[]): Map<string, ReviewView> {
  const result = new Map<string, ReviewView>();
  if (postIds.length === 0) return result;
  const rows = db
    .select({
      id: moderationReviews.id,
      postId: moderationReviews.postId,
      trigger: moderationReviews.trigger,
      status: moderationReviews.status,
      verdict: moderationReviews.verdict,
      category: moderationReviews.category,
      rationale: moderationReviews.rationale,
      model: moderationReviews.model,
      decision: moderationReviews.decision,
      decidedAt: moderationReviews.decidedAt,
      createdAt: moderationReviews.createdAt,
    })
    .from(moderationReviews)
    .where(inArray(moderationReviews.postId, postIds))
    .orderBy(desc(moderationReviews.createdAt), desc(moderationReviews.id))
    .all();
  for (const { postId, ...review } of rows) if (!result.has(postId)) result.set(postId, review);
  return result;
}

/**
 * Die Meldungen für die Moderation. Offene: die ältesten zuerst (wer zuerst gemeldet hat, wird
 * zuerst bearbeitet). Erledigte: die zuletzt bearbeiteten zuerst. Jeder Eintrag trägt alles, was
 * die Warteschlange zeigt – das Ziel, wer gemeldet hat, wie viele offene Meldungen es zu
 * demselben Ziel gibt und die neueste Empfehlung der KI-Moderation.
 */
export function listReports(
  adminId: string,
  options: { status?: ReportStatusFilter; limit?: number; cursor?: string | null } = {},
): Result<{ reports: ReportView[]; nextCursor: string | null }> {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  const status = options.status ?? "open";
  const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 20)), 50);
  const open = status === "open";
  const timeColumn = open ? reports.createdAt : reports.resolvedAt;

  let after: SQL | undefined;
  const match = options.cursor?.match(/^(\d{1,16})_([a-z0-9]{6,40})$/);
  if (match) {
    const time = Number(match[1]);
    const id = match[2]!;
    after = open
      ? or(gt(timeColumn, time), and(eq(timeColumn, time), gt(reports.id, id)))
      : or(lt(timeColumn, time), and(eq(timeColumn, time), lt(reports.id, id)));
  }
  const statusFilter = status === "closed" ? ne(reports.status, "open") : eq(reports.status, status);

  const rows = db
    .select()
    .from(reports)
    .where(and(statusFilter, after))
    .orderBy(...(open ? [asc(timeColumn), asc(reports.id)] : [desc(timeColumn), desc(reports.id)]))
    .limit(limit + 1)
    .all();
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];

  const postIds = [...new Set(page.filter((row) => row.targetType === "post").map((row) => row.targetId))];
  const userIds = page.filter((row) => row.targetType === "user").map((row) => row.targetId);
  const targetIds = [...new Set(page.map((row) => row.targetId))];

  const postViews = new Map(
    (postIds.length > 0 ? hydratePosts(selectPosts().where(inArray(posts.id, postIds)).all(), { id: adminId, isAdmin: true }) : []).map((post) => [post.id, post]),
  );
  const accounts = loadAccounts(userIds);
  const reviews = latestReviews(postIds);
  const people = loadPeople(page.flatMap((row) => [row.reporterId, row.resolvedBy]));
  const openCounts = new Map(
    (targetIds.length > 0
      ? db
          .select({ targetType: reports.targetType, targetId: reports.targetId, total: count() })
          .from(reports)
          .where(and(eq(reports.status, "open"), inArray(reports.targetId, targetIds)))
          .groupBy(reports.targetType, reports.targetId)
          .all()
      : []
    ).map((row) => [`${row.targetType}:${row.targetId}`, row.total]),
  );

  const views = page.map((row): ReportView => ({
    id: row.id,
    reason: row.reason,
    reasonLabel: reportReasonLabels[row.reason],
    details: row.details,
    status: row.status,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
    reporter: row.reporterId ? (people.get(row.reporterId) ?? null) : null,
    resolvedBy: row.resolvedBy ? (people.get(row.resolvedBy) ?? null) : null,
    target:
      row.targetType === "post"
        ? { type: "post", id: row.targetId, post: postViews.get(row.targetId) ?? null, review: reviews.get(row.targetId) ?? null }
        : { type: "user", id: row.targetId, account: accounts.get(row.targetId) ?? null },
    openCount: openCounts.get(`${row.targetType}:${row.targetId}`) ?? 0,
  }));

  const lastTime = last ? (open ? last.createdAt : (last.resolvedAt ?? last.createdAt)) : 0;
  return { ok: true, reports: views, nextCursor: rows.length > limit && last ? `${lastTime}_${last.id}` : null };
}

/** Zahl der offenen Meldungen – für die Anzeige in der Navigation der Moderation. Ohne Rechte: 0. */
export function countOpenReports(adminId: string): number {
  if (!isActiveAdmin(adminId)) return 0;
  return db.select({ total: count() }).from(reports).where(eq(reports.status, "open")).get()?.total ?? 0;
}

/* ─────────────────────────────── Entscheiden ─────────────────────────────── */

function closeOpenReports(targetType: "post" | "user", targetId: string, adminId: string, status: "resolved" | "dismissed", now: number): number {
  return db
    .update(reports)
    .set({ status, resolvedAt: now, resolvedBy: adminId })
    .where(and(eq(reports.targetType, targetType), eq(reports.targetId, targetId), eq(reports.status, "open")))
    .run().changes;
}

/**
 * Entscheidet eine Meldung als berechtigt. Mit `hide` wird der gemeldete Beitrag ausgeblendet;
 * die Verfasserin oder der Verfasser bekommt dazu eine Mitteilung (das erledigt `hidePost`) und
 * sieht den Grund. Ohne eigene Begründung steht dort der Grund der Meldung. Alle offenen
 * Meldungen zu demselben Ziel sind damit erledigt.
 */
export function resolveReport(reportId: string, adminId: string, decision: { hide: boolean; reason?: string }): Result<{ closed: number; hidden: boolean }> {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  const report = db.select().from(reports).where(eq(reports.id, reportId)).get();
  if (!report) return fail("Diese Meldung gibt es nicht mehr.");
  if (report.status !== "open") return fail("Diese Meldung wurde bereits bearbeitet.");

  if (decision.hide) {
    if (report.targetType !== "post") return fail("Konten werden nicht ausgeblendet. Du kannst das Konto sperren.");
    const reason = cleanLine(decision.reason ?? "") || reportReasonLabels[report.reason];
    const hidden = hidePost(report.targetId, reason);
    if (!hidden.ok) return hidden;
  }
  const closed = closeOpenReports(report.targetType, report.targetId, adminId, "resolved", Date.now());
  return { ok: true, closed, hidden: decision.hide };
}

/**
 * Weist eine Meldung als unbegründet zurück; am gemeldeten Ziel ändert sich nichts. Mit `all`
 * gilt das für alle offenen Meldungen zu demselben Ziel.
 */
export function dismissReport(reportId: string, adminId: string, options: { all?: boolean } = {}): Result<{ closed: number }> {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  const report = db.select().from(reports).where(eq(reports.id, reportId)).get();
  if (!report) return fail("Diese Meldung gibt es nicht mehr.");
  if (report.status !== "open") return fail("Diese Meldung wurde bereits bearbeitet.");
  const now = Date.now();
  if (options.all) return { ok: true, closed: closeOpenReports(report.targetType, report.targetId, adminId, "dismissed", now) };
  db.update(reports).set({ status: "dismissed", resolvedAt: now, resolvedBy: adminId }).where(eq(reports.id, reportId)).run();
  return { ok: true, closed: 1 };
}

/* ─────────────────────────────── Ausblenden ohne Meldung ─────────────────────────────── */

/**
 * Blendet einen Beitrag aus, auch ohne dass er gemeldet wurde. Der Grund ist Pflicht: die
 * Verfasserin oder der Verfasser liest ihn. Offene Meldungen zum Beitrag sind damit erledigt.
 * Gab es keine, hält ein erledigter Eintrag fest, wer wann ausgeblendet hat.
 */
export function hidePostAsAdmin(postId: string, adminId: string, reason: string): Result {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  const text = cleanLine(reason);
  if (countChars(text) < 3) return fail("Gib einen Grund an. Die Verfasserin oder der Verfasser bekommt ihn zu lesen.");
  if (countChars(text) > 300) return fail("Der Grund hat höchstens 300 Zeichen.");
  const current = db.select({ status: posts.status }).from(posts).where(eq(posts.id, postId)).get();
  const hidden = hidePost(postId, text);
  if (!hidden.ok) return hidden;

  const now = Date.now();
  const closed = closeOpenReports("post", postId, adminId, "resolved", now);
  if (closed === 0 && current?.status !== "hidden") {
    db.insert(reports)
      .values({ id: newId(), reporterId: adminId, targetType: "post", targetId: postId, reason: "sonstiges", details: text, status: "resolved", createdAt: now, resolvedAt: now, resolvedBy: adminId })
      .run();
  }
  return { ok: true };
}

/** Macht eine Ausblendung rückgängig; der Beitrag ist wieder öffentlich und in der Suche. */
export function unhidePostAsAdmin(postId: string, adminId: string): Result {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  return unhidePost(postId);
}

export type HiddenPostView = {
  post: PostView;
  /** wer ausgeblendet hat und wann – aus der zuletzt erledigten Meldung zum Beitrag; null, wenn nicht festgehalten */
  hiddenBy: PersonRef | null;
  hiddenAt: number | null;
};

/** Die ausgeblendeten Beiträge, die zuletzt veröffentlichten zuerst. Cursor wie in den Strömen. */
export function listHiddenPosts(
  adminId: string,
  options: { limit?: number; cursor?: string | null } = {},
): Result<{ posts: HiddenPostView[]; nextCursor: string | null }> {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 20)), 50);
  let after: SQL | undefined;
  const match = options.cursor?.match(/^(\d{1,16})_([a-z0-9]{6,40})$/);
  if (match) {
    const time = Number(match[1]);
    after = or(lt(posts.publishedAt, time), and(eq(posts.publishedAt, time), lt(posts.id, match[2]!)));
  }
  const rows = selectPosts()
    .where(and(eq(posts.status, "hidden"), after))
    .orderBy(desc(posts.publishedAt), desc(posts.id))
    .limit(limit + 1)
    .all();
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const ids = page.map((row) => row.id);

  const decisions = new Map<string, { resolvedBy: string | null; resolvedAt: number | null }>();
  if (ids.length > 0) {
    const closed = db
      .select({ targetId: reports.targetId, resolvedBy: reports.resolvedBy, resolvedAt: reports.resolvedAt })
      .from(reports)
      .where(and(eq(reports.targetType, "post"), eq(reports.status, "resolved"), inArray(reports.targetId, ids)))
      .orderBy(desc(reports.resolvedAt))
      .all();
    for (const row of closed) if (!decisions.has(row.targetId)) decisions.set(row.targetId, row);
  }
  const people = loadPeople([...decisions.values()].map((row) => row.resolvedBy));

  return {
    ok: true,
    posts: hydratePosts(page, { id: adminId, isAdmin: true }).map((post) => {
      const decision = decisions.get(post.id);
      return { post, hiddenBy: decision?.resolvedBy ? (people.get(decision.resolvedBy) ?? null) : null, hiddenAt: decision?.resolvedAt ?? null };
    }),
    nextCursor: rows.length > limit && last ? `${last.publishedAt ?? last.createdAt}_${last.id}` : null,
  };
}
