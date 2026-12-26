/**
 * Datenmodell der Plattform (SQLite über Drizzle).
 *
 * Regeln:
 * - Kennungen sind zufällige Texte (src/lib/ids.ts).
 * - Zeitpunkte sind ganze Zahlen: Millisekunden seit 1970 (Date.now()).
 * - Es gibt keine mitgeführten Zähler; Zahlen (Resonanz, Antworten, Folgende) werden gezählt.
 * - Jede Spalte mit `references(…)` steht vorn in einem Index: sonst durchsucht SQLite beim Löschen
 *   des Ziels die ganze Tabelle (tests/unit/plaene.test.ts prüft das).
 * - Nach einer Änderung hier: `npm run db:generate` erzeugt die Migration in /drizzle.
 * - Die Volltextsuche (posts_fts) ist eine virtuelle Tabelle und wird in src/db/client.ts angelegt.
 */
import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  blob,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

import { AGENT_ROLES, REPORT_REASONS } from "../config/site";

/* ─────────────────────────────── Konten ─────────────────────────────── */

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  /** immer klein geschrieben */
  email: text("email").notNull().unique(),
  emailVerifiedAt: integer("email_verified_at"),
  /** 3–24 Zeichen aus a–z, 0–9 und _ */
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  /** scrypt, Parameter stehen im Text; "!" = Anmeldung nicht möglich (Beispielprofile) */
  passwordHash: text("password_hash").notNull(),
  tagline: text("tagline").notNull().default(""),
  bio: text("bio").notNull().default(""),
  website: text("website").notNull().default(""),
  role: text("role", { enum: ["member", "admin"] }).notNull().default("member"),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const userAvatars = sqliteTable("user_avatars", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  mime: text("mime").notNull(),
  bytes: blob("bytes", { mode: "buffer" }).notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    /** SHA-256 des geheimen Werts im Cookie; der Wert selbst wird nie gespeichert */
    tokenHash: text("token_hash").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userAgent: text("user_agent").notNull().default(""),
    createdAt: integer("created_at").notNull(),
    lastUsedAt: integer("last_used_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [index("sessions_user_idx").on(table.userId), index("sessions_expires_idx").on(table.expiresAt)],
);

export const authTokens = sqliteTable(
  "auth_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /**
     * "verify_email" und "reset_password": einmal gültige Links aus E-Mails (src/server/auth/tokens.ts).
     * "suspended_session": Vermerk, dass eine Sperre diese Sitzung beendet hat – `tokenHash` ist dann
     * der Hash des Sitzungs-Cookies (src/server/auth/session.ts). Er gewährt nichts.
     */
    type: text("type", { enum: ["verify_email", "reset_password", "suspended_session"] }).notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    usedAt: integer("used_at"),
  },
  (table) => [index("auth_tokens_user_idx").on(table.userId, table.type)],
);

/* ─────────────────────────────── Themen ─────────────────────────────── */

export const topics = sqliteTable("topics", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  /** Farbton 0–359; daraus leitet das Design die Farbe der Blase ab */
  hue: integer("hue").notNull().default(220),
  position: integer("position").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

/* ─────────────────────────────── Aufnahmen ─────────────────────────────── */

export const media = sqliteTable(
  "media",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["audio", "video"] }).notNull(),
    mime: text("mime").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    durationMs: integer("duration_ms").notNull().default(0),
    width: integer("width"),
    height: integer("height"),
    /** Dateiname unter DATA_DIR/media – immer selbst erzeugt, nie vom Nutzer */
    storageKey: text("storage_key").notNull(),
    posterKey: text("poster_key"),
    /** Lautstärkeverlauf für die Wellenform: Werte 0–1 */
    peaks: text("peaks", { mode: "json" }).$type<number[]>(),
    status: text("status", { enum: ["uploaded", "processing", "ready", "failed"] })
      .notNull()
      .default("uploaded"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("media_owner_idx").on(table.ownerId)],
);

/* ─────────────────────────────── Beiträge ─────────────────────────────── */

