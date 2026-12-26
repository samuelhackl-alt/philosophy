"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { vars } from "@/components/ui/cx";
import type { TopicRef } from "@/server/posts/types";

import { Composer, type ComposerHandle, type SharedThinkle } from "./composer";
import { DiscardQuestion } from "./discard-question";
import { type ComposeMode, isPlainClick, leavingHref, type ReplyTarget, type TopicSuggestion } from "./logic";
import { ModeSwitch } from "./mode-switch";

type ComposeScreenProps = {
  /** Form aus der Adresse (`art=`) */
  initialMode: ComposeMode;
  topics: TopicRef[];
  /** zuletzt verwendete und gefolgte Themen des Mitglieds */
  ownTopicIds: string[];
  replyTo: ReplyTarget | null;
  replyMissing: boolean;
  presetTopicId: string | null;
};

/**
 * Der Composer als Seite (/neu): Umschalter oben, darunter der Composer; am iPhone bleibt
 * „Teilen“ am unteren Rand stehen – auch über dem Bildschirm-Keyboard. Nach dem Teilen geht es
 * zur neuen Thinkle, bei einer Antwort an ihre Stelle im Gespräch. Wer die Seite mit einer
 * ungeteilten Aufnahme über einen Link verlässt, wird wie beim Schließen des Blatts gefragt.
 */
export function ComposeScreen({ initialMode, topics, ownTopicIds, replyTo, replyMissing, presetTopicId }: ComposeScreenProps) {
  const router = useRouter();
  const [mode, setMode] = useState<ComposeMode>(initialMode);
  const [recording, setRecording] = useState(false);
  const [keyboard, setKeyboard] = useState(0);
  const handle = useRef<ComposerHandle>(null);
  /** Ziel des angeklickten Links, solange die Rückfrage „Verwerfen?“ offen ist */
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const suggestion = useMemo<TopicSuggestion>(() => ({ matched: [], own: ownTopicIds }), [ownTopicIds]);

  // Die Form wechselt nicht, solange eine Aufnahme läuft. Der Umschalter erfährt davon erst einen
  // Durchlauf nach dem Start (`recording`); darum fragt der Wechsel selbst noch einmal die Rekorder.
  const changeMode = useCallback((next: ComposeMode) => {
    if (!handle.current?.capturing()) setMode(next);
  }, []);

  // Zurück führt danach dorthin, wo man vorher war – nicht in einen leeren Composer.
  const onShared = useCallback((shared: SharedThinkle) => router.replace(shared.href), [router]);

  // Ein Link auf eine andere eigene Seite, solange eine Aufnahme nicht geteilt ist (sie läuft, lädt
  // hoch oder liegt bereit): erst fragen. Vor next/link, das den Klick sonst gleich als Seitenwechsel
  // nimmt. Neuladen und fremde Seiten fängt der Composer selbst ab (beforeunload).
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const anchor = event.target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (!isPlainClick(event, { target: anchor.target, download: anchor.hasAttribute("download") })) return;
      const target = leavingHref(anchor.href, window.location.href);
      if (!target || handle.current?.content() !== "recording") return;
      event.preventDefault();
      setLeaveTo(target);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // „Verwerfen“: die Aufnahme vom Server nehmen (der Composer setzt die Rekorder zurück), dann weiter zum Ziel.
  const leave = useCallback(() => {
    handle.current?.discard();
    setLeaveTo(null);
    if (leaveTo) router.push(leaveTo);
  }, [leaveTo, router]);

  // Bildschirm-Keyboard (iOS): die angedockte Leiste mit „Teilen“ rückt über die verdeckte Fläche.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setKeyboard(covered > 80 ? Math.round(covered) : 0);
    };
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);

  return (
    <div className="composepage" style={vars({ "--kb": `${keyboard}px` })}>
      <div className="composepage__modes">
        <ModeSwitch mode={mode} onChange={changeMode} locked={recording} />
      </div>
      <Composer
        variant="page"
        mode={mode}
        topics={topics}
        suggestion={suggestion}
        replyTo={replyTo}
        replyMissing={replyMissing}
        presetTopicId={presetTopicId}
        handle={handle}
        onRecordingChange={setRecording}
        onShared={onShared}
      />
      <DiscardQuestion about={leaveTo === null ? null : "recording"} way="leave" onDiscard={leave} onStay={() => setLeaveTo(null)} />
    </div>
  );
}
