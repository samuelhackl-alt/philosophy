/**
 * Reine Regeln für die Themenseiten: Adressen lesen und bauen, Reihenfolge der Themen.
 * Läuft auf dem Server und im Browser, ohne Datenbank – darum einzeln testbar.
 */

export type Query = Record<string, string | string[] | undefined>;

/** Der erste Wert eines Suchparameters (`?a=1&a=2` liefert ein Feld). */
export function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export type TopicSort = "neu" | "resonanz";

export const TOPIC_SORTS: TopicSort[] = ["neu", "resonanz"];
export const TOPIC_SORT_LABELS: Record<TopicSort, string> = { neu: "Neu", resonanz: "Resonanz" };

/** `?sort=` einer Themenseite; alles Unbekannte ist „Neu“. */
export function parseTopicSort(value: string | undefined): TopicSort {
  return value === "resonanz" ? "resonanz" : "neu";
}

/** Adresse einer Themenseite; „Neu“ ist der Standard und steht nicht in der Adresse. */
export function topicHref(slug: string, sort: TopicSort = "neu"): string {
  const base = `/themen/${encodeURIComponent(slug)}`;
  return sort === "neu" ? base : `${base}?sort=${sort}`;
}

/**
 * Cursor aus `?vor=`: nur die Formen, die die Listen selbst ausgeben – nach Zeit
 * „<Zeitpunkt>_<Kennung>“, nach Resonanz „<Resonanz>_<Zeitpunkt>_<Kennung>“. Eine bloße Zahl
 * (die frühere Form für Resonanz, noch in alten Links) bleibt erlaubt; die Liste beginnt damit
 * von vorn. Alles andere zählt als „von vorn“.
 */
export function parseCursor(value: string | undefined): string | null {
  if (!value) return null;
  return /^((\d{1,9}_)?\d{1,16}_[a-z0-9]{6,40}|\d{1,6})$/.test(value) ? value : null;
}

/** Gefolgte Themen zuerst; innerhalb beider Gruppen bleibt die kuratierte Reihenfolge. */
export function splitByFollow<T extends { viewerFollows: boolean }>(topics: T[]): { followed: T[]; others: T[] } {
  return { followed: topics.filter((topic) => topic.viewerFollows), others: topics.filter((topic) => !topic.viewerFollows) };
}

/**
 * Zahl der Folgenden, nachdem die schauende Person umgeschaltet hat: der Server hat die Zahl
 * mit dem Stand `initialFollowing` geliefert.
 */
export function adjustedCount(serverCount: number, initialFollowing: boolean, following: boolean): number {
  if (initialFollowing === following) return serverCount;
  return Math.max(0, serverCount + (following ? 1 : -1));
}