/**
 * Ein Beitrag ist eine Thinkle (text, audio, video) oder ein Essay. Antworten sind selbst
 * Beiträge: `replyToId` zeigt auf den beantworteten Beitrag, `rootId` auf den Anfang des Gesprächs.
 * `isReply` bleibt gesetzt, auch wenn der beantwortete Beitrag später gelöscht wird.
 */
export const posts = sqliteTable(
  "posts",
  {
    id: text("id").primaryKey(),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["text", "audio", "video", "essay"] }).notNull(),
    status: text("status", { enum: ["draft", "published", "hidden"] })
      .notNull()
      .default("published"),
    /** Text der Thinkle, Beschreibung der Aufnahme oder Auszug des Essays */
    body: text("body").notNull().default(""),
    mediaId: text("media_id").references(() => media.id, { onDelete: "set null" }),
    isReply: integer("is_reply", { mode: "boolean" }).notNull().default(false),
    replyToId: text("reply_to_id").references((): AnySQLiteColumn => posts.id, { onDelete: "set null" }),
    rootId: text("root_id").references((): AnySQLiteColumn => posts.id, { onDelete: "set null" }),
    /** Essay, der aus dieser Thinkle ausgebaut wurde */
    originId: text("origin_id").references((): AnySQLiteColumn => posts.id, { onDelete: "set null" }),
    /** gesetzt bei KI-Beiträgen; `authorId` ist dann das Mitglied, das freigegeben hat */
    agentRole: text("agent_role", { enum: AGENT_ROLES }),
    hiddenReason: text("hidden_reason"),
    createdAt: integer("created_at").notNull(),
    publishedAt: integer("published_at"),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    index("posts_stream_idx").on(table.status, table.isReply, table.publishedAt),
    index("posts_author_idx").on(table.authorId, table.status, table.publishedAt),
    // „Beiträge eines Kopfes, die ein Gespräch eröffnen“ steht in jeder Zeile einer Personenliste:
    // mit `isReply` im Index zählt SQLite das, ohne die Beiträge selbst zu lesen.
    index("posts_author_top_idx").on(table.authorId, table.status, table.isReply, table.publishedAt),
    index("posts_reply_to_idx").on(table.replyToId),
    // Antworten zählen und lesen: mit `status`, damit die Abfrage bei den Antworten bleibt und nie
    // über alle veröffentlichten Beiträge geht (ohne Statistik wählte SQLite sonst `posts_stream_idx`).
    index("posts_reply_status_idx").on(table.replyToId, table.status),
    index("posts_root_idx").on(table.rootId),
    index("posts_origin_idx").on(table.originId),
    // Jede Anfrage nach einer Aufnahme fragt, zu welchem Beitrag sie gehört.
    index("posts_media_idx").on(table.mediaId),
  ],
);

/**
 * Zusatzdaten eines Essays. Die Spalten ohne `draft` sind der veröffentlichte Stand; die
 * `draft*`-Spalten sind die Arbeitsfassung. Bearbeiten ändert den öffentlichen Text erst mit
 * „Änderungen veröffentlichen“.
 */
export const essays = sqliteTable(
  "essays",
  {
    postId: text("post_id")
      .primaryKey()
      .references(() => posts.id, { onDelete: "cascade" }),
    /** entsteht bei der ersten Veröffentlichung aus dem Titel und bleibt dann stabil */
    slug: text("slug").unique(),
    title: text("title").notNull().default(""),
    subtitle: text("subtitle").notNull().default(""),
    contentJson: text("content_json").notNull().default(""),
    contentHtml: text("content_html").notNull().default(""),
    contentText: text("content_text").notNull().default(""),
    wordCount: integer("word_count").notNull().default(0),
    readingMinutes: integer("reading_minutes").notNull().default(1),
    draftTitle: text("draft_title").notNull().default(""),
    draftSubtitle: text("draft_subtitle").notNull().default(""),
    draftJson: text("draft_json").notNull().default(""),
    draftTopicIds: text("draft_topic_ids", { mode: "json" }).$type<string[]>().notNull().default([]),
    draftUpdatedAt: integer("draft_updated_at").notNull(),
    /** zählt bei jedem Speichern hoch; schützt vor dem Überschreiben aus einem zweiten Fenster */
    revision: integer("revision").notNull().default(0),
    hasUnpublishedChanges: integer("has_unpublished_changes", { mode: "boolean" }).notNull().default(true),
    updatedAt: integer("updated_at").notNull(),
    /** „Essay der Woche“, von der Moderation gesetzt */
    featuredAt: integer("featured_at"),
  },
  // „Essay der Woche“: der zuletzt ausgewählte steht am Ende dieses Index.
  (table) => [index("essays_featured_idx").on(table.featuredAt)],
);

