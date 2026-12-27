import { getSqlite } from "@/db";

/**
 * Der ganze Inhalt der Testdatenbank, Tabelle für Tabelle – für die Aussage „hat nichts verändert“:
 *
 *   const before = databaseSnapshot();
 *   await deletePostAction(postId);          // als Gast
 *   expect(databaseSnapshot()).toEqual(before);
 *
 * Dabei sind alle Tabellen des Schemas, der Suchindex (`posts_fts`) und seine Zuordnung
 * (`posts_fts_rows`); nicht dabei sind die inneren Tabellen von SQLite und der Volltextsuche.
 */
export function databaseSnapshot(): Record<string, unknown[]> {
  const sqlite = getSqlite();
  const names = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>)
    .map((row) => row.name)
    .filter((name) => !name.startsWith("sqlite_") && !name.startsWith("__drizzle") && (!name.startsWith("posts_fts_") || name === "posts_fts_rows"));
  const snapshot: Record<string, unknown[]> = {};
  for (const name of names) {
    const columns = name === "posts_fts" ? "rowid, *" : "*";
    snapshot[name] = sqlite.prepare(`SELECT ${columns} FROM "${name}" ORDER BY 1, 2`).all();
  }
  return snapshot;
}

/** Zeilen je Tabelle, in denen irgendeine Spalte genau diesen Wert hat (z. B. die Kennung eines gelöschten Kontos). */
export function rowsMentioning(value: string): Record<string, number> {
  const found: Record<string, number> = {};
  for (const [table, rows] of Object.entries(databaseSnapshot())) {
    const count = rows.filter((row) => Object.values(row as Record<string, unknown>).some((cell) => cell === value)).length;
    if (count > 0) found[table] = count;
  }
  return found;
}
