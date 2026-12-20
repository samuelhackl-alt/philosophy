import { formatNumber } from "@/lib/format";

/**
 * Texte und Takt des KI-Agenten in der Oberfläche – ohne Oberfläche, damit sie sich für sich
 * prüfen lassen (tests/unit/gespraech.test.ts).
 */

/** So oft fragt die Oberfläche nach, solange ein Entwurf geschrieben wird. */
export const POLL_MS = 1500;

/** „Heute noch 3 von 5 Entwürfen möglich.“ */
export function quotaText(quota: { limit: number; remaining: number }): string {
  if (quota.remaining <= 0) return `Für heute sind alle ${formatNumber(quota.limit)} Entwürfe verbraucht. Morgen geht es weiter.`;
  return `Heute noch ${formatNumber(quota.remaining)} von ${formatNumber(quota.limit)} Entwürfen möglich.`;
}

/** Wie oft sich ein Entwurf noch neu erzeugen lässt. */
export function regenerationText(left: number): string {
  if (left <= 0) return "Neu erzeugen ist für diesen Entwurf aufgebraucht.";
  return left === 1 ? "Noch 1 neuer Versuch möglich." : `Noch ${formatNumber(left)} neue Versuche möglich.`;
}
