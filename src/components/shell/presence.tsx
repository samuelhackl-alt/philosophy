"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { cx } from "@/components/ui/cx";
import { discardBody } from "@/lib/fetch";
import { formatNumber } from "@/lib/format";

/**
 * Anwesenheit: „n online“ und – auf einem Beitrag – „n hier“. Ein kleiner Herzschlag fragt
 * alle 30 Sekunden POST /api/pulse, solange der Tab sichtbar ist. Dieselbe Antwort bringt die
 * Zahl ungelesener Mitteilungen mit. Scheitert die Anfrage, passiert nichts: die Anzeige
 * bleibt leer oder beim letzten Stand.
 *
 * Gäste bekommen eine zufällige Kennung, die nur im Arbeitsspeicher dieses Tabs lebt – kein
 * Cookie, kein Speicher, nach dem Schließen ist sie weg. Damit ein Neuladen nicht als weiterer
 * Mensch zählt (die neue Seite hat eine neue Kennung), verabschiedet sich die alte Seite beim
 * Verlassen (`pagehide`): der Server streicht ihren Eintrag sofort, statt 75 Sekunden zu warten.
 * Dasselbe gilt, wenn aus dem Gast ein Mitglied wird, ohne dass die Seite neu lädt (anmelden,
 * Konto erstellen): Die Seite verabschiedet den Gastwert, sonst zählte derselbe Mensch 75 Sekunden
 * lang doppelt – einmal als Gast, einmal mit seinem Konto. (Beim Abmelden streicht der Server den
 * Eintrag des Kontos selbst, siehe `logoutAction`.)
 */
type PresenceValue = {
  /** Menschen, die gerade da sind; `null`, solange noch keine Antwort kam */
  online: number | null;
  /** Menschen auf dem beobachteten Beitrag; `null` ohne Beitrag oder vor der ersten Antwort */
  here: number | null;
  /** Beitrag, zu dem `here` gehört */
  herePostId: string | null;
  /** ungelesene Mitteilungen (0 für Gäste) */
  unread: number;
  /** Beitrag beobachten; die Rückgabe beendet die Beobachtung */
  watch: (postId: string) => () => void;
};

const PresenceContext = createContext<PresenceValue>({ online: null, here: null, herePostId: null, unread: 0, watch: () => () => {} });

/** Rohdaten der Anwesenheit – für eigene Anzeigen. Sonst reichen <OnlineCount> und <HereCount>. */
export function usePresence(): PresenceValue {
  return useContext(PresenceContext);
}

/** Zahl der ungelesenen Mitteilungen; aktualisiert sich mit dem Herzschlag. */
export function useUnreadCount(): number {
  return useContext(PresenceContext).unread;
}

const BEAT_MS = 30_000;
const MAX_PAUSE_MS = 5 * 60_000;

