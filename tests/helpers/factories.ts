import { randomBytes, scryptSync } from "node:crypto";

import { db, schema } from "@/db";
import { newId } from "@/lib/ids";

/**
 * Ein Passwort-Hash mit kleinen Parametern: die Prüfung dauert Millisekunden statt einer Fünftelsekunde.
 * Für Tests, die sich anmelden oder ein Passwort bestätigen: `makeUser("anna", { passwordHash: quickPasswordHash("…") })`.
 */
export function quickPasswordHash(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password.normalize("NFKC"), salt, 32, { N: 1024, r: 8, p: 1 });
  return ["scrypt", 1024, 8, 1, salt.toString("base64url"), key.toString("base64url")].join("$");
}

/** Legt ein Konto direkt in der Datenbank an (ohne Passwort – schnell und für Tests genug). */
export function makeUser(username: string, overrides: Partial<typeof schema.users.$inferInsert> = {}) {
  const now = Date.now();
  const id = newId(16);
  db.insert(schema.users)
    .values({
      id,
      email: `${username}@example.org`,
      username,
      displayName: username.charAt(0).toUpperCase() + username.slice(1),
      passwordHash: "!",
      createdAt: now,
      updatedAt: now,
      ...overrides,
    })
    .run();
  return { id, isAdmin: overrides.role === "admin" };
}

export function makeMedia(ownerId: string, kind: "audio" | "video" = "audio") {
  const id = newId();
  db.insert(schema.media)
    .values({ id, ownerId, kind, mime: kind === "audio" ? "audio/mp4" : "video/mp4", sizeBytes: 1000, durationMs: 42_000, storageKey: `${id}.mp4`, status: "ready", createdAt: Date.now() })
    .run();
  return id;
}
