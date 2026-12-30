"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action-result";
import { actionFailureMessage } from "@/lib/submit-failure";

import { type ToggleKind, type ToggleState, learnToggle, readToggle, rememberToggle, seenAt, subscribeToggles, toggleEpoch } from "./toggle-memory";

/** Wo ein Umschalter den bestätigten Stand merkt (toggle-memory.ts). */
export type ToggleMemory<T> = {
  kind: ToggleKind;
  /** Kennung dessen, was umgeschaltet wird (Beitrag, Konto, Thema) */
  id: string;
  /** Liest die Zahl daneben aus der Antwort (Resonanz, Folgende), wo der Server sie mitschickt. */
  count?: (result: { ok: true } & T) => number;
};

type ToggleOptions<T> = {
  /** Stand vom Server – oder, wo es ein Gedächtnis gibt, `useKnownToggle(…).on` */
  initial: boolean;
  /** Die Server Action: setzt den Stand und antwortet mit dem, was jetzt gilt. */
  send: (on: boolean) => Promise<ActionResult<T>>;
  /** Liest den Stand aus der Antwort (z. B. `result.resonated`). */
  read: (result: { ok: true } & T) => boolean;
  /** Wird mit jeder erfolgreichen Antwort gerufen (z. B. um eine Zahl zu übernehmen). */
  onResult?: (result: { ok: true } & T) => void;
  /** true: Gast – statt eines Versuchs erscheint gleich die Einladung zum Konto. */
  guest?: boolean;
  /** Satz in der Einladung, z. B. „Um Resonanz zu geben, brauchst du ein Konto.“ */
  loginReason: string;
  /** Merkt jeden bestätigten Stand, damit ihn auch eine gemerkte Seite und eine zweite Karte zeigen. */
  memory?: ToggleMemory<T>;
};

/**
 * Ein Umschalter, der sofort reagiert und im Hintergrund den Server fragt (Resonanz,
 * Bibliothek, Folgen). Schnelles Hin und Her ist erlaubt: es zählt der letzte Wunsch. Lehnt
 * der Server ab, springt der Umschalter zurück und sagt, warum; Gäste bekommen die Einladung.
 */
export function useToggle<T>({ initial, send, read, onResult, guest = false, loginReason, memory }: ToggleOptions<T>) {
  const [state, setState] = useState({ on: initial, from: initial });
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const wanted = useRef(initial);
  const confirmed = useRef(initial);
  const askLogin = useLoginPrompt();
  const toast = useToast();

  // Neuer Stand vom Server (die Seite wurde neu geladen): übernehmen, wenn gerade nichts läuft.
  if (state.from !== initial && !pending) {
    setState({ on: initial, from: initial });
  }
  useEffect(() => {
    if (busy.current) return;
    wanted.current = initial;
    confirmed.current = initial;
  }, [initial]);

  const toggle = useCallback(() => {
    if (guest) {
      askLogin(loginReason);
      return;
    }
    const next = !wanted.current;
    wanted.current = next;
    setState((current) => ({ ...current, on: next }));
    if (busy.current) return;

    busy.current = true;
    setPending(true);
    void (async () => {
      try {
        // Solange der letzte Wunsch nicht bestätigt ist, noch einmal senden.
        while (wanted.current !== confirmed.current) {
          const target = wanted.current;
          // Wechselt währenddessen das Konto, gehört die Antwort nicht mehr ins Gedächtnis.
          const asked = toggleEpoch();
          const result = await send(target);
          if (!result.ok) {
            wanted.current = confirmed.current;
            setState((current) => ({ ...current, on: confirmed.current }));
            if (result.needsLogin) askLogin(loginReason);
            else toast(result.error, { tone: "error" });
            return;
          }
          confirmed.current = read(result);
          if (memory) rememberToggle(memory.kind, memory.id, { on: confirmed.current, count: memory.count?.(result) }, asked);
          onResult?.(result);
          if (wanted.current === target && confirmed.current !== target) {
            // Der Server hat anders entschieden als gewünscht: seinen Stand zeigen.
            wanted.current = confirmed.current;
            setState((current) => ({ ...current, on: confirmed.current }));
          }
        }
      } catch (error) {
        wanted.current = confirmed.current;
        setState((current) => ({ ...current, on: confirmed.current }));
        // Funkloch, veraltete Seite (neue Version eingespielt) oder ein Fehler des Servers: je der passende Satz.
        toast(actionFailureMessage(error), { tone: "error" });
      } finally {
        busy.current = false;
        setPending(false);
      }
    })();
  }, [guest, askLogin, loginReason, send, read, onResult, toast, memory]);

  return { on: state.on, pending, toggle };
}

function noEntry(): null {
  return null;
}

/**
 * Der Stand, mit dem ein Umschalter beginnt: was der Server mit den Daten schickte (`server`) – oder,
 * wenn das jünger ist, was er in dieser geöffneten Seite zuletzt bestätigt hat (toggle-memory.ts).
 * So zeigt eine Karte nach „Zurück“ nicht wieder den Stand von damals, und zwei Karten desselben
 * Beitrags bleiben beieinander.
 *
 * `source` ist das Datenobjekt, mit dem der Stand vom Server kam (der Beitrag, das Profil, das
 * Thema – nie eine Kopie davon). Sein Alter zählt ab dem Einhängen; neu gezählt wird, sobald der
 * Server andere Werte schickt. Gäste haben kein Gedächtnis.
 */
export function useKnownToggle(kind: ToggleKind, id: string, source: object, server: ToggleState, guest = false): { on: boolean; count: number | null } {
  const entry = useSyncExternalStore(subscribeToggles, () => readToggle(kind, id), noEntry);
  const [held, setHeld] = useState({ source, id, on: server.on, count: server.count });
  if (held.id !== id || held.on !== server.on || held.count !== server.count) setHeld({ source, id, on: server.on, count: server.count });
  const age = seenAt(held.source);

  // Jüngere Daten vom Server, die dem Gemerkten widersprechen: der Stand wurde woanders geändert.
  useEffect(() => {
    if (!guest) learnToggle(kind, held.id, age, { on: held.on, count: held.count });
  }, [guest, kind, age, held]);

  const known = !guest && held.id === id && entry && entry.at > age ? entry : null;
  return known ? { on: known.on, count: known.count } : { on: server.on, count: server.count ?? null };
}
