"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { saveEssayDraftAction } from "@/app/_actions/essays";
import type { EssayEditState } from "@/server/essays/types";

import {
  type DraftContent,
  draftFingerprint,
  draftKey,
  hasUnsavedWork,
  isOwnLostSave,
  NETWORK_ERROR,
  retriesByItself,
  saveAnnouncement,
  type SaveView,
} from "./logic";

/** So lange nach dem letzten Tastendruck wird von selbst gespeichert. */
const PAUSE_MS = 1400;
/** Nach einem Fehler, der sich von selbst beheben kann (Verbindung, zu viele Versuche). */
const RETRY_MS = 12_000;

export type DraftSource = () => { ok: true; draft: DraftContent } | { ok: false; message: string };

export type SavedInfo = { revision: number; savedAt: number; hasUnpublishedChanges: boolean; wordCount: number; readingMinutes: number };

type AutosaveOptions = {
  postId: string;
  initialRevision: number;
  initialSavedAt: number;
  /** liefert die Fassung, die jetzt im Editor steht */
  getDraft: DraftSource;
  onSaved: (info: SavedInfo) => void;
  /** der Essay wurde woanders gespeichert; `current` ist der Stand auf dem Server */
  onConflict: (current: EssayEditState) => void;
};

export type Autosave = {
  view: SaveView;
  /** Text für Screenreader (aria-live), wechselt nur bei Mitteilenswertem */
  announcement: string;
  /** der Zustand in diesem Augenblick (auch mitten in einem Ablauf, bevor neu gerendert wurde) */
  current: () => SaveView;
  /** die Revision, auf der die Fassung im Editor aufbaut */
  revision: () => number;
  /** etwas wurde geändert: nach einer Pause wird gespeichert */
  touch: () => void;
  /** jetzt speichern. `true`, wenn danach alles auf dem Server liegt. */
  flush: (options?: { requested?: boolean; untilClean?: boolean }) => Promise<boolean>;
  /** die Fassung im Editor gilt als gespeichert (nach dem Laden, Verwerfen, Übernehmen) */
  baseline: (draft: DraftContent, revision: number, savedAt: number) => void;
  /**
   * Fragt beim Öffnen nach, ob `draft` (der Stand, mit dem die Seite geladen wurde) noch der
   * Stand auf dem Server ist. Geschrieben wird dabei nichts. Ist der Server weiter – etwa weil
   * der Browser beim Zurückgehen eine ältere Seite zeigt –, bekommt `onStale` die neuere Fassung.
   */
  verify: (draft: DraftContent, onStale: (current: EssayEditState) => void) => void;
  /** nach einem Konflikt: diese Fassung behalten – sie baut jetzt auf `revision` auf */
  resume: (revision: number) => Promise<boolean>;
  /** die Seite wird absichtlich verlassen (veröffentlicht, gelöscht): kein Schutz, kein Speichern mehr */
  release: () => void;
};

/**
 * Speichert die Arbeitsfassung von selbst: kurz nach einer Pause, wenn die Seite verborgen
 * wird und auf Wunsch sofort. Es läuft immer nur ein Speichern; jedes baut auf der Revision
 * des vorigen auf. Meldet der Server einen Konflikt, ruht das Speichern, bis entschieden ist,
 * welche Fassung gilt. Kein Konflikt ist die eigene Sendung, deren Antwort verloren ging
 * (Funkloch): ihr Stand auf dem Server wird übernommen, und es wird still weitergespeichert.
 */
