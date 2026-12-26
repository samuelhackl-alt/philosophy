import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { db, schema } from "@/db";
import { endSessionsBySuspension, forgetSuspensionMarks } from "@/server/auth/session";
import type { Result } from "@/server/posts/mutations";
import { clearPresence } from "@/server/presence";
import { indexMissingPostsOfAuthor } from "@/server/search/indexer";
import { foldText, normalizeQuery } from "@/server/search/query";
import { forgetShared } from "@/server/shared-memory";

import { fail, isActiveAdmin, NOT_ALLOWED } from "./guard";

const { users, reports } = schema;

/** Ein Konto, wie es die Moderation sieht. Die E-Mail-Adresse gehört nur hierher, nie in öffentliche Ansichten. */
export type AccountView = {
  id: string;
  username: string;
  displayName: string;
  tagline: string;
  email: string;
  emailVerified: boolean;
  role: "member" | "admin";
  status: "active" | "suspended";
  isDemo: boolean;
  avatarVersion: number | null;
  createdAt: number;
  /** veröffentlichte Beiträge einschließlich Antworten */
  postCount: number;
  hiddenPostCount: number;
  /** offene Meldungen gegen das Konto selbst */
  openReportCount: number;
};

type AccountRow = Omit<AccountView, "emailVerified" | "isDemo"> & { emailVerifiedAt: number | null; isDemo: number };

const accountColumns = sql`
  u.id, u.username, u.display_name AS displayName, u.tagline, u.email, u.email_verified_at AS emailVerifiedAt,
  u.role, u.status, u.is_demo AS isDemo, a.updated_at AS avatarVersion, u.created_at AS createdAt,
  (SELECT count(*) FROM posts p WHERE p.author_id = u.id AND p.status = 'published') AS postCount,
  (SELECT count(*) FROM posts p WHERE p.author_id = u.id AND p.status = 'hidden') AS hiddenPostCount,
  (SELECT count(*) FROM reports r WHERE r.target_type = 'user' AND r.target_id = u.id AND r.status = 'open') AS openReportCount
`;

function toAccount(row: AccountRow): AccountView {
  const { emailVerifiedAt, ...rest } = row;
  return { ...rest, avatarVersion: row.avatarVersion ?? null, isDemo: Boolean(row.isDemo), emailVerified: emailVerifiedAt !== null };
}

/** Ein einzelnes Konto für die Moderation – auch gesperrte. Ohne Rechteprüfung: nur innerhalb des Moduls verwenden. */
export function loadAccounts(ids: string[]): Map<string, AccountView> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = db.all<AccountRow>(sql`
    SELECT ${accountColumns}
      FROM users u
      LEFT JOIN user_avatars a ON a.user_id = u.id
     WHERE u.id IN (${sql.join(unique.map((id) => sql`${id}`), sql`, `)})
  `);
  return new Map(rows.map((row) => [row.id, toAccount(row)]));
}

export type AccountFilter = { q?: string; status?: "active" | "suspended" | "all"; limit?: number; offset?: number };

/**
 * Konten für die Moderation. `q` sucht in Anzeigename, Benutzername und E-Mail-Adresse
 * (ohne Rücksicht auf Groß-/Kleinschreibung und Akzente). Neueste zuerst.
 */
export function listAccounts(adminId: string, filter: AccountFilter = {}): Result<{ accounts: AccountView[]; total: number }> {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  const limit = Math.min(Math.max(1, Math.floor(filter.limit ?? 30)), 100);
  const offset = Math.max(0, Math.floor(filter.offset ?? 0));
  const needle = foldText(normalizeQuery(filter.q ?? ""));
  const status = filter.status === "active" || filter.status === "suspended" ? filter.status : null;

  // Die Namen werden in JavaScript verglichen: SQLite kennt von sich aus keine Umlaute und Akzente.
  const candidates = db
    .select({ id: users.id, username: users.username, displayName: users.displayName, email: users.email })
    .from(users)
    .where(status ? eq(users.status, status) : undefined)
    .orderBy(sql`${users.createdAt} DESC, ${users.id} DESC`)
    .all();
  const matching = needle
    ? candidates.filter((row) => [row.username, row.displayName, row.email].some((value) => foldText(value).includes(needle)))
    : candidates;

  const pageIds = matching.slice(offset, offset + limit).map((row) => row.id);
  const byId = loadAccounts(pageIds);
  return { ok: true, accounts: pageIds.flatMap((id) => byId.get(id) ?? []), total: matching.length };
}

/**
 * Sperrt ein Konto: alle Sitzungen enden sofort (die Anmeldeseite sagt dem Mitglied danach, warum
 * es abgemeldet ist), die Beiträge verschwinden aus der Öffentlichkeit und aus der Suche (sie
 * bleiben gespeichert). Niemand sperrt sich selbst oder ein anderes
 * Mitglied der Moderation.
 *
 * Der Suchindex bleibt dabei, wie er ist: Die Suche lässt bei jeder Abfrage weg, was von einem
 * gesperrten Konto stammt. Die Sperre kostet deshalb gleich viel, ob das Konto drei Beiträge hat
 * oder dreitausend.
 */
export function suspendAccount(userId: string, adminId: string): Result {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  if (userId === adminId) return fail("Du kannst dein eigenes Konto nicht sperren.");
  const target = db.select({ role: users.role, status: users.status }).from(users).where(eq(users.id, userId)).get();
  if (!target) return fail("Dieses Konto gibt es nicht mehr.");
  // Die Rechte entzieht der Betreiber: Adresse aus ADMIN_EMAILS entfernen, Server neu starten
  // (`syncAllRoles`). Danach ist das Konto ein gewöhnliches Mitglied und lässt sich sperren.
  if (target.role === "admin") {
    return fail("Konten der Moderation können nicht gesperrt werden. Dafür müssen zuerst die Moderationsrechte entzogen werden: die Adresse aus ADMIN_EMAILS entfernen und den Server neu starten.");
  }
  if (target.status === "suspended") return { ok: true };

  const now = Date.now();
  db.transaction((tx) => {
    tx.update(users).set({ status: "suspended", updatedAt: now }).where(eq(users.id, userId)).run();
    // Mit der Sperre sind die offenen Meldungen gegen das Konto bearbeitet.
    tx.update(reports)
      .set({ status: "resolved", resolvedAt: now, resolvedBy: adminId })
      .where(and(eq(reports.targetType, "user"), eq(reports.targetId, userId), eq(reports.status, "open")))
      .run();
  });
  endSessionsBySuspension(userId);
  clearPresence(userId);
  // Zahlen und Rangfolgen, die sich der Server kurz merkt, zählen das Konto ab sofort nicht mehr mit.
  forgetShared();
  return { ok: true };
}

/** Hebt eine Sperre auf. Das Mitglied meldet sich danach neu an. */
export function reinstateAccount(userId: string, adminId: string): Result {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  const target = db.select({ status: users.status }).from(users).where(eq(users.id, userId)).get();
  if (!target) return fail("Dieses Konto gibt es nicht mehr.");
  if (target.status === "active") return { ok: true };
  db.update(users).set({ status: "active", updatedAt: Date.now() }).where(eq(users.id, userId)).run();
  forgetSuspensionMarks(userId);
  // Nur was im Suchindex fehlt, wird nachgetragen – in aller Regel nichts (siehe `suspendAccount`).
  indexMissingPostsOfAuthor(userId);
  forgetShared();
  return { ok: true };
}
