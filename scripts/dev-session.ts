/**
 * Entwicklungshilfe: legt (falls nötig) ein Konto an und gibt ein Sitzungs-Cookie aus, mit dem man
 * lokal sofort angemeldet ist – für Prüfungen im Browser und automatische Tests. Im Betrieb
 * (NODE_ENV=production) verweigert das Skript die Arbeit.
 *
 *   DATA_DIR=./data npx tsx --conditions=react-server scripts/dev-session.ts helene
 *   DATA_DIR=./data npx tsx --conditions=react-server scripts/dev-session.ts chefin --admin
 *
 * Ausgabe: eine Zeile `sid=<Wert>`. Dieses Cookie im Browser für die lokale Adresse setzen.
 */
import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { isProduction } from "@/lib/env";
import { newId, newSecret } from "@/lib/ids";
import { usernameSchema } from "@/lib/validation/auth";
import { SESSION_COOKIE, SESSION_TTL_MS, hashSecret } from "@/server/auth/session";

function main(): void {
  if (isProduction) {
    console.error("Dieses Skript ist nur für die Entwicklung gedacht.");
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const admin = args.includes("--admin");
  const username = usernameSchema.safeParse(args.find((arg) => !arg.startsWith("--")) ?? "");
  if (!username.success) {
    // Warum der Name nicht geht, sagt dieselbe Regel wie beim Registrieren („Dieser Benutzername ist nicht verfügbar.“ …).
    const given = args.find((arg) => !arg.startsWith("--"));
    if (given) console.error(`„${given}“ geht nicht: ${username.error.issues[0]?.message ?? "kein gültiger Benutzername."}`);
    console.error("Aufruf: scripts/dev-session.ts <benutzername> [--admin]");
    process.exit(1);
  }

  const now = Date.now();
  let user = db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, username.data)).get();
  if (!user) {
    const id = newId(16);
    db.insert(schema.users)
      .values({
        id,
        email: `${username.data}@example.org`,
        emailVerifiedAt: now,
        username: username.data,
        displayName: username.data.charAt(0).toUpperCase() + username.data.slice(1),
        passwordHash: "!",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    user = { id };
  }
  if (admin) db.update(schema.users).set({ role: "admin", emailVerifiedAt: now }).where(eq(schema.users.id, user.id)).run();

  const secret = newSecret();
  db.insert(schema.sessions)
    .values({ id: newId(), tokenHash: hashSecret(secret), userId: user.id, userAgent: "dev-session", createdAt: now, lastUsedAt: now, expiresAt: now + SESSION_TTL_MS })
    .run();
  console.log(`${SESSION_COOKIE}=${secret}`);
}

main();