export function useAutosave({ postId, initialRevision, initialSavedAt, getDraft, onSaved, onConflict }: AutosaveOptions): Autosave {
  const [view, setView] = useState<SaveView>({ kind: "saved", savedAt: initialSavedAt });
  const [announcement, setAnnouncement] = useState("");

  const viewRef = useRef<SaveView>(view);
  const revisionRef = useRef(initialRevision);
  const savedAtRef = useRef(initialSavedAt);
  const savedKeyRef = useRef<string | null>(null);
  // Fingerabdrücke der Fassungen, die abgeschickt wurden, ohne dass eine Antwort kam.
  const sentRef = useRef<Set<string>>(new Set());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chainRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const pausedRef = useRef(false);
  const releasedRef = useRef(false);
  const announcedAtRef = useRef(0);
  const aliveRef = useRef(true);

  // Die Rückrufe wechseln bei jedem Rendern; gespeichert wird immer mit den neuesten.
  const callbacks = useRef({ getDraft, onSaved, onConflict });
  useEffect(() => {
    callbacks.current = { getDraft, onSaved, onConflict };
  });

  const show = useCallback((next: SaveView, requested = false) => {
    const previous = viewRef.current;
    viewRef.current = next;
    if (!aliveRef.current) return;
    const now = Date.now();
    const text = saveAnnouncement(previous, next, { now, lastAnnouncedAt: announcedAtRef.current, requested });
    if (text) {
      announcedAtRef.current = now;
      setAnnouncement(text);
    }
    setView(next);
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  const flushRef = useRef<Autosave["flush"]>(() => Promise.resolve(true));

  const schedule = useCallback(
    (delay: number) => {
      clearTimer();
      // Nach dem Verlassen der Seite wird nichts mehr geplant.
      if (!aliveRef.current) return;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void flushRef.current();
      }, delay);
    },
    [clearTimer],
  );

  const saveNow = useCallback(
    async (requested: boolean, untilClean: boolean): Promise<boolean> => {
      for (let round = 0; round < 4; round += 1) {
        if (pausedRef.current || releasedRef.current) return false;
        const current = callbacks.current.getDraft();
        if (!current.ok) {
          show({ kind: "error", code: "invalid", message: current.message });
          return false;
        }
        const key = draftKey(current.draft);
        if (key === savedKeyRef.current) {
          show({ kind: "saved", savedAt: savedAtRef.current }, requested);
          return true;
        }
        if (round > 0 && !untilClean) {
          // Während des Speicherns wurde weitergeschrieben: die nächste Pause speichert den Rest.
          show({ kind: "saving" });
          schedule(PAUSE_MS);
          return false;
        }

        show({ kind: "saving" });
        const send = () =>
          saveEssayDraftAction(postId, {
            title: current.draft.title,
            subtitle: current.draft.subtitle,
            doc: current.draft.docJson,
            topicIds: current.draft.topicIds,
            revision: revisionRef.current,
          });
        let result: Awaited<ReturnType<typeof saveEssayDraftAction>>;
        try {
          result = await send();
          if (!result.ok && result.code === "conflict" && !releasedRef.current && isOwnLostSave(sentRef.current, result.current)) {
            // Der „andere“ Stand ist die eigene Sendung von vorhin: sie kam an, nur ihre Antwort nicht.
            // Niemand sonst hat geschrieben – auf ihrer Revision geht es ohne Rückfrage weiter.
            revisionRef.current = result.current.revision;
            savedAtRef.current = result.current.savedAt;
            sentRef.current.clear();
            result = await send();
          }
        } catch {
          if (releasedRef.current) return false;
          // Ob die Sendung angekommen ist, weiß hier niemand: merken, was unterwegs war – und nicht
          // länger annehmen, auf dem Server liege noch die zuletzt bestätigte Fassung.
          sentRef.current.add(draftFingerprint(key));
          savedKeyRef.current = null;
          show({ kind: "error", code: "network", message: NETWORK_ERROR });
          schedule(RETRY_MS);
          return false;
        }
        if (releasedRef.current) return false;

        if (result.ok) {
          revisionRef.current = result.revision;
          savedAtRef.current = result.savedAt;
          savedKeyRef.current = key;
          sentRef.current.clear();
          if (aliveRef.current) callbacks.current.onSaved(result);
          continue;
        }
        if (result.code === "conflict") {
          pausedRef.current = true;
          show({ kind: "error", code: "conflict", message: result.error });
          if (aliveRef.current) callbacks.current.onConflict(result.current);
          return false;
        }
        show({ kind: "error", code: result.code, message: result.error });
        if (retriesByItself(result.code)) schedule(RETRY_MS);
        return false;
      }
      schedule(PAUSE_MS);
      return false;
    },
    [postId, schedule, show],
  );

  const flush = useCallback<Autosave["flush"]>(
    (options = {}) => {
      clearTimer();
      const run = chainRef.current.then(() => saveNow(Boolean(options.requested), Boolean(options.untilClean)));
      chainRef.current = run.catch(() => false);
      return chainRef.current;
    },
    [clearTimer, saveNow],
  );
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  const verify = useCallback<Autosave["verify"]>(
    (draft, onStale) => {
      const run = chainRef.current.then(async () => {
        if (releasedRef.current || !aliveRef.current) return true;
        try {
          const result = await saveEssayDraftAction(postId, {
            title: draft.title,
            subtitle: draft.subtitle,
            doc: draft.docJson,
            topicIds: draft.topicIds,
            revision: revisionRef.current,
          });
          if (releasedRef.current || !aliveRef.current) return true;
          if (result.ok) {
            revisionRef.current = result.revision;
            savedAtRef.current = result.savedAt;
          } else if (result.code === "conflict") {
            const now = callbacks.current.getDraft();
            const untouched = viewRef.current.kind === "saved" && now.ok && draftKey(now.draft) === savedKeyRef.current;
            if (untouched) {
              onStale(result.current);
            } else {
              // Es wurde schon weitergeschrieben: welche Fassung gilt, entscheidet die schreibende Person.
              pausedRef.current = true;
              clearTimer();
              show({ kind: "error", code: "conflict", message: result.error });
              callbacks.current.onConflict(result.current);
            }
          }
          // Andere Fehler (keine Verbindung, abgemeldet) meldet das nächste Speichern.
        } catch {
          return true;
        }
        return true;
      });
      chainRef.current = run.catch(() => false);
    },
    [clearTimer, postId, show],
  );

  const touch = useCallback(() => {
    if (pausedRef.current || releasedRef.current) return;
    if (viewRef.current.kind !== "saving") show({ kind: "saving" });
    schedule(PAUSE_MS);
  }, [schedule, show]);

  const baseline = useCallback<Autosave["baseline"]>(
    (draft, revision, savedAt) => {
      clearTimer();
      pausedRef.current = false;
      revisionRef.current = revision;
      savedAtRef.current = savedAt;
      savedKeyRef.current = draftKey(draft);
      sentRef.current.clear();
      show({ kind: "saved", savedAt });
    },
    [clearTimer, show],
  );

  const resume = useCallback<Autosave["resume"]>(
    (revision) => {
      pausedRef.current = false;
      revisionRef.current = revision;
      return flush({ requested: true, untilClean: true });
    },
    [flush],
  );

  const release = useCallback(() => {
    releasedRef.current = true;
    clearTimer();
  }, [clearTimer]);

  const revision = useCallback(() => revisionRef.current, []);
  const current = useCallback(() => viewRef.current, []);

  // Seite verborgen (anderer Tab, App-Wechsel am iPhone), Verbindung wieder da, Fenster schließt.
  useEffect(() => {
    aliveRef.current = true;
    const saveIfDirty = () => {
      if (hasUnsavedWork(viewRef.current)) void flushRef.current();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") saveIfDirty();
    };
    const onOnline = () => {
      const current = viewRef.current;
      if (current.kind === "error" && current.code === "network") void flushRef.current();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (releasedRef.current || !hasUnsavedWork(viewRef.current)) return;
      saveIfDirty();
      event.preventDefault();
      // Ältere Browser brauchen zusätzlich einen Rückgabewert.
      event.returnValue = "";
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", saveIfDirty);
    window.addEventListener("online", onOnline);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", saveIfDirty);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeunload", onBeforeUnload);
      // Die Seite wird innerhalb der App verlassen (z. B. „zurück“): letzter Versuch, ohne zu warten.
      if (hasUnsavedWork(viewRef.current) && !releasedRef.current && !pausedRef.current) void flushRef.current();
      aliveRef.current = false;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, []);

  return { view, announcement, current, revision, touch, flush, baseline, verify, resume, release };
}
