/**
 * Der Verlaufseintrag des Blatts – ohne Oberfläche, damit er sich für sich prüfen lässt
 * (tests/unit/compose.test.ts).
 *
 * Solange der Composer als Blatt offen ist, gehört ihm ein eigener Eintrag im Verlauf des
 * Browsers, mit derselben Adresse wie die Seite darunter. „Zurück“ (am iPhone: vom Rand wischen)
 * trifft dann das Blatt und nicht die Seite. Die Regeln:
 *
 * - Öffnen legt höchstens einen Eintrag an. Steht der Browser schon auf einem alten Eintrag des
 *   Blatts (nach „Vorwärts“), wird der weiterbenutzt.
 * - Schließen nimmt den Eintrag wieder heraus (`history.back()`) – aber nur, wenn er noch oben
 *   liegt. Hat die Seite inzwischen gewechselt, bleibt der Verlauf, wie er ist: lieber ein Eintrag
 *   zu viel als eine Seite zu weit zurück. Vorher bekommt der Eintrag seine Marke wieder (eine
 *   Server Action überschreibt den Zustand des Eintrags, auf dem sie endet): Nur an ihr erkennt das
 *   nächste Öffnen nach „Vorwärts“ den alten Eintrag, statt einen zweiten darüberzulegen.
 * - Wurde die Seite bei offenem Blatt neu geladen, steht der Browser auf dem Eintrag eines Blatts,
 *   das es nicht mehr gibt: `leaveStale()` geht beim Einhängen einmal still zurück – sonst bliebe
 *   das nächste „Zurück“ der Person ohne Wirkung.
 * - Geht die Person selbst zurück, entscheidet die Oberfläche: schließen – oder offen bleiben
 *   (Aufnahme) und mit `restore()` auf den Eintrag zurückkehren. Das geschieht mit
 *   `history.forward()`, nicht mit einem neuen Eintrag: Einträge, die ohne Zutun der Person
 *   entstehen, überspringen Browser beim nächsten „Zurück“.
 *
 * `back()` und `forward()` wirken erst später; bis ihr popstate da ist, gilt der Verlauf als
 * unruhig und nichts Neues wird angelegt. Bleibt es länger aus als `settleMs`, geht es ohne es
 * weiter; kommt es danach doch noch (ein voll ausgelasteter Rechner), zählt es als der eigene
 * Schritt, der es ist – nicht als „Zurück“ der Person.
 */

/** Unter diesem Namen steht im Zustand eines Verlaufseintrags, dass er dem Blatt gehört. */
export const SHEET_MARK = "thinkleSheet";

/** Was das Blatt vom Verlauf des Browsers braucht – im Test eine Attrappe. */
export type HistoryPort = {
  /** Anzahl der Einträge (`history.length`) */
  length(): number;
  /** Zustand des aktuellen Eintrags (`history.state`) */
  state(): unknown;
  /** aktuelle Adresse */
  href(): string;
  /** neuer Eintrag mit derselben Adresse (`history.pushState(state, "")`) */
  push(state: Record<string, unknown>): void;
  /** neuer Zustand für den aktuellen Eintrag, die Adresse bleibt (`history.replaceState(state, "")`) */
  replace(state: Record<string, unknown>): void;
  back(): void;
  forward(): void;
};

/**
 * Was ein popstate für das Blatt bedeutet:
 * "own" – ein eigener Schritt (Schließen, Wiederherstellen): nichts zu tun ·
 * "left" – die Person ist vom Eintrag des Blatts auf die Seite darunter zurückgegangen ·
 * "gone" – sie ist auf einer anderen Adresse gelandet: das Blatt kann nur noch zugehen ·
 * "other" – betrifft das Blatt nicht.
 */
export type SheetPop = "own" | "left" | "gone" | "other";

export type SheetHistory = {
  /** Das Blatt ist offen: es braucht seinen Eintrag. */
  claim(): void;
  /** Das Blatt ist zu: den Eintrag herausnehmen, wenn er noch oben liegt. `then` läuft, sobald der Verlauf wieder ruhig ist. */
  release(then?: () => void): void;
  /** Nach "left": das Blatt bleibt offen – zurück auf seinen Eintrag. */
  restore(): void;
  /** Bei jedem popstate aufrufen. */
  popped(): SheetPop;
  /** Einmal beim Einhängen: weg vom Eintrag eines Blatts, das seit dem Neuladen nicht mehr offen ist. */
  leaveStale(): void;
  /** Beim Abbauen: nichts mehr nachholen. */
  dispose(): void;
};

type Entry = { href: string; length: number };

function isMarked(state: unknown): boolean {
  return typeof state === "object" && state !== null && (state as Record<string, unknown>)[SHEET_MARK] === true;
}

