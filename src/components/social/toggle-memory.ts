/**
 * Gedächtnis der Umschalter (Resonanz, Bibliothek, Folgen): was der Server in dieser geöffneten
 * Seite zuletzt bestätigt hat – je Art und Kennung der eigene Stand, die Zahl daneben und der
 * Zeitpunkt.
 *
 * Wozu: Beim Zurückgehen zeigt Next.js die gemerkte Seite, und <PostList> zeigt gemerkte Karten
 * (post-list-memory.ts). Beide tragen den Stand von damals. Wer auf einer Karte Resonanz gab, den
 * Beitrag öffnete und zurückkam, sah wieder „Resonanz geben“, obwohl der Server es längst wusste.
 * Ein Umschalter fragt deshalb zuerst hier: Ist der bestätigte Stand jünger als die Daten, mit
 * denen er gezeichnet wird, gilt der bestätigte.
 *
 * „Jünger“ entscheidet sich am Datenobjekt (der Beitrag, das Profil, das Thema, so wie es vom
 * Server kam): `seenAt` hält fest, wann der Browser es zum ersten Mal sah. Eine gemerkte Seite und
 * eine gemerkte Karte bringen dieselben Objekte wieder mit – sie sind älter als die Bestätigung.
 * Neu geladene Daten sind neue Objekte – sie sind jünger und gelten (der Stand kann inzwischen in
 * einem anderen Tab geändert worden sein). Widersprechen sie dem Gemerkten, lernt das Gedächtnis
 * von ihnen (`learnToggle`), damit eine noch ältere gemerkte Seite nicht das Überholte zeigt.
 *
 * Das Gedächtnis lebt im Arbeitsspeicher der geöffneten Seite: kein Cookie, kein Speicher des
 * Browsers, nach dem Neuladen ist es leer. Es gehört genau einem Konto: Wechselt das Konto, wird
 * es geleert (`forgetAllToggles`, gerufen vom <ComposeProvider> wie für Listen und Entwürfe), und
 * eine Antwort, die erst danach eintrifft, wird nicht mehr gemerkt.
 */

export type ToggleKind = "resonance" | "bookmark" | "follow" | "topic";

/** Ein Stand: an oder aus – und die Zahl daneben, wo es eine gibt (Resonanz, Folgende). */
export type ToggleState = { on: boolean; count?: number };

/** Ein gemerkter Stand. `at`: wann er galt (Millisekunden, je Eintrag und Sichtung streng aufsteigend). */
export type ToggleEntry = { readonly on: boolean; readonly count: number | null; readonly at: number };

/** So viele Stände bleiben gemerkt; darüber fällt der älteste weg. */
const MAX_ENTRIES = 1000;

const entries = new Map<string, ToggleEntry>();
const listeners = new Set<() => void>();
let seen = new WeakMap<object, number>();
let last = 0;
let epoch = 0;

/** Zeitpunkte, die sich nie wiederholen: Was später geschah, trägt immer die größere Zahl. */
function tick(now: number): number {
  last = now > last ? now : last + 1;
  return last;
}

function keyOf(kind: ToggleKind, id: string): string {
  return `${kind}:${id}`;
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function store(key: string, entry: ToggleEntry): void {
  entries.delete(key);
  entries.set(key, entry);
  for (const oldest of entries.keys()) {
    if (entries.size <= MAX_ENTRIES) break;
    entries.delete(oldest);
  }
  notify();
}

/**
 * Wann der Browser dieses Datenobjekt zum ersten Mal sah. Dasselbe Objekt (aus einer gemerkten
 * Seite, einer gemerkten Liste) behält seinen Zeitpunkt; ein neu geladenes bekommt einen neuen.
 */
export function seenAt(source: object, now = Date.now()): number {
  // Auf dem Server gäbe es ein Gedächtnis für alle zugleich – dort wird nichts gemerkt.
  if (typeof window === "undefined") return 0;
  let at = seen.get(source);
  if (at === undefined) {
    at = tick(now);
    seen.set(source, at);
  }
  return at;
}

/** Für die Antwort einer Action: gilt das Gedächtnis noch dem Konto, das gefragt hat? */
export function toggleEpoch(): number {
  return epoch;
}

/**
 * Der Server hat einen Stand bestätigt. `asked`: der Wert von `toggleEpoch()` vor der Anfrage –
 * wurde das Gedächtnis inzwischen geleert (anderes Konto), wird nichts gemerkt.
 */
export function rememberToggle(kind: ToggleKind, id: string, state: ToggleState, asked = epoch, now = Date.now()): void {
  if (typeof window === "undefined" || asked !== epoch) return;
  store(keyOf(kind, id), { on: state.on, count: state.count ?? null, at: tick(now) });
}

/** Der gemerkte Stand, gleich wie alt – für `useSyncExternalStore`. Ob er gilt, sagt `knownToggle`. */
export function readToggle(kind: ToggleKind, id: string): ToggleEntry | null {
  return entries.get(keyOf(kind, id)) ?? null;
}

/** Der gemerkte Stand, wenn er jünger ist als die Daten vom Zeitpunkt `age` (`seenAt`); sonst `null`. */
export function knownToggle(kind: ToggleKind, id: string, age: number): ToggleEntry | null {
  const entry = readToggle(kind, id);
  return entry && entry.at > age ? entry : null;
}

/**
 * Daten vom Zeitpunkt `age` sagen etwas anderes als das (ältere) Gemerkte: Dann gilt ab jetzt,
 * was sie sagen – der Stand wurde woanders geändert (anderer Tab, anderes Gerät, andere Menschen
 * bei der Zahl). Ohne gemerkten Stand geschieht nichts; das Gedächtnis sammelt keine Seiten ein.
 *
 * Bringen die Daten keine Zahl mit (der Knopf in einer Zeile kennt nur an oder aus), geht die
 * gemerkte Zahl um die eigene Stimme mit.
 */
export function learnToggle(kind: ToggleKind, id: string, age: number, state: ToggleState): void {
  if (typeof window === "undefined") return;
  const entry = readToggle(kind, id);
  if (!entry || age <= entry.at) return;
  if (entry.on === state.on && (state.count === undefined || state.count === entry.count)) return;
  const count = state.count ?? (entry.count === null ? null : Math.max(0, entry.count + (state.on ? 1 : -1)));
  store(keyOf(kind, id), { on: state.on, count, at: age });
}

/** Meldet sich, wenn sich ein gemerkter Stand ändert. Die Rückgabe beendet das. */
export function subscribeToggles(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Leert das Gedächtnis – beim Wechsel des Kontos. Die Umschalter erfahren es einen Augenblick
 * später: Der Aufruf kommt mitten aus dem Zeichnen, und dabei darf nichts anderes neu gezeichnet werden.
 */
export function forgetAllToggles(): void {
  epoch += 1;
  seen = new WeakMap();
  if (entries.size === 0) return;
  entries.clear();
  queueMicrotask(notify);
}
