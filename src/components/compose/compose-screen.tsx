"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { vars } from "@/components/ui/cx";
import { whenDiscarded } from "@/lib/media/upload";
import type { TopicRef } from "@/server/posts/types";

import { browserHistory } from "./compose-provider";
import { Composer, type ComposerHandle, type SharedThinkle } from "./composer";
import { DiscardQuestion } from "./discard-question";
import { type ComposeMode, isPlainClick, leavingHref, type ReplyTarget, type TopicSuggestion } from "./logic";
import { ModeSwitch } from "./mode-switch";
import { createSheetHistory } from "./sheet-history";

/**
 * Ein Formular außerhalb des Composers, dessen Absenden die Seite verlässt und die Sitzung beendet
 * („Abmelden“ im Kontomenü). Es trägt dieses Kennzeichen; Formulare, nach denen die Seite stehen bleibt
 * (Darstellung), tragen es nicht.
 */
const LEAVING_FORM = "form[data-leaves-page]";

/** Womit die Seite verlassen werden soll, solange die Rückfrage „Verwerfen?“ offen ist. */
type Leaving = { by: "link"; href: string } | { by: "back" } | { by: "form"; form: HTMLFormElement; submitter: HTMLElement | null };

type ComposeScreenProps = {
  /** das Konto, für das die Seite gezeichnet wurde (reist im Formular mit, siehe <Composer>) */
  viewerId: string;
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
 *
 * Wer die Seite mit einer ungeteilten Aufnahme verlässt – über einen Link, mit „Zurück“ im Browser
 * oder mit „Abmelden“ –, wird wie beim Schließen des Blatts gefragt. Für „Zurück“ hält die Seite,
 * solange es etwas zu schützen gibt, einen eigenen Verlaufseintrag (sheet-history.ts, wie das Blatt):
 * Der Schritt trifft dann ihn und nicht die Seite. Ist „Teilen“ unterwegs, führt nichts davon weg und
 * nichts fragt: Was die Person danach sieht, ist das Ergebnis der Anfrage.
 */
export function ComposeScreen({ viewerId, initialMode, topics, ownTopicIds, replyTo, replyMissing, presetTopicId }: ComposeScreenProps) {
  const router = useRouter();
  const [mode, setMode] = useState<ComposeMode>(initialMode);
  const [recording, setRecording] = useState(false);
  const [keyboard, setKeyboard] = useState(0);
  const handle = useRef<ComposerHandle>(null);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  /** true, solange der Composer eine ungeteilte Aufnahme hält oder „Teilen“ unterwegs ist */
  const [guard, setGuard] = useState(false);
  const [pageHistory] = useState(() => createSheetHistory(browserHistory));
  /** Das Formular, das nach „Verwerfen“ gerade abgeschickt wird: es geht ohne weitere Frage durch. */
  const passing = useRef(false);
  const suggestion = useMemo<TopicSuggestion>(() => ({ matched: [], own: ownTopicIds }), [ownTopicIds]);

  // Die Form wechselt nicht, solange eine Aufnahme läuft. Der Umschalter erfährt davon erst einen
  // Durchlauf nach dem Start (`recording`); darum fragt der Wechsel selbst noch einmal die Rekorder.
  const changeMode = useCallback((next: ComposeMode) => {
    if (!handle.current?.capturing()) setMode(next);
  }, []);

  // Der eigene Verlaufseintrag: da, solange es etwas zu schützen gibt. Er entsteht nach einem Tipp der
  // Person (Aufnahme starten, Datei wählen, „Teilen“) – einen Eintrag ohne ihr Zutun überspringen
  // Browser beim nächsten „Zurück“. Danach wird er wieder herausgenommen, wenn er noch oben liegt.
  useEffect(() => {
    if (!guard) return;
    pageHistory.claim();
    return () => pageHistory.release();
  }, [guard, pageHistory]);
  useEffect(() => () => pageHistory.dispose(), [pageHistory]);

  // Zurück führt danach dorthin, wo man vorher war – nicht in einen leeren Composer. Erst wenn der eigene
  // Eintrag aus dem Verlauf ist und der Router dieses „Zurück“ verarbeitet hat (darum der Aufschub),
  // tritt die neue Thinkle an die Stelle der Seite.
  const onShared = useCallback((shared: SharedThinkle) => pageHistory.release(() => window.setTimeout(() => router.replace(shared.href), 0)), [pageHistory, router]);

  // „Zurück“ im Browser (am iPhone: vom Rand wischen) trifft den Eintrag der Seite: Mit einer Aufnahme
  // kehrt sie auf ihn zurück und fragt „Verwerfen?“; ist „Teilen“ unterwegs, kehrt sie zurück, ohne zu
  // fragen. Früher löschte dieser Schritt eine fertige Aufnahme still, wenn man ohne Neuladen auf die
  // Seite gekommen war (Gast tippt „+“ und meldet sich an) – dort fragt auch der Browser nicht.
  useEffect(() => {
    const onPopState = () => {
      if (pageHistory.popped() !== "left") return;
      if (handle.current?.sharing()) {
        pageHistory.restore();
        return;
      }
      if (handle.current?.content() !== "recording") return;
      pageHistory.restore();
      setLeaving({ by: "back" });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [pageHistory]);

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
      if (!target) return;
      // „Teilen“ ist unterwegs: Der Link führt nicht weg – sonst entstünde der Beitrag ohne jeden Hinweis.
      if (handle.current?.sharing()) {
        event.preventDefault();
        return;
      }
      if (handle.current?.content() !== "recording") return;
      event.preventDefault();
      setLeaving({ by: "link", href: target });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // Dasselbe für „Abmelden“: Nach dem Abmelden käme das Löschen der Aufnahme ohne Sitzung beim Server an
  // und bliebe ohne Wirkung. Am document und in der Abstiegsphase: bevor React das Formular absendet.
  useEffect(() => {
    const onSubmit = (event: SubmitEvent) => {
      if (passing.current || !(event.target instanceof HTMLFormElement) || !event.target.matches(LEAVING_FORM)) return;
      const sharing = handle.current?.sharing() ?? false;
      if (!sharing && handle.current?.content() !== "recording") return;
      event.preventDefault();
      event.stopPropagation();
      if (!sharing) setLeaving({ by: "form", form: event.target, submitter: event.submitter });
    };
    document.addEventListener("submit", onSubmit, true);
    return () => document.removeEventListener("submit", onSubmit, true);
  }, []);

  // „Verwerfen“: die Aufnahme vom Server nehmen (der Composer setzt die Rekorder zurück) und den eigenen
  // Eintrag aus dem Verlauf. Ist der Verlauf wieder ruhig, geht es weiter – zum Ziel des Links, wirklich
  // zurück oder mit dem Formular; das wartet noch, bis der Server das Löschen beantwortet hat.
  const leave = useCallback(() => {
    const way = leaving;
    setLeaving(null);
    if (!way) return;
    handle.current?.discard();
    pageHistory.release(() => {
      if (way.by === "link") {
        window.setTimeout(() => router.push(way.href), 0);
      } else if (way.by === "back") {
        window.history.back();
      } else {
        void whenDiscarded().then(() => {
          passing.current = true;
          try {
            way.form.requestSubmit(way.submitter);
          } finally {
            passing.current = false;
          }
        });
      }
    });
  }, [leaving, pageHistory, router]);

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
        viewerId={viewerId}
        mode={mode}
        topics={topics}
        suggestion={suggestion}
        replyTo={replyTo}
        replyMissing={replyMissing}
        presetTopicId={presetTopicId}
        handle={handle}
        onRecordingChange={setRecording}
        onGuardChange={setGuard}
        holdShare={leaving !== null}
        onShared={onShared}
      />
      <DiscardQuestion about={leaving === null ? null : "recording"} way="leave" onDiscard={leave} onStay={() => setLeaving(null)} />
    </div>
  );
}