/**
 * `settleMs`: So lange wird auf das popstate eines eigenen Schritts gewartet, bevor es ohne ihn weitergeht.
 * `overdueMs`: So lange gilt ein popstate danach noch als das verspätete des eigenen Schritts.
 */
export function createSheetHistory(port: HistoryPort, settleMs = 1500, overdueMs = 10_000): SheetHistory {
  /** der eigene Eintrag, solange der Browser (nach unserem Wissen) auf ihm steht */
  let entry: Entry | null = null;
  /** nach "left": der Eintrag liegt einen Schritt voraus */
  let ahead: Entry | null = null;
  let wanted = false;
  /** eigene Schritte, deren popstate noch aussteht */
  let pending = 0;
  /** unterwegs zurück auf den eigenen Eintrag (`restore`): ob er erreicht wird, ist noch offen */
  let returning = false;
  let waiting: Array<() => void> = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Eigene Schritte, auf deren popstate nicht länger gewartet wurde. Kommt es doch noch (ein voll
   * ausgelasteter Rechner), ist es kein „Zurück“ der Person. Nach `overdueMs` gilt es als ausgeblieben.
   */
  let overdue = 0;
  let overdueTimer: ReturnType<typeof setTimeout> | null = null;

  function claimNow(): void {
    ahead = null;
    if (entry) return;
    // Ein alter Eintrag des Blatts wird weiterbenutzt – außer ein überfälliges eigenes „Zurück“ kann
    // noch kommen: Es nähme den Browser von genau diesem Eintrag. Dann lieber ein frischer darüber;
    // der späte Schritt endet so auf dem alten Eintrag und nicht auf der Seite darunter (und ein
    // Schließen davor geht nicht eine Seite zu weit zurück).
    if (overdue > 0 || !isMarked(port.state())) port.push({ [SHEET_MARK]: true });
    entry = { href: port.href(), length: port.length() };
  }

  /** Der aktuelle Eintrag gehört dem Blatt: die Marke (wieder) setzen, alles andere im Zustand bleibt. */
  function markCurrent(): void {
    const state = port.state();
    if (isMarked(state)) return;
    port.replace({ ...(typeof state === "object" && state !== null ? (state as Record<string, unknown>) : {}), [SHEET_MARK]: true });
  }

  function step(move: () => void): void {
    pending += 1;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      // Das popstate blieb aus: nicht ewig warten. Ob der Browser auf dem Eintrag steht, weiß dann niemand.
      timer = null;
      overdue += pending;
      pending = 0;
      if (returning) entry = null;
      returning = false;
      if (overdueTimer) clearTimeout(overdueTimer);
      overdueTimer = setTimeout(() => {
        overdueTimer = null;
        overdue = 0;
      }, overdueMs);
      settle();
    }, settleMs);
    move();
  }

  /** Bringt den Verlauf in den gewünschten Stand, sobald kein eigener Schritt mehr unterwegs ist. */
  function settle(): void {
    if (pending > 0) return;
    if (wanted) {
      claimNow();
    } else if (entry) {
      const own = entry;
      entry = null;
      if (own.href === port.href() && own.length === port.length()) {
        markCurrent();
        step(() => port.back());
        return;
      }
    }
    const run = waiting;
    waiting = [];
    for (const then of run) then();
  }

  return {
    claim() {
      wanted = true;
      settle();
    },
    release(then) {
      wanted = false;
      ahead = null;
      if (then) waiting.push(then);
      settle();
    },
    restore() {
      if (!ahead || pending > 0) return;
      entry = ahead;
      ahead = null;
      returning = true;
      step(() => port.forward());
    },
    popped() {
      if (pending > 0) {
        pending -= 1;
        if (pending === 0) {
          if (timer) clearTimeout(timer);
          timer = null;
          returning = false;
          settle();
        }
        return "own";
      }
      if (overdue > 0) {
        // Der verspätete eigene Schritt: Der Browser hat sich erst jetzt bewegt. Wo der eigene Eintrag
        // liegt, steht damit neu fest – ein offenes Blatt bekommt ihn wieder (settle), ein geschlossenes nichts.
        overdue -= 1;
        if (overdue === 0 && overdueTimer) {
          clearTimeout(overdueTimer);
          overdueTimer = null;
        }
        entry = null;
        ahead = null;
        settle();
        return "own";
      }
      ahead = null;
      if (!entry) return "other";
      const own = entry;
      entry = null;
      if (own.href !== port.href()) return "gone";
      ahead = own;
      return "left";
    },
    leaveStale() {
      if (wanted || entry || pending > 0 || overdue > 0 || !isMarked(port.state())) return;
      step(() => port.back());
    },
    dispose() {
      if (timer) clearTimeout(timer);
      timer = null;
      if (overdueTimer) clearTimeout(overdueTimer);
      overdueTimer = null;
      waiting = [];
    },
  };
}
