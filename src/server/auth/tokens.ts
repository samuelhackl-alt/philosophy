import "server-only";

import { and, eq, isNull, lt } from "drizzle-orm";

import { db, schema } from "@/db";
import { newId, newSecret } from "@/lib/ids";

import { hashSecret } from "./session";

type TokenType = "verify_email" | "reset_password";

const TTL_MS: Record<TokenType, number> = {
  verify_email: 3 * 24 * 60 * 60 * 1000,
  reset_password: 60 * 60 * 1000,
};

/** Erzeugt einen einmal gültigen Link-Wert. Gespeichert wird nur sein Hash. */
export function createAuthToken(userId: string, type: TokenType): string {
  const secret = newSecret();
  const now = Date.now();
  db.transaction((tx) => {
    // Ältere, unbenutzte Links derselben Art verlieren ihre Gültigkeit.
    tx.delete(schema.authTokens)
      .where(and(eq(schema.authTokens.userId, userId), eq(schema.authTokens.type, type), isNull(schema.authTokens.usedAt)))
      .run();
    tx.insert(schema.authTokens)
      .values({ id: newId(), userId, type, tokenHash: hashSecret(secret), createdAt: now, expiresAt: now + TTL_MS[type] })
      .run();
  });
  return secret;
}

/** Prüft einen Link-Wert, ohne ihn zu verbrauchen (für die Anzeige des Formulars). */
export function peekAuthToken(secret: string, type: TokenType): { userId: string } | null {
  const row = db
    .select()
    .from(schema.authTokens)
    .where(and(eq(schema.authTokens.tokenHash, hashSecret(secret)), eq(schema.authTokens.type, type)))
    .get();
  if (!row || row.usedAt !== null || row.expiresAt <= Date.now()) return null;
  return { userId: row.userId };
}

/** Verbraucht einen Link-Wert. Gibt das Konto zurück oder null, wenn er ungültig oder abgelaufen ist. */
export function consumeAuthToken(secret: string, type: TokenType): { userId: string } | null {
  const now = Date.now();
  return db.transaction((tx) => {
    const row = tx
      .select()
      .from(schema.authTokens)
      .where(and(eq(schema.authTokens.tokenHash, hashSecret(secret)), eq(schema.authTokens.type, type)))
      .get();
    if (!row || row.usedAt !== null || row.expiresAt <= now) return null;
    tx.update(schema.authTokens).set({ usedAt: now }).where(eq(schema.authTokens.id, row.id)).run();
    return { userId: row.userId };
  });
}

/**
 * Macht alle noch offenen Links einer Art für ein Konto ungültig – z. B. jeden Link zum
 * Zurücksetzen, sobald das Passwort auf anderem Weg geändert wurde.
 */
export function revokeAuthTokens(userId: string, type: TokenType): void {
  db.delete(schema.authTokens)
    .where(and(eq(schema.authTokens.userId, userId), eq(schema.authTokens.type, type), isNull(schema.authTokens.usedAt)))
    .run();
}

export function deleteExpiredAuthTokens(now = Date.now()): void {
  db.delete(schema.authTokens).where(lt(schema.authTokens.expiresAt, now)).run();
}
