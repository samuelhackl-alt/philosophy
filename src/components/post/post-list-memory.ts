import type { PostPage, PostView } from "@/server/posts/types";

/**
 * Gedächtnis der Listen (<PostList>): Wer „Mehr laden“ benutzt, einen Beitrag öffnet und
 * zurückgeht, findet die Liste so lang wie zuvor – und damit auch die Stelle, an der er war
 * (der Browser stellt die Position nur wieder her, wenn die Seite beim ersten Zeichnen schon so
 * hoch ist). Next.js hängt die Seite beim Zurückgehen neu ein; was nur im Zustand der Liste lag,
 * wäre dann fort.
 *
 * Das Gedächtnis lebt im Arbeitsspeicher der geöffneten Seite: kein Cookie, kein Speicher des
 * Browsers, nach dem Neuladen ist es leer (das HTML vom Server und der erste Stand im Browser
 * stimmen deshalb immer überein). Es gilt nur, solange die erste Seite vom Server noch mit
 * denselben Beiträgen beginnt; sonst – neuer Beitrag, etwas gelöscht, anderer Reiter – zeigt
 * die Liste wie bisher die frische erste Seite. Zusammengeführt wird nichts.
 */
type Remembered = { posts: PostView[]; cursor: string | null; at: number };

/** So viele Listen bleiben gemerkt (Reiter des Denkraums, ein Thema, ein Profil, die Bibliothek). */
const MAX_LISTS = 6;
/** Älteres wird nicht mehr gezeigt: Zahlen und Sichtbarkeit der Beiträge könnten überholt sein. */
const MAX_AGE_MS = 30 * 60_000;

const lists = new Map<string, Remembered>();

/** Merkt sich, was eine Liste gerade zeigt. `key` ist ihre Adresse (`pageHref`). */
export function rememberPosts(key: string, posts: PostView[], cursor: string | null, now = Date.now()): void {
  // Auf dem Server gäbe es ein Gedächtnis für alle zugleich – dort wird nichts gemerkt.
  if (typeof window === "undefined") return;
  // Dieselbe Liste noch einmal (nach der Rückkehr neu eingehängt): die Frist läuft weiter, sie
  // beginnt nur mit neu Geladenem von vorn. Sonst bliebe Nachgeladenes beliebig lange stehen.
  const previous = lists.get(key);
  const last = posts.length - 1;
  const unchanged = previous !== undefined && previous.posts.length === posts.length && previous.cursor === cursor && previous.posts[last]?.id === posts[last]?.id;
  lists.delete(key);
  lists.set(key, { posts, cursor, at: unchanged ? previous.at : now });
  for (const oldest of lists.keys()) {
    if (lists.size <= MAX_LISTS) break;
    lists.delete(oldest);
  }
}

/**
 * Was die Liste zuletzt zeigte – wenn es mehr war als die erste Seite und diese noch genauso
 * beginnt. Die erste Seite kommt frisch vom Server, nur das Nachgeladene aus dem Gedächtnis.
 */
export function recallPosts(key: string, first: PostPage, now = Date.now()): PostPage | null {
  const known = lists.get(key);
  if (!known || now - known.at > MAX_AGE_MS) return null;
  if (first.posts.length === 0 || known.posts.length <= first.posts.length) return null;
  if (!first.posts.every((post, index) => known.posts[index]?.id === post.id)) return null;
  return { posts: [...first.posts, ...known.posts.slice(first.posts.length)], nextCursor: known.cursor };
}

/**
 * Beiträge, die in dieser geöffneten Seite gelöscht wurden. Eine Liste, die Nachgeladenes behält
 * (`keepLoadedPosts`), erfährt sonst nicht, dass eine Karte aus einer späteren Seite fort ist: Der
 * Server liefert nach dem Löschen nur die erste Seite neu.
 */
const removed = new Set<string>();

/** Nach dem Löschen eines Beitrags: Er steht in keiner gemerkten und keiner behaltenen Liste mehr. */
export function forgetPost(id: string): void {
  if (typeof window === "undefined") return;
  removed.add(id);
  for (const [key, list] of lists) {
    if (list.posts.some((post) => post.id === id)) lists.set(key, { ...list, posts: list.posts.filter((post) => post.id !== id) });
  }
}

/**
 * Für Listen, die am Ende wachsen (Antworten im Verlauf): Kommt die erste Seite neu vom Server –
 * jemand hat geantwortet, etwas wurde gelöscht – und beginnt die Liste noch genauso, bleibt
 * Nachgeladenes stehen. Die erste Seite kommt frisch vom Server, der Rest aus dem, was zu sehen war
 * (ohne hier Gelöschtes). `null`: nichts zu behalten, die frische Seite gilt.
 */
export function keepLoadedPosts(shown: PostView[], first: PostPage): PostView[] | null {
  const still = shown.filter((post) => !removed.has(post.id));
  if (first.posts.length === 0 || still.length <= first.posts.length) return null;
  if (!first.posts.every((post, index) => still[index]?.id === post.id)) return null;
  return [...first.posts, ...still.slice(first.posts.length)];
}

/**
 * Leert das Gedächtnis – beim Wechsel des Kontos: die Karten tragen, was die vorige Person
 * gesehen hat (eigene Resonanz, Bibliothek, „dein Beitrag“).
 */
export function forgetAllPosts(): void {
  lists.clear();
  removed.clear();
}
