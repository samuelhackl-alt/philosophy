import "server-only";

import { and, count, eq, isNotNull, isNull, ne } from "drizzle-orm";

import { db, schema } from "@/db";
import { isActiveAdmin } from "@/server/moderation";
import type { Result } from "@/server/posts/mutations";

import { type RemoveSummary, removeDemoContent, SeedError, type SeedSummary, seedDemoContent } from "../../../scripts/seed";

/**
 * Beispielinhalte aus der laufenden Plattform heraus: zählen, einspielen, entfernen. Die Logik
 * selbst steht in scripts/seed.ts (dieselbe wie `npm run seed`); hier kommt nur die Prüfung der
 * Moderationsrechte dazu.
 */

const { users, posts } = schema;

const NOT_ALLOWED = "Dafür brauchst du Moderationsrechte.";

export type DemoStats = {
  /** Beispielprofile */
  people: number;
  /** Thinkles und Antworten von Beispielprofilen (ohne KI-Beiträge) */
  thinkles: number;
  /** von Beispielprofilen freigegebene KI-Beiträge */
  agentPosts: number;
  essays: number;
};

export type { RemoveSummary, SeedSummary };

/** Wie viele Beispielinhalte gerade vorhanden sind. */
export function demoStats(): DemoStats {
  const people = db.select({ total: count() }).from(users).where(eq(users.isDemo, true)).get()?.total ?? 0;
  const ofDemo = (...extra: Parameters<typeof and>) =>
    db
      .select({ total: count() })
      .from(posts)
      .innerJoin(users, eq(users.id, posts.authorId))
      .where(and(eq(users.isDemo, true), ...extra))
      .get()?.total ?? 0;
  return {
    people,
    thinkles: ofDemo(ne(posts.kind, "essay"), isNull(posts.agentRole)),
    agentPosts: ofDemo(isNotNull(posts.agentRole)),
    essays: ofDemo(eq(posts.kind, "essay")),
  };
}

/** Spielt die Beispielinhalte ein. Was schon da ist, bleibt; überarbeitete Beispieltexte kommen auf den neuen Stand. */
export function seedDemo(adminId: string): Result<{ summary: SeedSummary }> {
  if (!isActiveAdmin(adminId)) return { ok: false, error: NOT_ALLOWED };
  try {
    return { ok: true, summary: seedDemoContent() };
  } catch (error) {
    // SeedError trägt eine Meldung, die für Menschen geschrieben ist (z. B. ein vergebener Benutzername).
    if (error instanceof SeedError) return { ok: false, error: error.message };
    throw error;
  }
}

/** Entfernt alles, was als Beispiel markiert ist – und nur das. */
export async function removeDemo(adminId: string): Promise<Result<{ summary: RemoveSummary }>> {
  if (!isActiveAdmin(adminId)) return { ok: false, error: NOT_ALLOWED };
  try {
    return { ok: true, summary: await removeDemoContent() };
  } catch (error) {
    if (error instanceof SeedError) return { ok: false, error: error.message };
    throw error;
  }
}