export const postTopics = sqliteTable(
  "post_topics",
  {
    postId: text("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    topicId: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    /** Reihenfolge innerhalb des Beitrags; das erste Thema färbt die Blase */
    position: integer("position").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.postId, table.topicId] }), index("post_topics_topic_idx").on(table.topicId)],
);

/* ─────────────────────────────── Beziehungen ─────────────────────────────── */

export const resonances = sqliteTable(
  "resonances",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    postId: text("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.postId] }), index("resonances_post_idx").on(table.postId)],
);

export const bookmarks = sqliteTable(
  "bookmarks",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    postId: text("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.postId] }), index("bookmarks_post_idx").on(table.postId)],
);

export const follows = sqliteTable(
  "follows",
  {
    followerId: text("follower_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    followeeId: text("followee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.followerId, table.followeeId] }),
    index("follows_followee_idx").on(table.followeeId),
    check("follows_not_self", sql`${table.followerId} <> ${table.followeeId}`),
  ],
);

export const topicFollows = sqliteTable(
  "topic_follows",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topicId: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.topicId] }), index("topic_follows_topic_idx").on(table.topicId)],
);

/* ─────────────────────────────── KI-Agenten und Moderation ─────────────────────────────── */

/**
 * Entwurf eines KI-Agenten. Nur das Mitglied, das ihn angefordert hat, sieht ihn. Erst mit
 * „Freigeben“ entsteht daraus ein Beitrag (`publishedPostId`).
 */
export const agentDrafts = sqliteTable(
  "agent_drafts",
  {
    id: text("id").primaryKey(),
    /** der Beitrag, auf den der Agent antwortet */
    postId: text("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    requestedBy: text("requested_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: AGENT_ROLES }).notNull(),
    status: text("status", { enum: ["pending", "ready", "approved", "discarded", "failed"] })
      .notNull()
      .default("pending"),
    body: text("body").notNull().default(""),
    model: text("model").notNull().default(""),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    error: text("error").notNull().default(""),
    attempts: integer("attempts").notNull().default(1),
    publishedPostId: text("published_post_id").references(() => posts.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
    decidedAt: integer("decided_at"),
  },
  (table) => [
    index("agent_drafts_requester_idx").on(table.requestedBy, table.status),
    index("agent_drafts_post_idx").on(table.postId),
    index("agent_drafts_created_idx").on(table.createdAt),
    index("agent_drafts_published_post_idx").on(table.publishedPostId),
  ],
);

/** Wofür ein KI-Aufruf gezählt wird: neuer Entwurf, „Neu erzeugen“ oder Prüfung der KI-Moderation. */
export const AI_USAGE_PURPOSES = ["agent_draft", "agent_regeneration", "moderation"] as const;
export type AiUsagePurpose = (typeof AI_USAGE_PURPOSES)[number];

/**
 * Verbrauchsbuch der KI: eine Zeile je Aufruf eines Modells – nur Zweck, Zeitpunkt und (bei
 * KI-Agenten) das Konto. Die Grenzen pro Tag werden hier gezählt und nicht an Entwürfen oder
 * Prüfungen, denn die verschwinden mit ihrem Beitrag. Diese Zeilen hängen an keinem Beitrag; wird
 * das Konto gelöscht, bleibt die Zeile ohne Konto stehen. Nach 24 Stunden wird sie entfernt.
 */
export const aiUsage = sqliteTable(
  "ai_usage",
  {
    id: text("id").primaryKey(),
    /** wer den Aufruf ausgelöst hat; leer bei der KI-Moderation und nach dem Löschen des Kontos */
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    purpose: text("purpose", { enum: AI_USAGE_PURPOSES }).notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("ai_usage_created_idx").on(table.createdAt), index("ai_usage_user_idx").on(table.userId, table.createdAt)],
);

