"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { vars } from "@/components/ui/cx";
import type { TopicRef } from "@/server/posts/types";

import { Composer, type SharedThinkle } from "./composer";
import type { ComposeMode, ReplyTarget, TopicSuggestion } from "./logic";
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
 * zur neuen Thinkle, bei einer Antwort an ihre Stelle im Gespräch.
 */
export function ComposeScreen({ initialMode, topics, ownTopicIds, replyTo, replyMissing, presetTopicId }: ComposeScreenProps) {
  const router = useRouter();
  const [mode, setMode] = useState<ComposeMode>(initialMode);
  const [recording, setRecording] = useState(false);
  const [keyboard, setKeyboard] = useState(0);
  const suggestion = useMemo<TopicSuggestion>(() => ({ matched: [], own: ownTopicIds }), [ownTopicIds]);

  // Zurück führt danach dorthin, wo man vorher war – nicht in einen leeren Composer.
  const onShared = useCallback((shared: SharedThinkle) => router.replace(shared.href), [router]);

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
        <ModeSwitch mode={mode} onChange={setMode} locked={recording} />
      </div>
      <Composer
        variant="page"
        mode={mode}
        topics={topics}
        suggestion={suggestion}
        replyTo={replyTo}
        replyMissing={replyMissing}
        presetTopicId={presetTopicId}
        onRecordingChange={setRecording}
        onShared={onShared}
      />
    </div>
  );
}
