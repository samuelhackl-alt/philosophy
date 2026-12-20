import "server-only";

import { eq } from "drizzle-orm";

import { db, type DbOrTx, schema } from "@/db";

const { users } = schema;

export const NOT_ALLOWED = "Dafür brauchst du Moderationsrechte.";

/**
 * Prüft die Rolle in der Datenbank – bei jedem Aufruf neu. So wirkt der Entzug der Rechte oder
 * eine Sperre sofort, auch wenn die Oberfläche noch einen älteren Stand zeigt.
 */
export function isActiveAdmin(userId: string, tx: DbOrTx = db): boolean {
  if (!userId) return false;
  const row = tx.select({ role: users.role, status: users.status }).from(users).where(eq(users.id, userId)).get();
  return row?.role === "admin" && row.status === "active";
}

export const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** Mitglied in der schmalen Form, die die Moderation anzeigt. */
export type PersonRef = { id: string; username: string; displayName: string; avatarVersion: number | null };
