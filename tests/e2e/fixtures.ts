/**
 * Hilfe der Browser-Tests: legt große Mengen direkt in der Datenbank des getesteten Servers an –
 * ein Gespräch mit vielen Antworten, ein Konto mit vielen Folgenden – und Antworten, die es über die
 * Oberfläche nicht gibt (eine Aufnahme, ein Datum aus dem Vorjahr). Über die Oberfläche dauerte
 * das Minuten und liefe in die Grenzen für Versuche. Aufgerufen wird es über `tests/e2e/support.ts`
 * (`insertConversation`, `insertFollows`, `insertCardHeads`, `insertLongWords`, `insertStream`, `moderate`); im Betrieb (NODE_ENV=production) verweigert es die Arbeit.
 *
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts conversation <verfasser> <antwortende> <anzahl>
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts follows <benutzername> <folgende|folgt> <anzahl>
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts heads <anzeigename>
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts longwords <leserin> <moderation>
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts stream <bleibt> <geht> <leserin>
 *   DATA_DIR=… npx tsx --conditions=react-server tests/e2e/fixtures.ts moderate <hide|suspend> <beitrag|benutzername>
 *
 * Ausgabe: eine Zeile JSON.
 */
import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { isProduction } from "@/lib/env";
import { htmlFragmentToDoc } from "@/lib/essay";
import { newId } from "@/lib/ids";
import { createEssayDraft, publishEssay, saveEssayDraft } from "@/server/essays/mutations";
import { getEssayForEdit } from "@/server/essays/queries";
import { createReport, createTopic, hidePostAsAdmin, suspendAccount } from "@/server/moderation";
import { setFollow } from "@/server/people";
import { createThinkle, setResonance } from "@/server/posts/mutations";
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

/** Wörter ohne Leerzeichen, wie sie ein Mitglied eintippen kann: lang genug, um jede Zeile am Telefon zu sprengen. */
const LONG = {
  name: "Donaudampfschifffahrtsgesellschaftskapitänswitwenk",
  word: "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz",
  url: "https://de.wikipedia.org/wiki/Donaudampfschifffahrtsgesellschaft",
};

/**
 * Inhalte aus langen Wörtern ohne Leerzeichen, überall dort, wo ein Mitglied Text hinterlässt: ein Konto mit
 * einem Namen aus 50 Buchstaben, das `viewer` folgt, Resonanz gibt und antwortet (drei Mitteilungen), ein Thema
 * mit langem Namen und langer Beschreibung, darin Thinkles, die mit einer Adresse oder einem sehr langen Wort
 * beginnen (Blasen), eine Thinkle aus einem einzigen Wort (große Blase), ein ausgeblendeter Beitrag von `viewer`
 * mit einem Grund ohne Leerzeichen, eine Meldung gegen das Konto und eine von ihm. `admin` muss es als Moderation schon geben.
 * Dazu zwei Beiträge, wie sie vor der Grenze für lange Einheiten gespeichert werden konnten (`chainIds`: eine Thinkle
 * und eine Antwort unter der großen Blase): 60 koreanische Anlaute, die der Browser als EIN Zeichen liest.
 */
function longWords(viewer: string, admin: string): { username: string; name: string; topicSlug: string; topicName: string; bubbleId: string; replyId: string; hiddenId: string; fieldIds: string[]; chainIds: string[] } {
  const tag = newId(6).replace(/[^a-z]/gi, "x").toLowerCase();
  const now = Date.now();
  const viewerId = userId(viewer);
  const adminId = userId(admin);
  const username = `wort_${tag}`;
  const authorId = newId(16);
  db.insert(schema.users)
    .values({ id: authorId, email: `${username}@example.org`, emailVerifiedAt: now, username, displayName: LONG.name, tagline: LONG.word, passwordHash: "!", createdAt: now, updatedAt: now })
    .run();
  const must = <T extends { ok: boolean }>(result: T, what: string): Extract<T, { ok: true }> => {
    if (!result.ok) throw new Error(`${what}: ${JSON.stringify(result)}`);
    return result as Extract<T, { ok: true }>;
  };
  // 40 breite Zeichen, jedes Mal ein anderer Name (Themen sind eindeutig)
  const topicName = `${"MW".repeat(17)}${tag}`;
  const topic = must(createTopic(adminId, { name: topicName, description: LONG.word.repeat(3), hue: 200 }), "Thema");
  // Blasen des Themas: Adresse vorn, ein Wort allein, ein langes Wort mitten im Satz
  const fieldIds = [
    `${LONG.url} – lesenswert, weil es das Wort wirklich gab.`,
    LONG.word,
    "Arbeitsunfähigkeitsbescheinigung",
    `In den ${LONG.word.slice(0, 24)} der Physik kommt kein „Jetzt“ vor. Es gibt Zeitpunkte, aber keiner ist ausgezeichnet.`,
  ].map((body, index) => must(createThinkle({ authorId, kind: "text", body, topicIds: [topic.id] }), `Blase ${index + 1}`).id);
  const bubble = must(createThinkle({ authorId, kind: "text", body: (LONG.word + LONG.word).slice(0, 99) }), "große Blase");
  const mine = must(createThinkle({ authorId: viewerId, kind: "text", body: `Ein Gedanke, auf den geantwortet wird (${tag}).` }), "Thinkle der Leserin");
  const reply = must(createThinkle({ authorId, kind: "text", body: LONG.word.repeat(2), replyToId: mine.id }), "Antwort");
  must(setFollow(authorId, viewerId, true), "Folgen");
  must(setResonance(authorId, mine.id, true), "Resonanz");
  const gone = must(createThinkle({ authorId: viewerId, kind: "text", body: `Dieser Beitrag wird ausgeblendet (${tag}).` }), "Beitrag zum Ausblenden");
  must(hidePostAsAdmin(gone.id, adminId, `GrundOhneLeerzeichen${LONG.word}`), "Ausblenden");
  must(createReport({ reporterId: viewerId, targetType: "user", targetId: authorId, reason: "spam", details: LONG.word.repeat(3) }), "Meldung gegen das Konto");
  // … und eine Meldung von diesem Konto: Dort steht sein Name als „gemeldet von“.
  must(createReport({ reporterId: authorId, targetType: "post", targetId: mine.id, reason: "sonstiges", details: LONG.word }), "Meldung von dem Konto");
  // Am Reiniger vorbei, direkt in die Datenbank: So sah ein Beitrag aus, bevor der Reiniger solche Ketten kürzte.
  const chainIds = [undefined, bubble.id].map((replyToId, index) => {
    const made = must(createThinkle({ authorId, kind: "text", body: `Kette ${index + 1} (${tag})`, replyToId }), `Kette ${index + 1}`);
    db.update(schema.posts).set({ body: `Davor ${"\u1100".repeat(60)} danach, und der Satz geht noch ein Stück weiter (${tag}).` }).where(eq(schema.posts.id, made.id)).run();
    return made.id;
  });
  return { username, name: LONG.name, topicSlug: topic.slug, topicName, bubbleId: bubble.id, replyId: reply.id, hiddenId: gone.id, fieldIds, chainIds };
}

