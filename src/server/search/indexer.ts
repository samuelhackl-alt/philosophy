import "server-only";

import type { Statement } from "better-sqlite3";

import { getSqlite } from "@/db";
import type { Sqlite } from "@/db/client";
import { forgetShared } from "@/server/shared-memory";

/**
 * Pflege des Suchindex (posts_fts). Im Index stehen nur veröffentlichte Beiträge.
 * Aufgerufen wird `indexPost` nach jedem Veröffentlichen, Ändern, Ausblenden oder Löschen:
 * die Funktion liest den aktuellen Stand und trägt ihn ein oder entfernt ihn.
 *
 * Die Zeile eines Beitrags wird nie über `post_id` gesucht: Die Spalte hat im Index keinen
 * Schlüssel, jeder Zugriff darüber liest den ganzen Index (bei 200.000 Beiträgen rund 70 ms – je
 * Beitrag). Welche Zeile zu welchem Beitrag gehört, steht in `posts_fts_rows` (Beitrag → rowid);
 * alles hier geht über diese Tabelle. Beide ändern sich immer zusammen in einer Transaktion.
 *
 * Wer öffentlich sichtbare Beiträge ändert, ändert auch, was das kurze Gedächtnis des Servers
 * gemerkt hat (Zahlen der Themen, Rangfolgen, Essay der Woche): Jede Funktion hier leert es mit.
 */
type Statements = Record<"findRow" | "deleteRow" | "forgetRow" | "readPost" | "insertRow" | "rememberRow", Statement<unknown[]>>;

/** Die vorbereiteten Anweisungen je Verbindung – beim Neueintragen vieler Beiträge zählt das. */
const prepared = new WeakMap<Sqlite, Statements>();

function statements(sqlite: Sqlite): Statements {
  let known = prepared.get(sqlite);
  if (!known) {
    known = {
      findRow: sqlite.prepare("SELECT fts_rowid AS rowid FROM posts_fts_rows WHERE post_id = ?"),
      // `post_id` steht nur zur Sicherheit dabei: Zeigt die Zuordnung einmal auf eine fremde Zeile, bleibt die stehen.
      deleteRow: sqlite.prepare("DELETE FROM posts_fts WHERE rowid = ? AND post_id = ?"),
      forgetRow: sqlite.prepare("DELETE FROM posts_fts_rows WHERE post_id = ?"),
      readPost: sqlite.prepare(
        `SELECT p.id, p.kind, p.body, u.display_name AS author, u.username, e.title, e.subtitle, e.content_text
           FROM posts p
           JOIN users u ON u.id = p.author_id
           LEFT JOIN essays e ON e.post_id = p.id
          WHERE p.id = ? AND p.status = 'published' AND u.status = 'active'`,
      ),
      insertRow: sqlite.prepare("INSERT INTO posts_fts (post_id, title, body, author) VALUES (?, ?, ?, ?)"),
      rememberRow: sqlite.prepare("INSERT OR REPLACE INTO posts_fts_rows (post_id, fts_rowid) VALUES (?, ?)"),
    };
    prepared.set(sqlite, known);
  }
  return known;
}

type PostRow = { id: string; kind: string; body: string; author: string; username: string; title: string | null; subtitle: string | null; content_text: string | null };

function removeRow(sql: Statements, postId: string): void {
  const known = sql.findRow.get(postId) as { rowid: number | bigint } | undefined;
  if (!known) return;
  sql.deleteRow.run(known.rowid, postId);
  sql.forgetRow.run(postId);
}

/** Entfernt die alte Zeile und trägt den aktuellen Stand ein – sofern der Beitrag öffentlich ist. */
function writeRow(sql: Statements, postId: string): void {
  removeRow(sql, postId);
  const row = sql.readPost.get(postId) as PostRow | undefined;
  if (!row) return;
  const title = row.kind === "essay" ? [row.title, row.subtitle].filter(Boolean).join(" – ") : "";
  const body = row.kind === "essay" ? (row.content_text ?? "") : row.body;
  const added = sql.insertRow.run(row.id, title, body, `${row.author} ${row.username}`);
  sql.rememberRow.run(row.id, added.lastInsertRowid);
}

export function indexPost(postId: string): void {
  const sqlite = getSqlite();
  const sql = statements(sqlite);
  sqlite.transaction(() => writeRow(sql, postId))();
  forgetShared();
}

export function unindexPost(postId: string): void {
  const sqlite = getSqlite();
  const sql = statements(sqlite);
  sqlite.transaction(() => removeRow(sql, postId))();
  forgetShared();
}

/**
 * Nimmt alle Beiträge eines Kontos in zwei Anweisungen aus dem Index – bevor das Konto und mit ihm
 * die Beiträge gelöscht werden (danach wüsste niemand mehr, welche Zeilen ihm gehörten).
 */
export function unindexPostsOfAuthor(userId: string): void {
  const sqlite = getSqlite();
  sqlite.transaction(() => {
    sqlite
      .prepare("DELETE FROM posts_fts WHERE rowid IN (SELECT m.fts_rowid FROM posts_fts_rows m JOIN posts p ON p.id = m.post_id WHERE p.author_id = ?)")
      .run(userId);
    sqlite.prepare("DELETE FROM posts_fts_rows WHERE post_id IN (SELECT id FROM posts WHERE author_id = ?)").run(userId);
  })();
  forgetShared();
}

/** Baut den Index vollständig neu auf (zur Reparatur). */
export function reindexAllPosts(): number {
  const sqlite = getSqlite();
  const sql = statements(sqlite);
  const ids = sqlite.prepare("SELECT id FROM posts WHERE status = 'published'").all() as Array<{ id: string }>;
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM posts_fts").run();
    sqlite.prepare("DELETE FROM posts_fts_rows").run();
    for (const { id } of ids) writeRow(sql, id);
  })();
  forgetShared();
  return ids.length;
}

/**
 * Nach einer Namensänderung: alle Beiträge eines Mitglieds neu eintragen (der Name steht im Index
 * bei jedem Beitrag). Kostet je Beitrag einen Bruchteil einer Millisekunde, unabhängig vom Bestand.
 */
export function reindexPostsOfAuthor(userId: string): void {
  const sqlite = getSqlite();
  const sql = statements(sqlite);
  const ids = sqlite.prepare("SELECT id FROM posts WHERE author_id = ?").all(userId) as Array<{ id: string }>;
  sqlite.transaction(() => {
    for (const { id } of ids) writeRow(sql, id);
  })();
  forgetShared();
}

/**
 * Trägt nach, was von einem Konto im Index fehlt – und nur das. Gebraucht wird es, wenn eine Sperre
 * endet: Was während der Sperre aus dem Index fiel (eine wiederhergestellte Ausblendung; früher
 * räumte auch die Sperre selbst den Index), ist danach wieder zu finden. Fehlt nichts, kostet es
 * einen Blick in die Zuordnung je Beitrag und schreibt nichts.
 */
export function indexMissingPostsOfAuthor(userId: string): number {
  const sqlite = getSqlite();
  const sql = statements(sqlite);
  const ids = sqlite
    .prepare(
      `SELECT p.id FROM posts p
        WHERE p.author_id = ? AND p.status = 'published'
          AND NOT EXISTS (SELECT 1 FROM posts_fts_rows m WHERE m.post_id = p.id)`,
    )
    .all(userId) as Array<{ id: string }>;
  if (ids.length === 0) return 0;
  sqlite.transaction(() => {
    for (const { id } of ids) writeRow(sql, id);
  })();
  return ids.length;
}
