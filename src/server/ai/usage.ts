import "server-only";

import { and, count, eq, gt, lte } from "drizzle-orm";

import { type DbOrTx, db, schema, type Tx } from "@/db";
import type { AiUsagePurpose } from "@/db/schema";
import { newId } from "@/lib/ids";

/**
 * Verbrauchsbuch der KI: eine Zeile je Aufruf eines Modells (Zweck, Zeitpunkt, bei KI-Agenten das
 * Konto). Alle Grenzen pro Tag werden hier gezählt. Entwürfe und Prüfungen verschwinden mit dem
 * Beitrag, zu dem sie gehören – diese Zeilen nicht: Wer einen Beitrag oder sein Konto löscht,
 * bekommt dadurch keine Versuche zurück.
 */

const { aiUsage } = schema;

/** Das Fenster, über das gezählt wird – und zugleich die Zeit, nach der eine Zeile gelöscht wird. */
export const AI_USAGE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Löscht die Zeilen, die älter als das Fenster sind – sie zählen für keine Grenze mehr. Das tut
 * die stündliche Hausarbeit (`runMaintenance`), damit die Zeilen auch dann nach 24 Stunden
 * verschwinden, wenn kein weiterer KI-Aufruf kommt; und nebenbei jeder neue Eintrag.
 */
export function pruneAiUsage(now: number, executor: DbOrTx = db): void {
  executor.delete(aiUsage).where(lte(aiUsage.createdAt, now - AI_USAGE_WINDOW_MS)).run();
}

/**
 * Trägt einen Aufruf ein. Immer in der Transaktion, die auch den Entwurf oder die Prüfung
 * schreibt: so gibt es weder einen gezählten Aufruf ohne Auftrag noch umgekehrt. Nebenbei werden
 * die Zeilen entfernt, die älter als das Fenster sind – sie zählen für keine Grenze mehr.
 */
export function recordAiUsage(tx: Tx, entry: { purpose: AiUsagePurpose; userId?: string | null; now: number }): void {
  pruneAiUsage(entry.now, tx);
  tx.insert(aiUsage).values({ id: newId(), userId: entry.userId ?? null, purpose: entry.purpose, createdAt: entry.now }).run();
}

/** Wie viele Aufrufe mit diesem Zweck seit `since` gezählt wurden – von allen oder von einem Konto. */
export function countAiUsage(purpose: AiUsagePurpose, since: number, options: { userId?: string; executor?: DbOrTx } = {}): number {
  const recent = and(eq(aiUsage.purpose, purpose), gt(aiUsage.createdAt, since));
  const row = (options.executor ?? db)
    .select({ total: count() })
    .from(aiUsage)
    .where(options.userId ? and(recent, eq(aiUsage.userId, options.userId)) : recent)
    .get();
  return row?.total ?? 0;
}