function randomGuestId(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

/**
 * Abschied eines Gastwerts: der Server streicht seinen Eintrag sofort. sendBeacon übersteht auch
 * das Entladen der Seite.
 */
function sayGoodbye(guest: string): void {
  try {
    navigator.sendBeacon("/api/pulse", JSON.stringify({ guest, leave: true }));
  } catch {
    // ohne sendBeacon gilt wie bisher das Fenster von 75 Sekunden
  }
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

type PresenceProviderProps = {
  /** Ist jemand angemeldet? Gäste senden stattdessen ihre flüchtige Kennung. */
  signedIn: boolean;
  /** ungelesene Mitteilungen beim Rendern der Seite (vom Server) */
  initialUnread: number;
  children: ReactNode;
};

/** Stellt die Anwesenheit bereit und hält den Herzschlag am Laufen. Steht einmal im Root-Layout. */
export function PresenceProvider({ signedIn, initialUnread, children }: PresenceProviderProps) {
  const [pulse, setPulse] = useState<{ online: number | null; here: number | null; herePostId: string | null }>({ online: null, here: null, herePostId: null });
  const [unread, setUnread] = useState(initialUnread);
  // Rendert der Server die Zahl neu (nach einer Aktion oder einem Seitenwechsel), gilt die neue.
  const [seenInitial, setSeenInitial] = useState(initialUnread);
  if (seenInitial !== initialUnread) {
    setSeenInitial(initialUnread);
    setUnread(initialUnread);
  }

  const postId = useRef<string | null>(null);
  const guestId = useRef<string | null>(null);
  const beatNow = useRef<() => void>(() => {});
  /** Bricht den Herzschlag ab, der gerade unterwegs ist – auch den eines früheren Durchlaufs des Effekts. */
  const abortBeat = useRef<() => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pause = BEAT_MS;
    let running = false;
    let again = false;
    let inFlight: AbortController | null = null;

    // Aus dem Gast ist ein Mitglied geworden, ohne dass die Seite neu geladen hat: Der Gastwert dieser
    // Seite verabschiedet sich, ab jetzt zählt das Konto. Ein Herzschlag des Gastes, der noch unterwegs
    // ist, wird abgebrochen, damit er den Eintrag nicht nach dem Abschied wieder anlegt. Nach dem
    // Abmelden beginnt die Seite mit einem neuen Gastwert.
    if (signedIn && guestId.current) {
      abortBeat.current();
      sayGoodbye(guestId.current);
      guestId.current = null;
    }
    abortBeat.current = () => inFlight?.abort();

    async function beat(): Promise<boolean> {
      const watched = postId.current;
      const body: { guest?: string; postId?: string } = {};
      if (!signedIn) body.guest = guestId.current ??= randomGuestId();
      if (watched) body.postId = watched;
      const request = new AbortController();
      inFlight = request;
      try {
        const response = await fetch("/api/pulse", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          credentials: "same-origin",
          cache: "no-store",
          signal: request.signal,
        });
        if (!response.ok) {
          discardBody(response);
          return false;
        }
        const data: unknown = await response.json();
        if (stopped || typeof data !== "object" || data === null) return false;
        const answer = data as { online?: unknown; here?: unknown; unread?: unknown };
        const online = count(answer.online);
        if (online === null) return false;
        // Hat die Seite inzwischen gewechselt, gehört „hier“ nicht mehr zu dem, was man sieht.
        const stillWatching = postId.current === watched;
        setPulse({ online, here: stillWatching ? count(answer.here) : null, herePostId: stillWatching ? watched : null });
        const nextUnread = count(answer.unread);
        if (nextUnread !== null) setUnread(nextUnread);
        return true;
      } catch {
        return false; // offline, Endpunkt nicht erreichbar: still bleiben
      } finally {
        if (inFlight === request) inFlight = null;
      }
    }

    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(run, pause);
    }
    async function run() {
      if (stopped) return;
      if (running) {
        again = true; // z. B. ein neuer Beitrag, während eine Anfrage läuft: danach gleich noch einmal
        return;
      }
      if (document.visibilityState !== "visible") return; // im Hintergrund ruht der Herzschlag
      running = true;
      const ok = await beat();
      running = false;
      // Nach Fehlern seltener fragen, damit ein gestörter Server Ruhe bekommt.
      pause = ok ? BEAT_MS : Math.min(pause * 2, MAX_PAUSE_MS);
      if (stopped) return;
      if (again && ok) {
        again = false;
        void run();
        return;
      }
      again = false;
      schedule();
    }
    function onVisibility() {
      if (document.visibilityState === "visible") void run();
      else clearTimeout(timer);
    }

    // Die Seite geht (schließen, neu laden, fremde Adresse): der Gast meldet sich ab. Ein Herzschlag,
    // der gerade unterwegs ist, wird abgebrochen, damit er den Eintrag nicht nach dem Abschied wieder anlegt.
    function onPageHide() {
      clearTimeout(timer);
      const guest = signedIn ? null : guestId.current;
      if (!guest) return;
      inFlight?.abort();
      sayGoodbye(guest);
    }
    // Aus dem Zwischenspeicher des Browsers zurück (Zurück-Taste): dieselbe Seite, dieselbe Kennung – gleich wieder melden.
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) void run();
    }

    beatNow.current = () => void run();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    void run();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      beatNow.current = () => {};
    };
  }, [signedIn]);

  const watch = useCallback((id: string) => {
    postId.current = id;
    beatNow.current();
    return () => {
      if (postId.current !== id) return;
      postId.current = null;
      setPulse((current) => ({ ...current, here: null, herePostId: null }));
    };
  }, []);

  const value = useMemo<PresenceValue>(() => ({ ...pulse, unread, watch }), [pulse, unread, watch]);
  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}

function Live({ value, word, className }: { value: number; word: string; className?: string }) {
  return (
    <span className={cx("live", className)}>
      <i className="live__dot" aria-hidden="true" />
      <span>
        <span className="num">{formatNumber(value)}</span> {word}
      </span>
    </span>
  );
}

/**
 * „14 online“ mit dem grünen Punkt. Zeigt nichts, bis die erste Antwort da ist – und nichts bei 0: Wer die Seite
 * sieht, ist selbst da. Eine 0 heißt nur, dass der Server diesen Besuch (noch) nicht mitzählt (ein neuer Gastwert
 * jenseits der Grenze je Anschluss, `PULSE_RATE.newGuestsPerClient`); „0 online“ neben einem grünen Punkt wäre falsch.
 */
export function OnlineCount({ className }: { className?: string }) {
  const { online } = usePresence();
  if (online === null || online < 1) return null;
  return <Live value={online} word="online" className={className} />;
}

/**
 * „3 hier“ für die Seite eines Beitrags: meldet beim Herzschlag, dass man diesen Beitrag
 * ansieht, und zeigt, wie viele es gerade tun. Zeigt nichts, bis die Antwort da ist – und nichts bei 0
 * (siehe `OnlineCount`: dann zählt der Server diesen Besuch nicht mit).
 */
export function HereCount({ postId, className }: { postId: string; className?: string }) {
  const { here, herePostId, watch } = usePresence();
  useEffect(() => watch(postId), [postId, watch]);
  if (here === null || here < 1 || herePostId !== postId) return null;
  return <Live value={here} word="hier" className={className} />;
}

/**
 * Zähler der ungelesenen Mitteilungen für die Navigation. Ohne Ungelesenes erscheint nichts.
 * Der sichtbare Teil ist die Zahl; vorgelesen wird „3 ungelesen“.
 */
export function UnreadBadge({ className }: { className?: string }) {
  const unread = useUnreadCount();
  if (unread <= 0) return null;
  return (
    <span className={cx(className, "num")}>
      <span aria-hidden="true">{unread > 99 ? "99+" : unread}</span>
      <span className="visually-hidden">, {formatNumber(unread)} ungelesen</span>
    </span>
  );
}
