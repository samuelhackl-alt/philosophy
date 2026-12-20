"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action-result";

type ToggleOptions<T> = {
  /** Stand vom Server */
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
};

const OFFLINE = "Das hat gerade nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.";

/**
 * Ein Umschalter, der sofort reagiert und im Hintergrund den Server fragt (Resonanz,
 * Bibliothek, Folgen). Schnelles Hin und Her ist erlaubt: es zählt der letzte Wunsch. Lehnt
 * der Server ab, springt der Umschalter zurück und sagt, warum; Gäste bekommen die Einladung.
 */
export function useToggle<T>({ initial, send, read, onResult, guest = false, loginReason }: ToggleOptions<T>) {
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
          const result = await send(target);
          if (!result.ok) {
            wanted.current = confirmed.current;
            setState((current) => ({ ...current, on: confirmed.current }));
            if (result.needsLogin) askLogin(loginReason);
            else toast(result.error, { tone: "error" });
            return;
          }
          confirmed.current = read(result);
          onResult?.(result);
          if (wanted.current === target && confirmed.current !== target) {
            // Der Server hat anders entschieden als gewünscht: seinen Stand zeigen.
            wanted.current = confirmed.current;
            setState((current) => ({ ...current, on: confirmed.current }));
          }
        }
      } catch {
        wanted.current = confirmed.current;
        setState((current) => ({ ...current, on: confirmed.current }));
        toast(OFFLINE, { tone: "error" });
      } finally {
        busy.current = false;
        setPending(false);
      }
    })();
  }, [guest, askLogin, loginReason, send, read, onResult, toast]);

  return { on: state.on, pending, toggle };
}
