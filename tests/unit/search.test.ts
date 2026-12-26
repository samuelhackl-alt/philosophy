import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { db, getSqlite, schema } from "@/db";
import { openDatabase } from "@/db/client";
import { newId } from "@/lib/ids";
import { deleteAccount } from "@/server/auth/accounts";
import { reinstateAccount, suspendAccount } from "@/server/moderation";
import { setFollow, updateProfile } from "@/server/people";
import { createThinkle, deletePost, hidePost, unhidePost } from "@/server/posts/mutations";
import { indexPost, reindexPostsOfAuthor } from "@/server/search/indexer";
import { buildMatchExpression, foldText, nameRank, normalizeQuery, searchPeople, searchPosts, searchTopics, suggest } from "@/server/search/query";
import { listTopicRefs } from "@/server/topics";

import { makeUser } from "../helpers/factories";

type Person = { id: string; isAdmin: boolean };
let helene: Person, tariq: Person, zoe: Person, admin: Person;

function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`unerwarteter Fehler: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

function thinkle(authorId: string, body: string, publishedAt?: number): string {
  return must(createThinkle({ authorId, kind: "text", body, publishedAt })).id;
}

function essay(authorId: string, title: string, text: string): string {
  const id = newId();
  const now = Date.now();
  db.insert(schema.posts).values({ id, authorId, kind: "essay", status: "published", body: text.slice(0, 120), createdAt: now, publishedAt: now }).run();
  db.insert(schema.essays)
    .values({ postId: id, slug: `essay-${id}`, title, contentText: text, draftUpdatedAt: now, updatedAt: now })
    .run();
  indexPost(id);
  return id;
}

const ids: Record<string, string> = {};

beforeAll(() => {
  helene = makeUser("helene", { displayName: "Helene Brandt" });
  tariq = makeUser("tariq", { displayName: "Tariq Özdemir" });
  zoe = makeUser("zoe_m", { displayName: "Zoë Müller" });
  admin = makeUser("leitung", { role: "admin" });
  listTopicRefs();

  ids.zweifel = thinkle(helene.id, "Wissen ohne Zweifel ist keines – die Gewissheit ist nur die Müdigkeit des Denkens.");
  ids.freiheit = thinkle(tariq.id, "Freiheit beginnt dort, wo jemand Nein sagen kann, ohne es begründen zu müssen.");
  ids.aesthetik = thinkle(zoe.id, "Die Ästhetik des Zögerns: schön ist, was uns Zeit lässt.");
  ids.essayTitel = essay(helene.id, "Über die Freiheit im Zeitalter der Maschinen", "Ein langer Text über Autonomie, Urteilskraft und das Zögern vor der Entscheidung.");
  ids.essayText = essay(tariq.id, "Was wir der Zukunft schulden", "Darin kommt das Wort Freiheit genau einmal vor, eingebettet in viele andere Wörter über Generationen und Verantwortung.");
});

describe("Suche: Eingabe wird entschärft", () => {
  it("setzt jedes Wort in Anführungszeichen und sucht beim letzten nach dem Wortanfang", () => {
    expect(buildMatchExpression("freiheit zuk")).toBe('"freiheit" "zuk"*');
    expect(buildMatchExpression("  Zweifel  ")).toBe('"Zweifel"*');
  });

  it("liefert nichts bei leerer, zu kurzer oder wortloser Eingabe", () => {
    for (const q of ["", " ", "a", "*", '"', "()", "-", "^", ":", '""""', "* * *"]) {
      expect(buildMatchExpression(q), q).toBeNull();
      expect(searchPosts(q, null).hits, q).toEqual([]);
    }
    expect(buildMatchExpression(undefined)).toBeNull();
    expect(buildMatchExpression(42)).toBeNull();
  });

  it("kürzt auf 100 Zeichen", () => {
    const long = "wort ".repeat(60);
    expect(Array.from(normalizeQuery(long)).length).toBeLessThanOrEqual(100);
    expect(buildMatchExpression(long)!.split(" ").length).toBeLessThanOrEqual(8);
    expect(() => searchPosts("x".repeat(5000), null)).not.toThrow();
  });

  it("nimmt Operatoren, Spaltenfilter und Sonderzeichen ihre Bedeutung", () => {
    const hostile = [
      'freiheit"',
      '"freiheit',
      '"freiheit" OR "zweifel"',
      "freiheit OR zweifel",
      "freiheit AND NOT zweifel",
      "NOT freiheit",
      "NEAR(freiheit zweifel, 5)",
      "NEAR",
      "title:freiheit",
      "author : helene",
      "{title body}: freiheit",
      "-title:freiheit",
      "freiheit*",
      "*freiheit",
      "frei* heit*",
      "^freiheit",
      "(freiheit",
      "freiheit)",
      "freiheit + zweifel",
      "post_id:abc",
      "posts_fts",
      "'; DROP TABLE posts; --",
      "freiheit\u0000zweifel",
      "frei\u0001heit\u0002",
      "\\freiheit\\",
      "💭 freiheit 🧠",
      "自由 freiheit",
      "ｆｒｅｉｈｅｉｔ",
      "frei\u0301heit",
      "a\u0308sthetik",
      "\u202Efreiheit",
      "%_%",
    ];
    for (const q of hostile) {
      expect(() => searchPosts(q, null), q).not.toThrow();
      expect(() => suggest(q, null), q).not.toThrow();
      const match = buildMatchExpression(q);
      if (match !== null) {
        // Außerhalb der Anführungszeichen stehen nur Leerzeichen und der Stern am Ende.
        expect(match.replace(/"[^"]*"/g, ""), q).toMatch(/^ *\*?$/);
        // Der Ausdruck ist für SQLite lesbar.
        expect(() => getSqlite().prepare("SELECT count(*) FROM posts_fts WHERE posts_fts MATCH ?").get(match), q).not.toThrow();
      }
    }
    // Die Tabelle steht noch.
    expect(db.select().from(schema.posts).all().length).toBeGreaterThan(0);
  });

  it("behandelt OR, NOT und NEAR als gewöhnliche Wörter", () => {
    // Als Operator würde „freiheit OR zweifel“ vier Beiträge finden; als Wörter keinen.
    expect(searchPosts("freiheit OR zweifel", null).hits).toEqual([]);
    expect(searchPosts("zweifel NOT freiheit", null).hits).toEqual([]);
    expect(searchPosts("NEAR(freiheit zukunft)", null).hits).toEqual([]);
    // Ein Spaltenfilter schränkt nicht ein: „title“ ist nur ein weiteres Wort.
    expect(searchPosts("title:freiheit", null).hits).toEqual([]);
    expect(searchPosts("body freiheit", null).hits).toEqual([]);
  });
});

describe("Suche: Beiträge", () => {
  it("findet Wörter und Wortanfänge, ohne Rücksicht auf Großschreibung und Akzente", () => {
    expect(searchPosts("Zweifel", null).hits.map((hit) => hit.post.id)).toEqual([ids.zweifel]);
    expect(searchPosts("zwei", null).hits.map((hit) => hit.post.id)).toEqual([ids.zweifel]);
    expect(searchPosts("ZÖGERN", null).hits.map((hit) => hit.post.id).sort()).toEqual([ids.aesthetik, ids.essayTitel].sort());
    expect(searchPosts("asthetik", null).hits.map((hit) => hit.post.id)).toEqual([ids.aesthetik]);
    expect(searchPosts("zogerns", null).hits.map((hit) => hit.post.id)).toEqual([ids.aesthetik]);
  });

  it("verlangt alle Wörter", () => {
    expect(searchPosts("wissen zweifel", null).hits).toHaveLength(1);
    expect(searchPosts("wissen freiheit", null).hits).toHaveLength(0);
  });

  it("ordnet nach Güte: der Treffer im Titel steht vorn", () => {
    const hits = searchPosts("freiheit", null).hits;
    expect(hits.map((hit) => hit.post.id).sort()).toEqual([ids.freiheit, ids.essayTitel, ids.essayText].sort());
    expect(hits[0]!.post.id).toBe(ids.essayTitel);
  });

  it("zieht bei gleicher Güte das Neuere vor", () => {
    const base = Date.now();
    const older = thinkle(helene.id, "Quittenbaum im Garten der Vernunft.", base - 50_000);
    const newer = thinkle(tariq.id, "Quittenbaum im Garten der Vernunft.", base - 10_000);
    // Gleicher Text, aber der Name zählt mit: deshalb nur nach dem Textfeld fragen.
    const hits = searchPosts("quittenbaum", null).hits.map((hit) => hit.post.id);
    expect(hits).toEqual([newer, older]);
  });

  it("liefert Ausschnitte als Abschnitte mit markierten Fundstellen, nie als HTML", () => {
    const [hit] = searchPosts("zweifel", null).hits;
    expect(hit!.title).toBeNull();
    expect(hit!.snippet.filter((segment) => segment.hit).map((segment) => segment.text)).toEqual(["Zweifel"]);
    expect(hit!.snippet.map((segment) => segment.text).join("")).toContain("Wissen ohne Zweifel ist keines");
    for (const segment of hit!.snippet) expect(segment.text).not.toMatch(/[\u0001\u0002]/);

    const essayHit = searchPosts("maschinen", null).hits[0]!;
    expect(essayHit.post.id).toBe(ids.essayTitel);
    expect(essayHit.title!.filter((segment) => segment.hit).map((segment) => segment.text)).toEqual(["Maschinen"]);
    expect(essayHit.title!.map((segment) => segment.text).join("")).toBe("Über die Freiheit im Zeitalter der Maschinen");
  });

  it("gibt Spitzklammern aus Beiträgen unverändert als Text zurück", () => {
    const id = thinkle(helene.id, "Ein <b>fetter</b> Gedanke über <script>alert(1)</script> Sorgfalt.");
    const [hit] = searchPosts("sorgfalt", null).hits;
    expect(hit!.post.id).toBe(id);
    expect(hit!.snippet.map((segment) => segment.text).join("")).toContain("<script>alert(1)</script>");
    expect(hit!.snippet.filter((segment) => segment.hit).map((segment) => segment.text)).toEqual(["Sorgfalt"]);
  });

  it("findet Beiträge über den Namen der Verfasserin", () => {
    const hits = searchPosts("brandt", null).hits.map((hit) => hit.post.author.id);
    expect(hits.length).toBeGreaterThan(0);
    expect(new Set(hits)).toEqual(new Set([helene.id]));
  });

  it("blättert mit Cursor ohne Doppelte", () => {
    for (let index = 0; index < 5; index++) thinkle(zoe.id, `Kiesel Nummer ${index} am Ufer der Sprache.`, Date.now() - index * 1000);
    const first = searchPosts("kiesel", null, { limit: 2 });
    expect(first.hits).toHaveLength(2);
    expect(first.nextCursor).toBe("2");
    const second = searchPosts("kiesel", null, { limit: 2, cursor: first.nextCursor });
    const third = searchPosts("kiesel", null, { limit: 2, cursor: second.nextCursor });
    expect(third.nextCursor).toBeNull();
    const all = [...first.hits, ...second.hits, ...third.hits].map((hit) => hit.post.id);
    expect(new Set(all).size).toBe(5);
    expect(searchPosts("kiesel", null, { cursor: "abc; DROP" }).hits).toHaveLength(5);
  });

  it("zeigt der schauenden Person ihren Bezug zum Beitrag", () => {
    const [hit] = searchPosts("zweifel", helene).hits;
    expect(hit!.post.viewer.isAuthor).toBe(true);
  });
});

describe("Suche: Sichtbarkeit", () => {
  it("zeigt ausgeblendete Beiträge niemandem – auch nicht der Moderation oder der Verfasserin", () => {
    const id = thinkle(tariq.id, "Ein Gedanke über Sternschnuppenstaub.");
    expect(searchPosts("sternschnuppenstaub", null).hits).toHaveLength(1);
    must(hidePost(id, "Test"));
    expect(searchPosts("sternschnuppenstaub", null).hits).toHaveLength(0);
    expect(searchPosts("sternschnuppenstaub", admin).hits).toHaveLength(0);
    expect(searchPosts("sternschnuppenstaub", tariq).hits).toHaveLength(0);
    expect(suggest("sternschnuppenstaub", admin).items).toHaveLength(0);

    // Selbst wenn der Index (durch einen Fehler) noch einen Eintrag hätte, bleibt der Beitrag verborgen.
    getSqlite().prepare("INSERT INTO posts_fts (post_id, title, body, author) VALUES (?, '', 'Sternschnuppenstaub', 'x')").run(id);
    expect(searchPosts("sternschnuppenstaub", admin).hits).toHaveLength(0);
    getSqlite().prepare("DELETE FROM posts_fts WHERE post_id = ?").run(id);

    must(unhidePost(id));
    expect(searchPosts("sternschnuppenstaub", null).hits).toHaveLength(1);
  });

  it("zeigt nichts von gesperrten Konten – weder Beiträge noch das Profil", () => {
    const gesperrt = makeUser("stoerer", { displayName: "Stefan Störer" });
    thinkle(gesperrt.id, "Ein Gedanke über Nebelkrähenlogik.");
    expect(searchPosts("nebelkrähenlogik", null).hits).toHaveLength(1);
    expect(searchPeople("störer", null)).toHaveLength(1);

    // Sperre ohne Pflege des Index: die Abfrage selbst muss filtern.
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, gesperrt.id)).run();
    expect(searchPosts("nebelkrähenlogik", null).hits).toHaveLength(0);
    expect(searchPosts("nebelkrähenlogik", admin).hits).toHaveLength(0);
    expect(searchPosts("störer", null).hits).toHaveLength(0);
    expect(searchPeople("störer", null)).toHaveLength(0);
    expect(searchPeople("stoerer", admin.id)).toHaveLength(0);
    expect(suggest("störer", admin).items).toHaveLength(0);

    reindexPostsOfAuthor(gesperrt.id);
    const left = getSqlite().prepare("SELECT count(*) AS n FROM posts_fts WHERE author LIKE '%stoerer%'").get() as { n: number };
    expect(left.n).toBe(0);
  });

  it("findet keine Entwürfe", () => {
    const id = newId();
    const now = Date.now();
    db.insert(schema.posts).values({ id, authorId: helene.id, kind: "essay", status: "draft", body: "Geheimer Entwurfsgedanke", createdAt: now }).run();
    db.insert(schema.essays).values({ postId: id, title: "Geheimer Entwurfsgedanke", draftUpdatedAt: now, updatedAt: now }).run();
    indexPost(id);
    expect(searchPosts("entwurfsgedanke", helene).hits).toHaveLength(0);
  });
});

/**
 * Der Index kennt die Zeile eines Beitrags nur über `posts_fts_rows` (Beitrag → rowid). Ein Zugriff
 * über `post_id` läse den ganzen Index – bei großem Bestand stand der Server dabei sekundenlang.
 */
describe("Suche: Pflege des Index", () => {
  type Mapping = { postId: string; rowid: number };
  /** Die Zeile des Index, auf die die Zuordnung für diesen Beitrag zeigt (oder nichts). */
  function rowOf(postId: string): { rowid: number; author: string; body: string } | undefined {
    const map = getSqlite().prepare("SELECT fts_rowid AS rowid FROM posts_fts_rows WHERE post_id = ?").get(postId) as { rowid: number } | undefined;
    if (!map) return undefined;
    const row = getSqlite().prepare("SELECT rowid, post_id AS postId, author, body FROM posts_fts WHERE rowid = ?").get(map.rowid) as
      | { rowid: number; postId: string; author: string; body: string }
      | undefined;
    expect(row?.postId, "die Zuordnung zeigt auf die Zeile dieses Beitrags").toBe(postId);
    return row;
  }
  const profile = (displayName: string, bio = "") => ({ displayName, tagline: "", bio, website: "" });

  it("führt für jede Zeile des Index genau eine Zuordnung – und umgekehrt", () => {
    const sqlite = getSqlite();
    const rows = sqlite.prepare("SELECT post_id AS postId, rowid FROM posts_fts ORDER BY rowid").all() as Mapping[];
    const maps = sqlite.prepare("SELECT post_id AS postId, fts_rowid AS rowid FROM posts_fts_rows ORDER BY fts_rowid").all() as Mapping[];
    expect(rows.length).toBeGreaterThan(4);
    expect(maps).toEqual(rows);
    expect(new Set(rows.map((row) => row.postId)).size).toBe(rows.length);
  });

  it("ersetzt beim erneuten Eintragen die alte Zeile, statt eine zweite anzulegen", () => {
    const id = thinkle(helene.id, "Ein Gedanke über Quittenkompottlogik.");
    indexPost(id);
    indexPost(id);
    expect(rowOf(id)?.body).toContain("Quittenkompottlogik");
    const total = getSqlite().prepare("SELECT count(*) AS n FROM posts_fts WHERE posts_fts MATCH ?").get("quittenkompottlogik") as { n: number };
    expect(total.n).toBe(1);
    expect(searchPosts("quittenkompottlogik", null).hits).toHaveLength(1);
  });

  it("nimmt mit dem Beitrag auch Zeile und Zuordnung heraus (Ausblenden, Löschen)", async () => {
    const hidden = thinkle(tariq.id, "Ein Gedanke über Wacholderdrosselzeit.");
    const deleted = thinkle(tariq.id, "Ein Gedanke über Wacholderdrosselraum.");
    must(hidePost(hidden, "Test"));
    must(await deletePost(deleted, tariq));
    expect(rowOf(hidden)).toBeUndefined();
    expect(rowOf(deleted)).toBeUndefined();
    const left = getSqlite().prepare("SELECT count(*) AS n FROM posts_fts WHERE posts_fts MATCH ?").get("wacholderdrosselzeit OR wacholderdrosselraum") as { n: number };
    expect(left.n).toBe(0);
    must(unhidePost(hidden));
    expect(rowOf(hidden)?.body).toContain("Wacholderdrosselzeit");
  });

  it("trägt beim Speichern des Profils nur neu ein, wenn sich der Anzeigename geändert hat", () => {
    const mira = makeUser("mira", { displayName: "Mira Lindqvist" });
    const first = thinkle(mira.id, "Ein Gedanke über Brombeerheckenpolitik.");
    const second = thinkle(mira.id, "Noch ein Gedanke über Brombeerheckenpolitik.");
    const before = [rowOf(first)!.rowid, rowOf(second)!.rowid];

    // Nur die Biografie: Der Index bleibt, wie er ist – dieselben Zeilen, nichts gelöscht, nichts eingetragen.
    updateProfile(mira.id, profile("Mira Lindqvist", "Schreibt über Hecken."));
    expect([rowOf(first)!.rowid, rowOf(second)!.rowid]).toEqual(before);

    // Neuer Name: Die Beiträge sind unter dem neuen zu finden und unter dem alten nicht mehr.
    updateProfile(mira.id, profile("Mira Sandström", "Schreibt über Hecken."));
    expect(rowOf(first)!.author).toBe("Mira Sandström mira");
    expect(rowOf(first)!.rowid).not.toBe(before[0]);
    expect(searchPosts("sandström", null).hits.map((hit) => hit.post.id).sort()).toEqual([first, second].sort());
    expect(searchPosts("lindqvist", null).hits).toHaveLength(0);
    const rows = getSqlite().prepare("SELECT count(*) AS n FROM posts_fts WHERE posts_fts MATCH ?").get("brombeerheckenpolitik") as { n: number };
    expect(rows.n).toBe(2);
  });

  it("lässt den Index beim Sperren und Entsperren in Ruhe – die Abfrage filtert", () => {
    const stur = makeUser("sturkopf", { displayName: "Stefan Sturkopf" });
    const id = thinkle(stur.id, "Ein Gedanke über Haselmausdiplomatie.");
    // Ein späterer Beitrag: Würde der erste neu eingetragen, bekäme er eine neue Zeile hinter diesem.
    thinkle(helene.id, "Helene schreibt danach etwas anderes.");
    const before = rowOf(id)!.rowid;

    must(suspendAccount(stur.id, admin.id));
    expect(rowOf(id)?.rowid, "die Sperre schreibt nichts in den Index").toBe(before);
    expect(searchPosts("haselmausdiplomatie", null).hits).toHaveLength(0);
    expect(searchPosts("haselmausdiplomatie", admin).hits).toHaveLength(0);

    must(reinstateAccount(stur.id, admin.id));
    expect(rowOf(id)?.rowid, "das Entsperren ebenso wenig").toBe(before);
    expect(searchPosts("haselmausdiplomatie", null).hits).toHaveLength(1);
  });

  it("trägt beim Entsperren nach, was während der Sperre aus dem Index gefallen ist", () => {
    const stur = makeUser("querkopf", { displayName: "Quirin Querkopf" });
    const kept = thinkle(stur.id, "Ein Gedanke über Zaunkönigrecht.");
    const dropped = thinkle(stur.id, "Noch ein Gedanke über Zaunkönigrecht.");
    must(hidePost(dropped, "Test"));
    must(suspendAccount(stur.id, admin.id));
    // Die Moderation stellt den Beitrag wieder her, während das Konto gesperrt ist: Er bleibt aus dem Index.
    must(unhidePost(dropped));
    expect(rowOf(dropped)).toBeUndefined();
    // So sah der Index nach einer Sperre früher aus: alle Beiträge des Kontos entfernt.
    reindexPostsOfAuthor(stur.id);
    expect(rowOf(kept)).toBeUndefined();

    must(reinstateAccount(stur.id, admin.id));
    expect(searchPosts("zaunkönigrecht", null).hits.map((hit) => hit.post.id).sort()).toEqual([kept, dropped].sort());
    expect(searchPosts("querkopf", null).hits).toHaveLength(2);
  });

  it("entfernt mit einem Konto dessen Zeilen und Zuordnungen – und nur die", async () => {
    const fort = makeUser("fortgeher", { displayName: "Fritz Fortgeher" });
    const own = [thinkle(fort.id, "Ein Gedanke über Moorfroschmusik."), thinkle(fort.id, "Noch ein Gedanke über Moorfroschmusik.")];
    const other = thinkle(helene.id, "Helene antwortet auf die Moorfroschmusik.");
    const totalBefore = (getSqlite().prepare("SELECT count(*) AS n FROM posts_fts").get() as { n: number }).n;

    await deleteAccount(fort.id);
    const sqlite = getSqlite();
    expect((sqlite.prepare("SELECT count(*) AS n FROM posts_fts").get() as { n: number }).n).toBe(totalBefore - 2);
    expect((sqlite.prepare("SELECT count(*) AS n FROM posts_fts_rows WHERE post_id IN (?, ?)").get(...own) as { n: number }).n).toBe(0);
    expect((sqlite.prepare("SELECT count(*) AS n FROM posts_fts WHERE posts_fts MATCH ?").get("moorfroschmusik") as { n: number }).n).toBe(1);
    expect(rowOf(other)?.body).toContain("Helene antwortet");
  });

  it("legt die Zuordnung für eine ältere Datenbank einmalig an und füllt sie aus dem Index", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "thinkle-index-"));
    try {
      const file = path.join(dir, "thinkle.db");
      // Eine Datenbank im Stand von vorher: Zeilen im Index, aber keine Zuordnung.
      const old = openDatabase(file).sqlite;
      const insert = old.prepare("INSERT INTO posts_fts (post_id, title, body, author) VALUES (?, '', ?, 'x')");
      const rowids = ["alpha1", "beta22", "gamma3"].map((id) => [id, Number(insert.run(id, `Text ${id}`).lastInsertRowid)] as const);
      old.exec("DROP TABLE posts_fts_rows");
      old.close();

      const opened = openDatabase(file).sqlite;
      const maps = opened.prepare("SELECT post_id AS postId, fts_rowid AS rowid FROM posts_fts_rows ORDER BY fts_rowid").all() as Mapping[];
      expect(maps).toEqual(rowids.map(([postId, rowid]) => ({ postId, rowid })));
      // Beim nächsten Öffnen geschieht nichts mehr: Was die Zuordnung inzwischen nicht kennt, bleibt ihr fremd.
      opened.prepare("DELETE FROM posts_fts_rows WHERE post_id = 'beta22'").run();
      opened.close();
      const again = openDatabase(file).sqlite;
      expect((again.prepare("SELECT count(*) AS n FROM posts_fts_rows").get() as { n: number }).n).toBe(2);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Suche: Themen und Köpfe", () => {
  it("vergleicht ohne Akzente und kennt die deutsche Umschrift", () => {
    expect(foldText("Ästhetik & Straße")).toBe("asthetik strasse");
    expect(nameRank("Zoë Müller", "zoe")).toBe(1);
    expect(nameRank("Zoë Müller", "mueller")).toBe(2);
    expect(nameRank("Zoë Müller", "muller")).toBe(2);
    expect(nameRank("Zoë Müller", "ull")).toBe(3);
    expect(nameRank("Zoë Müller", "zoe muller")).toBe(0);
    expect(nameRank("Zoë Müller", "xyz")).toBeNull();
  });

  it("findet Themen nach Name und Kurzform, Wortanfänge zuerst", () => {
    expect(searchTopics("ästh")[0]!.slug).toBe("aesthetik");
    expect(searchTopics("asthetik")[0]!.slug).toBe("aesthetik");
    expect(searchTopics("AESTH")[0]!.slug).toBe("aesthetik");
    expect(searchTopics("ki").map((topic) => topic.slug)).toContain("technik-ki");
    const zeit = searchTopics("zeit").map((topic) => topic.slug);
    expect(zeit[0]).toBe("zeit");
    expect(searchTopics("z")).toEqual([]);
    expect(searchTopics("gibtesnicht")).toEqual([]);
    expect(searchTopics("%")).toEqual([]);
  });

  it("findet Köpfe nach Anzeigename und Benutzername, Wortanfänge zuerst", () => {
    expect(searchPeople("helene", null).map((person) => person.username)).toEqual(["helene"]);
    expect(searchPeople("@helene", null).map((person) => person.username)).toEqual(["helene"]);
    expect(searchPeople("ozdemir", null).map((person) => person.username)).toEqual(["tariq"]);
    expect(searchPeople("Özd", null).map((person) => person.username)).toEqual(["tariq"]);
    expect(searchPeople("zoe", null).map((person) => person.username)).toEqual(["zoe_m"]);
    expect(searchPeople("mueller", null).map((person) => person.username)).toEqual(["zoe_m"]);
    expect(searchPeople("h", null)).toEqual([]);
    expect(searchPeople("%", null)).toEqual([]);
    expect(searchPeople("_", null)).toEqual([]);

    makeUser("brandstifter", { displayName: "Karl Feuer" });
    makeUser("hildebrand", { displayName: "Ute Hildebrand" });
    // „brand“: Anfang des Benutzernamens bzw. eines Wortes vor dem Vorkommen mitten im Wort.
    const order = searchPeople("brand", null).map((person) => person.username);
    expect(order.slice(0, 2).sort()).toEqual(["brandstifter", "helene"]);
    expect(order[2]).toBe("hildebrand");
  });

  it("zeigt, wem die schauende Person folgt", () => {
    must(setFollow(tariq.id, helene.id, true));
    const [person] = searchPeople("helene", tariq.id);
    expect(person).toMatchObject({ viewerFollows: true, isSelf: false, followerCount: 1 });
    expect(searchPeople("tariq", tariq.id)[0]!.isSelf).toBe(true);
  });

  it("mischt Vorschläge: Themen, Köpfe, Beiträge", () => {
    const result = suggest("frei", null);
    expect(result.query).toBe("frei");
    const types = result.items.map((item) => item.type);
    expect(types).toContain("topic");
    expect(types).toContain("post");
    expect(result.items.length).toBeLessThanOrEqual(10);
    const topic = result.items.find((item) => item.type === "topic")!;
    expect(topic).toMatchObject({ label: "Freiheit", href: "/themen/freiheit" });
    const post = result.items.find((item) => item.type === "post" && item.id === ids.essayTitel)!;
    expect(post).toMatchObject({ label: "Über die Freiheit im Zeitalter der Maschinen", detail: "Helene Brandt", href: `/essay/essay-${ids.essayTitel}` });

    const people = suggest("helene", null).items.filter((item) => item.type === "person");
    expect(people[0]).toMatchObject({ label: "Helene Brandt", detail: "@helene", href: "/koepfe/helene" });
    expect(suggest("", null).items).toEqual([]);
    expect(suggest("x", null).items).toEqual([]);
  });

  it("kennzeichnet in den Vorschlägen KI-Beiträge und Beispielprofile", () => {
    const ada = makeUser("adasommerfeld", { displayName: "Ada Sommerfeld", isDemo: true });
    const demoPost = thinkle(ada.id, "Sternwartenlicht ist älter als jede Meinung darüber.");
    db.update(schema.posts).set({ isDemo: true }).where(eq(schema.posts.id, demoPost)).run();
    const machine = must(createThinkle({ authorId: tariq.id, kind: "text", body: "Die Ausgangsthese zum Sternwartenlicht nimmt zu viel an.", replyToId: demoPost, agentRole: "gegenrede" })).id;

    const items = suggest("sternwartenlicht", null).items;
    expect(items.find((item) => item.id === machine)).toMatchObject({ type: "post", agentRole: "gegenrede", isDemo: false, detail: "KI-Agent · freigegeben von Tariq Özdemir" });
    expect(items.find((item) => item.id === demoPost)).toMatchObject({ type: "post", agentRole: null, isDemo: true, detail: "Ada Sommerfeld" });

    const people = suggest("sommerfeld", null).items.filter((item) => item.type === "person");
    expect(people).toMatchObject([{ label: "Ada Sommerfeld", isDemo: true }]);
    expect(suggest("helene", null).items.find((item) => item.type === "person")).toMatchObject({ isDemo: false });
  });
});
