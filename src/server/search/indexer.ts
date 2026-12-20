import "server-only";

import { getSqlite } from "@/db";

/**
 * Pflege des Suchindex (posts_fts). Im Index stehen nur veröffentlichte Beiträge.
 * Aufgerufen wird `indexPost` nach jedem Veröffentlichen, Ändern, Ausblenden oder Löschen:
 * die Funktion liest den aktuellen Stand und trägt ihn ein oder entfernt ihn.
 */
export function indexPost(postId: string): void {
  const sqlite = getSqlite();
  sqlite.prepare("DELETE FROM posts_fts WHERE post_id = ?").run(postId);
  const row = sqlite
    .prepare(
      `SELECT p.id, p.kind, p.body, u.display_name AS author, u.username, e.title, e.subtitle, e.content_text
         FROM posts p
         JOIN users u ON u.id = p.author_id
         LEFT JOIN essays e ON e.post_id = p.id
        WHERE p.id = ? AND p.status = 'published' AND u.status = 'active'`,
    )
    .get(postId) as
    | { id: string; kind: string; body: string; author: string; username: string; title: string | null; subtitle: string | null; content_text: string | null }
    | undefined;
  if (!row) return;
  const title = row.kind === "essay" ? [row.title, row.subtitle].filter(Boolean).join(" – ") : "";
  const body = row.kind === "essay" ? (row.content_text ?? "") : row.body;
  sqlite
    .prepare("INSERT INTO posts_fts (post_id, title, body, author) VALUES (?, ?, ?, ?)")
    .run(row.id, title, body, `${row.author} ${row.username}`);
}

export function unindexPost(postId: string): void {
  getSqlite().prepare("DELETE FROM posts_fts WHERE post_id = ?").run(postId);
}

/** Baut den Index vollständig neu auf (nach dem Einspielen von Beispielinhalten oder zur Reparatur). */
export function reindexAllPosts(): number {
  const sqlite = getSqlite();
  const ids = sqlite.prepare("SELECT id FROM posts WHERE status = 'published'").all() as Array<{ id: string }>;
  sqlite.prepare("DELETE FROM posts_fts").run();
  for (const { id } of ids) indexPost(id);
  return ids.length;
}

/** Nach einer Namensänderung: alle Beiträge eines Mitglieds neu eintragen. */
export function reindexPostsOfAuthor(userId: string): void {
  const sqlite = getSqlite();
  const ids = sqlite.prepare("SELECT id FROM posts WHERE author_id = ?").all(userId) as Array<{ id: string }>;
  for (const { id } of ids) indexPost(id);
}
