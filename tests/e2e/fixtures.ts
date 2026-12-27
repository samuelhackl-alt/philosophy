/**
 * Hilfe der Browser-Tests: legt große Mengen direkt in der Datenbank des getesteten Servers an –
 * ein Gespräch mit vielen Antworten, ein Konto mit vielen Folgenden. Über die Oberfläche dauerte
 * das Minuten und liefe in die Grenzen für Versuche. Aufgerufen wird es über `tests/e2e/support.ts`
 * (`insertConversation`, `insertFollows`); im Betrieb (NODE_ENV=production) verweigert es die Arbeit.
 *
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts conversation <verfasser> <antwortende> <anzahl>
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts follows <benutzername> <folgende|folgt> <anzahl>
 *
 * Ausgabe: eine Zeile JSON.
 */
import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { isProduction } from "@/lib/env";
import { newId } from "@/lib/ids";
import { createThinkle } from "@/server/posts/mutations";

/** Die Kennung des Kontos mit diesem Benutzernamen; legt es an, wenn es fehlt (wie scripts/dev-session.ts). */
function userId(username: string, createdAt = Date.now()): string {
  const known = db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, username)).get();
  if (known) return known.id;
  const id = newId(16);
  db.insert(schema.users)
    .values({ id, email: `${username}@example.org`, emailVerifiedAt: createdAt, username, displayName: username.charAt(0).toUpperCase() + username.slice(1), passwordHash: "!", createdAt, updatedAt: createdAt })
    .run();
  return id;
}

/** Eine Thinkle von `author` und `count` Antworten von `replier` darauf: „Antwort 1“ ist die älteste. */
function conversation(author: string, replier: string, count: number): { rootId: string; replyIds: string[] } {
  const root = createThinkle({ authorId: userId(author), kind: "text", body: `Ein Gedanke mit ${count} Antworten.` });
  if (!root.ok) throw new Error(root.error);
  const replierId = userId(replier);
  // Alle in der Vergangenheit, je eine Sekunde auseinander: was danach über die Oberfläche kommt, ist das Neueste.
  const base = Date.now() - (count + 60) * 1000;
  const replyIds: string[] = [];
  db.transaction((tx) => {
    for (let index = 0; index < count; index++) {
      const id = newId();
      const at = base + index * 1000;
      tx.insert(schema.posts)
        .values({ id, authorId: replierId, kind: "text", status: "published", body: `Antwort ${index + 1} von ${count}.`, isReply: true, replyToId: root.id, rootId: root.id, createdAt: at, publishedAt: at })
        .run();
      replyIds.push(id);
    }
  });
  return { rootId: root.id, replyIds };
}

/**
 * `count` neue Konten, die `username` folgen (`folgende`) oder denen `username` folgt (`folgt`).
 * Gibt ihre Benutzernamen zurück, in der Reihenfolge der Liste: wer zuletzt dazukam, zuerst.
 */
function follows(username: string, side: "folgende" | "folgt", count: number): { usernames: string[] } {
  const self = userId(username);
  const tag = newId(5);
  const base = Date.now() - (count + 60) * 1000;
  const usernames: string[] = [];
  db.transaction((tx) => {
    for (let index = 0; index < count; index++) {
      const name = `k${tag}_${index}`;
      const id = newId(16);
      const at = base + index * 1000;
      tx.insert(schema.users)
        .values({ id, email: `${name}@example.org`, emailVerifiedAt: at, username: name, displayName: `Kopf ${tag} ${index + 1}`, passwordHash: "!", createdAt: at, updatedAt: at })
        .run();
      tx.insert(schema.follows)
        .values(side === "folgende" ? { followerId: id, followeeId: self, createdAt: at } : { followerId: self, followeeId: id, createdAt: at })
        .run();
      usernames.unshift(name);
    }
  });
  return { usernames };
}

function main(): void {
  if (isProduction) {
    console.error("Dieses Skript ist nur für Tests gedacht.");
    process.exit(1);
  }
  const [what, first = "", second = "", third = ""] = process.argv.slice(2);
  const count = Number(third);
  if (what === "conversation" && first && second && Number.isInteger(count) && count > 0 && count <= 5000) {
    console.log(JSON.stringify(conversation(first, second, count)));
  } else if (what === "follows" && first && (second === "folgende" || second === "folgt") && Number.isInteger(count) && count > 0 && count <= 5000) {
    console.log(JSON.stringify(follows(first, second, count)));
  } else {
    console.error("Aufruf: fixtures.ts conversation <verfasser> <antwortende> <anzahl> | follows <benutzername> <folgende|folgt> <anzahl>");
    process.exit(1);
  }
}

main();
