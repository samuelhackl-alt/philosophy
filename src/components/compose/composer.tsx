"use client";

import { type FormEvent, type KeyboardEvent, type RefObject, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { suggestTopicsAction } from "@/app/_actions/compose";
import { createThinkleAction } from "@/app/_actions/posts";
import { TopicBubblePicker } from "@/components/bubbles/topic-bubble-picker";
import { AudioRecorder } from "@/components/media/audio-recorder";
import type { RecorderHandle, RecorderState } from "@/components/media/use-recorder";
import { VideoRecorder } from "@/components/media/video-recorder";
import { Avatar } from "@/components/ui/avatar";
import { cx } from "@/components/ui/cx";
import { Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { limits } from "@/config/site";
import { initialThinkleFormState } from "@/lib/action-result";
import { discardRecording, keepRecording, releaseRecording } from "@/lib/media/upload";
import { useFormAction } from "@/lib/use-form-action";
import type { TopicRef } from "@/server/posts/types";

import { useDrafts } from "./drafts";
import {
  afterShareHref,
  applySuggestion,
  checkShare,
  chooseByHand,
  type ComposeMode,
  counterAnnouncement,
  countCaption,
  countThought,
  draftKey,
  initialTopicChoice,
  offeredIds,
  type ReplyTarget,
  type TopicChoice,
  type TopicSuggestion,
} from "./logic";
import { ThoughtBubble } from "./thought-bubble";

/** Von außen erreichbar (Blatt): Was ginge beim Schließen verloren – und alles verwerfen. */
export type ComposerHandle = {
  /** "recording": es gibt eine Aufnahme (läuft, lädt oder liegt bereit) · "text": nur Geschriebenes */
  content(): "none" | "text" | "recording";
  /** Läuft in diesem Augenblick eine Aufnahme? Stimmt sofort – `onRecordingChange` meldet es erst einen Durchlauf später. */
  capturing(): boolean;
  /**
   * Ist „Teilen“ gerade unterwegs zum Server? Dann geht außen nichts zu und nichts fragt: Was die Person
   * danach sieht, ist das Ergebnis der Anfrage. Stimmt sofort, vom Absenden bis zur Antwort.
   */
  sharing(): boolean;
  /** Leert alles und setzt die Rekorder zurück – eine schon hochgeladene Aufnahme wird damit entfernt. */
  discard(): void;
};

export type SharedThinkle = { postId: string; href: string; isReply: boolean };

export type ComposerProps = {
  /** "sheet": im Blatt, feste Höhe · "page": auf der Seite /neu */
  variant: "sheet" | "page";
  /**
   * Das Konto, für das der Composer gezeichnet wurde. Es reist im Formular mit: Hat sich im selben Browser
   * inzwischen jemand anderes angemeldet (zweiter Tab), lehnt der Server das Teilen ab, statt unter dem
   * anderen Namen zu veröffentlichen.
   */
  viewerId: string;
  /** gewählte Form; umgeschaltet wird außen mit <ModeSwitch> */
  mode: ComposeMode;
  /** alle Themen der Plattform */
  topics: TopicRef[];
  /** Vorschläge vom Server beim Öffnen (`matched` ist dann noch leer) */
  suggestion: TopicSuggestion;
  /** Beitrag, auf den geantwortet wird – dann ohne Themenwahl */
  replyTo: ReplyTarget | null;
  /** Die Adresse wollte antworten, aber den Beitrag gibt es nicht (mehr): ein Hinweis erklärt es. */
  replyMissing?: boolean;
  /** Thema aus der Adresse (`thema=`), als Kennung */
  presetTopicId?: string | null;
  handle?: RefObject<ComposerHandle | null>;
  /** true, solange eine Aufnahme läuft: dann lässt sich die Form nicht wechseln */
  onRecordingChange?: (recording: boolean) => void;
  /**
   * true, solange es etwas gibt, das ein „Zurück“ des Browsers nicht still mitnehmen darf: eine ungeteilte
   * Aufnahme (läuft, lädt oder liegt bereit) oder ein „Teilen“, das unterwegs ist. Die Seite /neu hält so
   * lange ihren eigenen Verlaufseintrag.
   */
  onGuardChange?: (guard: boolean) => void;
  /**
   * Außen ist eine Rückfrage offen („Verwerfen?“): Solange teilt der Composer nicht von selbst, worauf
   * „Teilen“ noch wartet (eine Aufnahme, die gerade fertig wird) – erst entscheidet die Person.
   */
  holdShare?: boolean;
  onShared: (shared: SharedThinkle) => void;
  /** Beim Erscheinen gleich ins Textfeld (Blatt) */
  autoFocus?: boolean;
};

const EMPTY: RecorderState = { mediaId: null, status: "idle", error: null, media: null };
const DEFAULT_HUE = 215;
const SUGGEST_DELAY_MS = 600;

/** „⌘“ auf Apple-Geräten, sonst „Strg“ – erst im Browser bekannt. */
function useShortcutKey(): string {
  return useSyncExternalStore(
    () => () => {},
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Strg"),
    () => "⌘",
  );
}

const noSubscription = () => () => {};

/**
 * Laufen die Skripte schon? Auf dem Server und beim ersten Durchlauf im Browser `false` – was vom
 * Server kommt, muss auch ohne JavaScript bedienbar sein.
 */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

/**
 * Der Composer: eine Thinkle als Text, Audio oder Video – auch als Antwort. Dieselbe Komponente
 * steht im Blatt (von jeder Seite aus) und auf /neu.
 *
 * Text sitzt in einer Blase, die mit ihm wächst. Audio und Video kommen aus den Rekordern; sie
 * brauchen einen Satz dazu („Worum geht es?“), der als Text des Beitrags erscheint. Geteilt wird
 * über `createThinkleAction`; solange eine Aufnahme noch hochlädt, wartet „Teilen“ auf sie. Kommt das
 * Teilen nicht beim Server an (kurz ohne Netz, neue Version), bleibt alles stehen – Text, Aufnahme,
 * Themen – und eine Meldung sagt, was zu tun ist (`useFormAction`).
 */
export function Composer({ variant, viewerId, mode, topics, suggestion, replyTo, replyMissing = false, presetTopicId = null, handle, onRecordingChange, onGuardChange, holdShare = false, onShared, autoFocus = false }: ComposerProps) {
  const drafts = useDrafts();
  const key = draftKey(replyTo?.id ?? null);
  const { state, pending, form, submit, formRef } = useFormAction(createThinkleAction, initialThinkleFormState);

  // Angefangenes aus diesem Besuch wieder aufnehmen (nur Text; Aufnahmen überdauern das Schließen nicht).
  // Ohne Skript kommt die Seite nach einer Ablehnung neu vom Server: dann steht der abgeschickte Text
  // in der Antwort (`values`) und damit wieder im Feld.
  const [draft] = useState(() => drafts.read(key));
  const [text, setText] = useState(draft?.text ?? (mode === "text" ? state.values?.body : undefined) ?? "");
  const [caption, setCaption] = useState(draft?.caption ?? "");
  const [choice, setChoice] = useState<TopicChoice>(() => {
    if (!draft?.topics) return initialTopicChoice(suggestion, presetTopicId);
    return presetTopicId ? chooseByHand(draft.topics, [presetTopicId, ...draft.topics.selected]) : draft.topics;
  });
  const [pickedByHand, setPickedByHand] = useState(Boolean(draft?.topics));
  const [showAllTopics, setShowAllTopics] = useState(false);

  const [audio, setAudio] = useState<RecorderState>(EMPTY);
  const [video, setVideo] = useState<RecorderState>(EMPTY);
  const [waiting, setWaiting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const textRef = useRef<HTMLTextAreaElement>(null);
  const captionRef = useRef<HTMLTextAreaElement>(null);
  const audioPane = useRef<HTMLElement>(null);
  const videoPane = useRef<HTMLElement>(null);
  const audioRecorder = useRef<RecorderHandle>(null);
  const videoRecorder = useRef<RecorderHandle>(null);
  /** Kennung der Aufnahme, die gerade geteilt wird (siehe onSubmit) */
  const sharing = useRef<string | null>(null);
  /** true vom Absenden bis zur Antwort (oder Meldung) – sofort, `pending` weiß es erst einen Durchlauf später */
  const sending = useRef(false);
  const messageId = useId();
  const topicsId = useId();
  const shortcutKey = useShortcutKey();
  const hydrated = useHydrated();

  const isReply = replyTo !== null;
  const done = state.ok && Boolean(state.postId);
  const current = mode === "audio" ? audio : mode === "video" ? video : EMPTY;
  const recordingNow = audio.status === "recording" || video.status === "recording";
  const guard = !done && (pending || audio.status !== "idle" || video.status !== "idle");
  const thought = countThought(text);
  const captionCount = countCaption(caption);

  // Ein Rekorder bleibt (verborgen) bestehen, solange er eine Aufnahme hält – wer kurz zu einer
  // anderen Form wechselt, verliert sie nicht. Ohne Aufnahme wird er abgebaut: Mikrofon und
  // Kamera gehen dann aus.
  const audioMounted = !done && (mode === "audio" || audio.status !== "idle");
  const videoMounted = !done && (mode === "video" || video.status !== "idle");

  /* ── nach außen melden ── */

  useEffect(() => {
    onRecordingChange?.(recordingNow);
    return () => {
      if (recordingNow) onRecordingChange?.(false);
    };
  }, [recordingNow, onRecordingChange]);

  useEffect(() => {
    onGuardChange?.(guard);
    return () => {
      if (guard) onGuardChange?.(false);
    };
  }, [guard, onGuardChange]);

  useImperativeHandle(
    handle,
    () => ({
      content: () => {
        // Geteiltes geht nicht mehr verloren.
        if (done) return "none";
        // Zuerst die Rekorder selbst fragen: Ihr Stand kommt erst einen Durchlauf später hier an, und ein
        // „Zurück“ genau dazwischen schlösse das Blatt samt laufender Aufnahme ohne Rückfrage.
        if (audioRecorder.current?.busy() || videoRecorder.current?.busy()) return "recording";
        if (audio.status !== "idle" || video.status !== "idle") return "recording";
        return text.trim() !== "" || caption.trim() !== "" ? "text" : "none";
      },
      capturing: () => Boolean(audioRecorder.current?.capturing() || videoRecorder.current?.capturing()),
      sharing: () => sending.current || pending,
      discard: () => {
        audioRecorder.current?.reset();
        videoRecorder.current?.reset();
        setText("");
        setCaption("");
        setChoice(initialTopicChoice(suggestion, presetTopicId));
        setPickedByHand(false);
        setWaiting(false);
        setLocalError(null);
        drafts.clear(key);
      },
    }),
    [done, pending, audio.status, video.status, text, caption, suggestion, presetTopicId, drafts, key],
  );

  // Auf /neu kommt das Feld vom Server: Wer bei langsamer Verbindung schon tippt, bevor die Skripte
  // geladen sind, behält seinen Text. Vor dem ersten Zeichnen – der nächste Durchlauf schriebe
  // sonst den leeren Stand ins Feld zurück. Ein wiederaufgenommener Entwurf hat Vorrang.
  useLayoutEffect(() => {
    const typed = textRef.current?.value ?? "";
    if (typed !== "") setText((known) => (known === "" ? typed : known));
  }, []);

  // Angefangenes merken – bis es geteilt ist.
  useEffect(() => {
    if (done) return;
    drafts.write(key, { text, caption, topics: pickedByHand ? choice : null });
  }, [drafts, key, text, caption, choice, pickedByHand, done]);

  // Wer die Seite neu lädt oder schließt, während etwas Ungeteiltes da ist, wird gefragt.
  const unsent = !done && (text.trim() !== "" || caption.trim() !== "" || audio.status !== "idle" || video.status !== "idle");
  useEffect(() => {
    if (!unsent) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);

  /* ── Themen: Vorschläge folgen dem Text, die eigene Wahl bleibt ── */

  const probe = (mode === "text" ? text : caption).trim();
  const asked = useRef("");
  const suggestRun = useRef(0);
  useEffect(() => {
    if (isReply || probe === asked.current) return;
    const timer = window.setTimeout(() => {
      asked.current = probe;
      const run = ++suggestRun.current;
      suggestTopicsAction(probe)
        .then((result) => {
          if (result && run === suggestRun.current) setChoice((previous) => applySuggestion(previous, result));
        })
        .catch(() => {
          /* ohne Netz bleiben die bisherigen Vorschläge stehen */
        });
    }, SUGGEST_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [probe, isReply]);

  const byId = useMemo(() => new Map(topics.map((topic) => [topic.id, topic])), [topics]);
  const offered = useMemo(() => {
    if (showAllTopics) return topics;
    return offeredIds(
      choice,
      topics.map((topic) => topic.id),
    ).flatMap((id) => byId.get(id) ?? []);
  }, [showAllTopics, topics, choice, byId]);
  const firstTopic = choice.selected.map((id) => byId.get(id)).find(Boolean);
  const hue = firstTopic?.hue ?? DEFAULT_HUE;

  /* ── Formen wechseln ── */

  // Was in einer verborgenen Form noch spielt, verstummt.
  useEffect(() => {
    for (const [pane, active] of [
      [audioPane.current, mode === "audio"],
      [videoPane.current, mode === "video"],
    ] as const) {
      if (!pane || active) continue;
      pane.querySelectorAll<HTMLMediaElement>("audio, video").forEach((element) => element.pause());
    }
  }, [mode]);

  useEffect(() => {
    if (autoFocus && mode === "text") textRef.current?.focus({ preventScroll: true });
    // nur beim Erscheinen – beim Wechsel der Form bleibt der Fokus auf dem Umschalter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── Teilen ── */

  function onRecorderChange(kind: "audio" | "video", next: RecorderState) {
    if (kind === "audio") setAudio(next);
    else setVideo(next);
    // Wartet „Teilen“ auf diese Aufnahme und sie kommt nicht (verworfen, neu begonnen, gescheitert), endet das Warten.
    if (waiting && (next.status === "idle" || next.status === "recording" || next.status === "failed")) {
      setWaiting(false);
      if (next.status === "failed") setLocalError("Die Aufnahme ist nicht auf dem Server angekommen. Versuch es erneut oder nimm sie neu auf.");
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (pending) {
      event.preventDefault();
      return;
    }
    const check = checkShare({ mode, text, caption, recording: current.status });
    if (check.ok) {
      setLocalError(null);
      setWaiting(false);
      // Von jetzt an gehört die Aufnahme vielleicht schon zu einem Beitrag: sie wird nicht mehr
      // verworfen, auch nicht beim Schließen – es sei denn, der Server lehnt das Teilen ab.
      if (mode !== "text" && current.mediaId) {
        keepRecording(current.mediaId);
        sharing.current = current.mediaId;
      }
      sending.current = true;
      submit(event);
      return;
    }
    event.preventDefault();
    if (check.wait) {
      setLocalError(null);
      setWaiting(true);
      return;
    }
    setWaiting(false);
    setLocalError(check.message);
    if (check.focus === "text") textRef.current?.focus();
    if (check.focus === "caption") captionRef.current?.focus();
  }

  // Die Antwort ist da (oder die Meldung, dass keine kam): „Teilen“ ist nicht mehr unterwegs. Hat der
  // Server das Teilen abgelehnt oder gar nicht erreicht, ist die Aufnahme weiter ungeteilt und lässt
  // sich wieder verwerfen.
  useEffect(() => {
    sending.current = false;
    if (state.ok || !sharing.current) return;
    releaseRecording(sharing.current);
    sharing.current = null;
  }, [state]);

  // Die Aufnahme ist da: jetzt teilen, worauf „Teilen“ gewartet hat – außer, außen ist gerade die
  // Rückfrage offen: Wer dort „Verwerfen“ wählt, soll nicht inzwischen veröffentlicht haben.
  useEffect(() => {
    if (waiting && current.status === "ready" && !pending && !holdShare) formRef.current?.requestSubmit();
  }, [waiting, current.status, pending, holdShare, formRef]);

  function onShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Cmd/Strg + Eingabe teilt; die Eingabetaste allein macht im Gedanken eine neue Zeile.
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  function onCaptionKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Die Beschreibung ist eine Zeile: die Eingabetaste teilt, wie in einem einzeiligen Feld.
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  // Nach dem Teilen: die andere, ungeteilte Aufnahme entfernen und nach außen melden. Der
  // Rekorder der geteilten Aufnahme wird nur abgebaut – zurücksetzen würde sie löschen.
  const reported = useRef(false);
  useEffect(() => {
    if (!done || !state.postId || reported.current) return;
    reported.current = true;
    if (mode !== "audio" && audio.mediaId) discardRecording(audio.mediaId);
    if (mode !== "video" && video.mediaId) discardRecording(video.mediaId);
    drafts.clear(key);
    onShared({ postId: state.postId, href: afterShareHref(state.postId, replyTo), isReply });
  }, [done, state.postId, mode, audio.mediaId, video.mediaId, drafts, key, onShared, replyTo, isReply]);

  if (done) {
    return (
      <div className={cx("composer", `composer--${variant}`, "composer--done")}>
        <p className="composer__sent" role="status">
          {isReply ? "Deine Antwort ist geteilt." : "Deine Thinkle ist geteilt."}
        </p>
      </div>
    );
  }

  const serverError = !state.ok && state.message ? state.message : null;
  const error = localError ?? serverError;
  // Ohne Inhalt ist „Teilen“ matt; fehlt nur noch etwas (Beschreibung, Upload), erklärt ein Tipp darauf, was.
  // Matt (und damit nicht antippbar) wird der Knopf erst, wenn die Skripte laufen: ohne sie weiß
  // die Seite nicht, ob etwas im Feld steht – dann prüft der Server.
  const nothingYet = mode === "text" ? thought.empty : current.status === "idle" || current.status === "recording";
  const showCaption = mode !== "text" && current.status !== "idle" && current.status !== "recording";
  const SectionHeading = variant === "sheet" ? "h3" : "h2";
  const liveCount = counterAnnouncement(mode === "text" ? thought : showCaption ? captionCount : { left: 1, show: false, over: false });

  return (
    <form {...form} className={cx("composer", `composer--${variant}`)} onSubmit={onSubmit} aria-label={isReply ? replyTo.label : "Thinkle erstellen"} noValidate>
      <input type="hidden" name="kind" value={mode} />
      <input type="hidden" name="viewerId" value={viewerId} />
      {isReply ? <input type="hidden" name="replyToId" value={replyTo.id} /> : null}
      {mode !== "text" && current.mediaId ? <input type="hidden" name="mediaId" value={current.mediaId} /> : null}

      <div className="mode composer__body">
        {isReply ? (
          <div className="re">
            <Avatar name={replyTo.author.displayName} userId={replyTo.author.id} avatarVersion={replyTo.author.avatarVersion} size={28} />
            <p className="re__text">
              <span className="re__label">{replyTo.label}</span>
              {replyTo.excerpt ? <span className="re__quote">{replyTo.excerpt}</span> : null}
            </p>
          </div>
        ) : null}
        {replyMissing ? (
          <Notice className="composer__note">Der Beitrag, auf den du antworten wolltest, ist nicht mehr verfügbar. Was du hier teilst, steht als eigene Thinkle im Denkraum.</Notice>
        ) : null}

        <section className="composer__pane" hidden={mode !== "text"} aria-label="Text">
          <ThoughtBubble
            value={text}
            onChange={(value) => {
              setText(value);
              if (localError) setLocalError(null);
            }}
            onKeyDown={onShortcut}
            count={thought}
            hue={hue}
            active={mode === "text"}
            label={isReply ? "Deine Antwort" : "Dein Gedanke"}
            placeholder={isReply ? "Was antwortest du?" : "Was geht dir durch den Kopf?"}
            inputRef={textRef}
            errorId={error && mode === "text" ? messageId : undefined}
          />
        </section>

        {audioMounted ? (
          <section className="composer__pane" hidden={mode !== "audio"} aria-label="Audio" ref={audioPane}>
            <AudioRecorder ref={audioRecorder} onChange={(next) => onRecorderChange("audio", next)} hue={hue} />
          </section>
        ) : null}
        {videoMounted ? (
          <section className="composer__pane" hidden={mode !== "video"} aria-label="Video" ref={videoPane}>
            <VideoRecorder ref={videoRecorder} onChange={(next) => onRecorderChange("video", next)} hue={hue} />
          </section>
        ) : null}

        {showCaption ? (
          <div className="composer__caption">
            <Textarea
              ref={captionRef}
              name="body"
              label="Worum geht es?"
              rows={2}
              value={caption}
              onChange={(event) => {
                setCaption(event.target.value);
                if (localError) setLocalError(null);
              }}
              onKeyDown={onCaptionKey}
              placeholder="Ein Satz genügt."
              help={
                captionCount.show ? (
                  <span className={cx("composer__left", captionCount.over && "is-over")}>
                    <span className="num">{captionCount.used}</span>/{limits.captionChars} Zeichen
                  </span>
                ) : (
                  `Der Satz steht als Text bei ${mode === "video" ? "deinem Video" : "deiner Aufnahme"} – für alle, die gerade nicht ${mode === "video" ? "zusehen" : "zuhören"} können.`
                )
              }
              aria-describedby={error ? messageId : undefined}
              aria-invalid={captionCount.over || undefined}
              aria-required="true"
              autoComplete="off"
              enterKeyHint="send"
              className="composer__captionfield"
            />
          </div>
        ) : null}

        {/* Bei Audio und Video erst, wenn es eine Aufnahme gibt: vorher gehört die Fläche dem Rekorder. */}
        {isReply || (mode !== "text" && !showCaption) ? null : (
          <div className={cx("pick", showAllTopics && "pick--all")}>
            <div className="pick__head">
              <SectionHeading className="sectionlabel" id={topicsId}>
                Themen <span className="pick__hint">· bis zu {limits.topicsPerPost}</span>
              </SectionHeading>
              {topics.length > offered.length || showAllTopics ? (
                <button type="button" className="pick__more" aria-expanded={showAllTopics} onClick={() => setShowAllTopics((all) => !all)}>
                  {showAllTopics ? "Nur Vorschläge" : `Alle ${topics.length} Themen`}
                </button>
              ) : null}
            </div>
            <TopicBubblePicker
              topics={offered}
              value={choice.selected}
              onChange={(ids) => {
                setChoice((previous) => chooseByHand(previous, ids));
                setPickedByHand(true);
              }}
              max={limits.topicsPerPost}
              size="s"
              label={`Themen wählen, höchstens ${limits.topicsPerPost}`}
              className="pick__bubbles"
            />
          </div>
        )}
      </div>

      <div className="composer__dock">
        <div className="composer__msg" id={messageId}>
          {error ? (
            <Notice tone="error">{error}</Notice>
          ) : waiting ? (
            <Notice>
              {mode === "video" ? "Das Video" : "Die Aufnahme"} wird noch {current.status === "uploading" ? "hochgeladen" : "vorbereitet"}. Sobald {mode === "video" ? "es" : "sie"} bereit ist, wird {isReply ? "deine Antwort" : "deine Thinkle"} geteilt.
            </Notice>
          ) : null}
        </div>
        <p className="visually-hidden" role="status">
          {liveCount}
        </p>

        <footer className="sheet__foot composer__foot">
          <p className="sheet__hint" aria-hidden="true">
            <kbd>{shortcutKey}</kbd>
            <kbd>Enter</kbd> teilt
          </p>
          <SubmitButton busy={waiting} className="composer__share" {...(hydrated && nothingYet && !waiting && !pending ? { "aria-disabled": true } : {})}>
            {isReply ? "Antwort teilen" : "Teilen"}
          </SubmitButton>
        </footer>
      </div>
    </form>
  );
}