/**
 * Der Anfang des Stroms „Neu“ für die Tests zur gemerkten Liste (die neuesten Beiträge, in dieser Reihenfolge):
 * 22 Thinkles von `stays`, ein Essay von `reader`, 3 Thinkles von `leaves`, 6 weitere von `stays` – die erste Seite
 * (20) gehört damit ganz `stays`, alles andere kommt erst mit „Mehr laden“. Alle 28 Thinkles von `stays` liegen
 * außerdem in der Bibliothek von `reader`, in derselben Reihenfolge.
 */
function stream(stays: string, leaves: string, reader: string): { stayIds: string[]; leaveIds: string[]; essay: { id: string; slug: string } } {
  const staysId = userId(stays);
  const leavesId = userId(leaves);
  const readerId = userId(reader);
  const now = Date.now();
  // Millisekunde für Millisekunde: Was andere Tests in den Sekunden davor geteilt haben, gerät so nicht dazwischen.
  const at = (position: number) => now - position;
  const thinkle = (authorId: string, position: number, name: string) => {
    const made = createThinkle({ authorId, kind: "text", body: `Gedanke an Stelle ${position + 1} im Strom, von ${name}.`, publishedAt: at(position) });
    if (!made.ok) throw new Error(made.error);
    return made.id;
  };
  const stayIds = Array.from({ length: 22 }, (_, index) => thinkle(staysId, index, stays));

  const draft = createEssayDraft(readerId);
  if (!draft.ok) throw new Error(draft.error);
  const text = Array.from({ length: 220 }, (_, index) => `wort${index}`).join(" ");
  const topic = db.select({ id: schema.topics.id }).from(schema.topics).limit(1).get();
  if (!topic) throw new Error("Kein Thema vorhanden.");
  const saved = saveEssayDraft(draft.id, readerId, {
    title: `Essay im Strom von ${reader}`,
    subtitle: "",
    doc: htmlFragmentToDoc(`<h2>Der Anfang</h2><p>${text}</p>`),
    topicIds: [topic.id],
    revision: getEssayForEdit(draft.id, readerId)!.revision,
  });
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  const published = publishEssay(draft.id, readerId, { publishedAt: at(22) });
  if (!published.ok) throw new Error(JSON.stringify(published));

  const leaveIds = Array.from({ length: 3 }, (_, index) => thinkle(leavesId, 23 + index, leaves));
  for (let index = 0; index < 6; index++) stayIds.push(thinkle(staysId, 26 + index, stays));

  stayIds.forEach((postId, index) => db.insert(schema.bookmarks).values({ userId: readerId, postId, createdAt: at(index) }).run());
  return { stayIds, leaveIds, essay: { id: draft.id, slug: published.slug } };
}

/** Die Moderation greift ein, während ein Test läuft: blendet einen Beitrag aus oder sperrt ein Konto. */
function moderate(what: "hide" | "suspend", target: string): { ok: true } {
  const adminId = userId("e2e_moderation");
  db.update(schema.users).set({ role: "admin" }).where(eq(schema.users.id, adminId)).run();
  const result = what === "hide" ? hidePostAsAdmin(target, adminId, "Im Test ausgeblendet.") : suspendAccount(userId(target), adminId);
  if (!result.ok) throw new Error(result.error);
  return { ok: true };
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
  } else if (what === "longwords" && first && second) {
    console.log(JSON.stringify(longWords(first, second)));
  } else if (what === "stream" && first && second && third) {
    console.log(JSON.stringify(stream(first, second, third)));
  } else if (what === "moderate" && (first === "hide" || first === "suspend") && second) {
    console.log(JSON.stringify(moderate(first, second)));
  } else {
    console.error("Aufruf: fixtures.ts conversation <verfasser> <antwortende> <anzahl> | follows <benutzername> <folgende|folgt> <anzahl> | heads <anzeigename> | longwords <leserin> <moderation> | stream <bleibt> <geht> <leserin> | moderate <hide|suspend> <beitrag|benutzername>");
    process.exit(1);
  }
}

main();
