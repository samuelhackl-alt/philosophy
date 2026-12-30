/**
 * Hilfe der Browser-Tests: legt große Mengen direkt in der Datenbank des getesteten Servers an –
 * ein Gespräch mit vielen Antworten, ein Konto mit vielen Folgenden – und Antworten, die es über die
 * Oberfläche nicht gibt (eine Aufnahme, ein Datum aus dem Vorjahr). Über die Oberfläche dauerte
 * das Minuten und liefe in die Grenzen für Versuche. Aufgerufen wird es über `tests/e2e/support.ts`
 * (`insertConversation`, `insertFollows`, `insertCardHeads`); im Betrieb (NODE_ENV=production) verweigert es die Arbeit.
 *
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts conversation <verfasser> <antwortende> <anzahl>
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts follows <benutzername> <folgende|folgt> <anzahl>
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts heads <anzeigename>
 *
 * Ausgabe: eine Zeile JSON.
 */
import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { isProduction } from "@/lib/env";
import { newId } from "@/lib/ids";
import { createThinkle } from "@/server/posts/mutations";
import { indexPost } from "@/server/search/indexer";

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

/**
 * Ein Gespräch für die Köpfe der Karten: eine Thinkle und darauf Antworten eines Kontos mit dem Anzeigenamen
 * `displayName` – als Text und als Audio (beide fünf Tage alt), eine aus dem Vorjahr und ein freigegebener
 * KI-Beitrag (Gegenrede). Jeder Beitrag trägt das Wort `word`: so findet ihn die Suche.
 */
function heads(displayName: string): { rootId: string; word: string; username: string; replies: { text: string; audio: string; lastYear: string; agent: string } } {
  const tag = newId(6).replace(/[^a-z]/gi, "x").toLowerCase();
  const word = `kopfprobe${tag}`;
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  const username = `kopf_${tag}`;
  const authorId = newId(16);
  db.insert(schema.users)
    .values({ id: authorId, email: `${username}@example.org`, emailVerifiedAt: now, username, displayName, passwordHash: "!", createdAt: now - 500 * DAY, updatedAt: now })
    .run();
  const rootAuthor = userId(`frage_${tag}`, now - 500 * DAY);
  // der 23. November des Vorjahres, mittags: in jeder Zeitzone ein früheres Jahr und länger als eine Woche her
  const lastYearAt = Date.UTC(new Date(now).getUTCFullYear() - 1, 10, 23, 12);
  const ids = { root: newId(), text: newId(), audio: newId(), lastYear: newId(), agent: newId() };
  const mediaId = newId();
  db.transaction((tx) => {
    tx.insert(schema.posts)
      .values({ id: ids.root, authorId: rootAuthor, kind: "text", status: "published", body: `Ein Gedanke für die Köpfe der Karten (${word}).`, createdAt: lastYearAt - DAY, publishedAt: lastYearAt - DAY })
      .run();
    // eine Aufnahme ohne Datei: hier zählt nur der Kopf der Karte
    tx.insert(schema.media)
      .values({ id: mediaId, ownerId: authorId, kind: "audio", mime: "audio/mp4", sizeBytes: 1000, durationMs: 42_000, storageKey: `${mediaId}.m4a`, peaks: Array.from({ length: 64 }, (_, index) => ((index * 7) % 100) / 100), status: "ready", createdAt: now - 5 * DAY })
      .run();
    const reply = { authorId, status: "published" as const, isReply: true, replyToId: ids.root, rootId: ids.root };
    tx.insert(schema.posts).values({ ...reply, id: ids.lastYear, kind: "text", body: `Eine Antwort aus dem Vorjahr (${word}).`, createdAt: lastYearAt, publishedAt: lastYearAt }).run();
    tx.insert(schema.posts).values({ ...reply, id: ids.text, kind: "text", body: `Eine Antwort als Text (${word}).`, createdAt: now - 5 * DAY - 2000, publishedAt: now - 5 * DAY - 2000 }).run();
    tx.insert(schema.posts).values({ ...reply, id: ids.audio, kind: "audio", mediaId, body: `Eine Antwort als Audio (${word}).`, createdAt: now - 5 * DAY - 1000, publishedAt: now - 5 * DAY - 1000 }).run();
    tx.insert(schema.posts).values({ ...reply, id: ids.agent, kind: "text", agentRole: "gegenrede", body: `Dagegen spricht einiges (${word}).`, createdAt: now - 4 * DAY, publishedAt: now - 4 * DAY }).run();
  });
  for (const id of Object.values(ids)) indexPost(id);
  return { rootId: ids.root, word, username, replies: { text: ids.text, audio: ids.audio, lastYear: ids.lastYear, agent: ids.agent } };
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
  } else if (what === "heads" && first.trim()) {
    console.log(JSON.stringify(heads(first)));
  } else {
    console.error("Aufruf: fixtures.ts conversation <verfasser> <antwortende> <anzahl> | follows <benutzername> <folgende|folgt> <anzahl> | heads <anzeigename>");
    process.exit(1);
  }
}

main();