export const reports = sqliteTable(
  "reports",
  {
    id: text("id").primaryKey(),
    reporterId: text("reporter_id").references(() => users.id, { onDelete: "set null" }),
    targetType: text("target_type", { enum: ["post", "user"] }).notNull(),
    targetId: text("target_id").notNull(),
    reason: text("reason", { enum: REPORT_REASONS }).notNull(),
    details: text("details").notNull().default(""),
    status: text("status", { enum: ["open", "resolved", "dismissed"] })
      .notNull()
      .default("open"),
    createdAt: integer("created_at").notNull(),
    resolvedAt: integer("resolved_at"),
    resolvedBy: text("resolved_by").references(() => users.id, { onDelete: "set null" }),
  },
  (table) => [
    index("reports_status_idx").on(table.status, table.createdAt),
    index("reports_target_idx").on(table.targetType, table.targetId),
    index("reports_reporter_idx").on(table.reporterId),
    index("reports_resolved_by_idx").on(table.resolvedBy),
  ],
);

/**
 * Empfehlung der KI-Moderation zu einem Beitrag. Sie blendet nichts aus: erst die Entscheidung
 * eines Menschen (`decision`) wirkt.
 */
export const moderationReviews = sqliteTable(
  "moderation_reviews",
  {
    id: text("id").primaryKey(),
    postId: text("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    reportId: text("report_id").references(() => reports.id, { onDelete: "set null" }),
    trigger: text("trigger", { enum: ["report", "manual"] }).notNull(),
    status: text("status", { enum: ["pending", "ready", "failed"] })
      .notNull()
      .default("pending"),
    verdict: text("verdict", { enum: ["veto", "kein_veto"] }),
    category: text("category").notNull().default(""),
    rationale: text("rationale").notNull().default(""),
    model: text("model").notNull().default(""),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    decision: text("decision", { enum: ["bestaetigt", "abgelehnt"] }),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: integer("decided_at"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("moderation_reviews_post_idx").on(table.postId),
    index("moderation_reviews_status_idx").on(table.status),
    index("moderation_reviews_report_idx").on(table.reportId),
    index("moderation_reviews_decided_by_idx").on(table.decidedBy),
  ],
);

/* ─────────────────────────────── Mitteilungen und Anwesenheit ─────────────────────────────── */

export const NOTIFICATION_TYPES = ["follow", "resonance", "reply", "replik", "agent_draft", "hidden"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type", { enum: NOTIFICATION_TYPES }).notNull(),
    actorId: text("actor_id").references(() => users.id, { onDelete: "cascade" }),
    postId: text("post_id").references(() => posts.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
    readAt: integer("read_at"),
  },
  (table) => [
    index("notifications_user_idx").on(table.userId, table.readAt, table.createdAt),
    // Wird ein Beitrag oder ein Konto gelöscht, gehen die Mitteilungen dazu mit – über diese beiden.
    index("notifications_post_idx").on(table.postId),
    index("notifications_actor_idx").on(table.actorId),
  ],
);

/**
 * Wer gerade da ist. `key` ist "u:<Konto>" oder "g:<Zufallswert>" für Gäste; es wird weder eine
 * IP-Adresse noch ein Gerät gespeichert. Alte Zeilen werden laufend entfernt.
 */
export const presence = sqliteTable(
  "presence",
  {
    key: text("key").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    postId: text("post_id"),
    lastSeen: integer("last_seen").notNull(),
  },
  (table) => [index("presence_last_seen_idx").on(table.lastSeen), index("presence_user_idx").on(table.userId)],
);

/* ─────────────────────────────── Typen ─────────────────────────────── */

export type User = typeof users.$inferSelect;
export type Topic = typeof topics.$inferSelect;
export type Media = typeof media.$inferSelect;
export type Post = typeof posts.$inferSelect;
export type Essay = typeof essays.$inferSelect;
export type AgentDraft = typeof agentDrafts.$inferSelect;
export type Report = typeof reports.$inferSelect;
export type ModerationReview = typeof moderationReviews.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type PostKind = Post["kind"];
export type PostStatus = Post["status"];
