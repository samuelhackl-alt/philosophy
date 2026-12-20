"use client";

import { type ReactNode, useId, useSyncExternalStore } from "react";

import { Button, buttonClass } from "@/components/ui/button";
import { cx, vars } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/notice";
import type { CaptureProblem } from "@/lib/media/capture-problems";
import type { MediaKind } from "@/lib/media/rules";

import type { Recorder } from "./use-recorder";

/** Bausteine, die Audio- und Video-Rekorder teilen. */

const ACCEPT: Record<MediaKind, string> = {
  audio: "audio/*,.m4a,.mp3,.wav,.ogg,.oga,.opus,.webm,.mp4",
  video: "video/*,.mp4,.mov,.m4v,.webm",
};

/**
 * „Datei auswählen“ – ein Knopf, hinter dem ein Dateifeld liegt. Mit `capture` öffnet ein
 * Telefon direkt die Kamera-App (auch dann, wenn die Seite selbst nicht aufnehmen darf).
 */
export function FileChoice({
  kind,
  onPick,
  capture = false,
  variant = "quiet",
  children,
}: {
  kind: MediaKind;
  onPick: (file: File | null | undefined) => void;
  capture?: boolean;
  variant?: "quiet" | "secondary";
  children: ReactNode;
}) {
  const id = useId();
  return (
    <span className="mrec__file">
      <input
        id={id}
        className="mrec__fileinput"
        type="file"
        accept={ACCEPT[kind]}
        capture={capture ? "user" : undefined}
        onChange={(event) => {
          const input = event.currentTarget;
          onPick(input.files?.[0]);
          // Dieselbe Datei soll sich noch einmal wählen lassen.
          input.value = "";
        }}
      />
      <label htmlFor={id} className={buttonClass({ variant, wide: true })}>
        <Icon name={capture ? "video" : "hochladen"} />
        {children}
      </label>
    </span>
  );
}

const subscribeNever = () => () => {};

/** Telefon oder Tablett? Nur dort öffnet `capture` wirklich die Kamera-App. */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches,
    () => false,
  );
}

/** Meldung, wenn die Aufnahme nicht starten kann – mit dem, was man stattdessen tun kann. */
export function ProblemNotice({ problem }: { problem: CaptureProblem }) {
  return (
    <Notice tone="error" className="mrec__notice">
      <strong>{problem.title}.</strong> {problem.message}
    </Notice>
  );
}

/** Kreis um die Blase: zeigt, wie viel der erlaubten Zeit verbraucht ist. */
export function Dial({ ratio }: { ratio: number | null }) {
  return (
    <svg className="rec__dial" viewBox="0 0 220 220" aria-hidden="true" focusable="false">
      <circle className="dial__track" cx="110" cy="110" r="108" />
      {ratio !== null ? (
        <circle className="dial__value" cx="110" cy="110" r="108" pathLength={100} strokeDasharray="100 100" strokeDashoffset={(100 - Math.min(1, Math.max(0, ratio)) * 100).toFixed(2)} />
      ) : null}
    </svg>
  );
}

/** Die Zeile über der Bühne: was gerade geschieht. */
export function StatusLine({ recorder, idleText, busyText }: { recorder: Recorder; idleText: string; busyText: string }) {
  const { capture, upload, take } = recorder;
  let content: ReactNode;
  if (capture.phase === "recording" || capture.phase === "finishing") {
    content = (
      <>
        <i className="live__dot" aria-hidden="true" />
        <span>{capture.phase === "recording" ? "Aufnahme läuft" : "Aufnahme wird beendet …"}</span>
      </>
    );
  } else if (capture.phase === "requesting") {
    content = <span>{busyText}</span>;
  } else if (take && upload.status === "uploading") {
    content = (
      <span>
        Wird hochgeladen · <span className="num">{Math.round(upload.progress * 100)}</span>&nbsp;%
      </span>
    );
  } else if (take && upload.status === "processing") {
    content = <span>Wird vorbereitet …</span>;
  } else if (take && upload.status === "ready") {
    content = (
      <>
        <Icon name="check" size="s" />
        <span>Bereit zum Teilen</span>
      </>
    );
  } else if (take && upload.status === "failed") {
    content = (
      <>
        <Icon name="warnung" size="s" />
        <span>Nicht hochgeladen</span>
      </>
    );
  } else {
    content = <span>{idleText}</span>;
  }
  return (
    <p className={cx("rec__status", take && upload.status === "ready" && "is-ready", take && upload.status === "failed" && "is-failed")} role="status">
      {content}
    </p>
  );
}

/** Fortschritt des Hochladens als schmale Linie; beim Vorbereiten läuft sie ohne festen Wert. */
export function UploadBar({ recorder }: { recorder: Recorder }) {
  const { upload } = recorder;
  if (upload.status !== "uploading" && upload.status !== "processing") return null;
  const percent = Math.round(upload.progress * 100);
  return (
    <div
      className={cx("mrec__bar", upload.status === "processing" && "is-open")}
      role="progressbar"
      aria-label={upload.status === "uploading" ? "Aufnahme wird hochgeladen" : "Aufnahme wird vorbereitet"}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={upload.status === "uploading" ? percent : undefined}
      style={vars({ "--p": upload.status === "uploading" ? `${percent}%` : "100%" })}
    >
      <i />
    </div>
  );
}

/** Unter der fertigen Aufnahme: Hinweise, Fehler mit neuem Versuch, „Neu aufnehmen“ und „Verwerfen“. */
export function TakeActions({ recorder, kind }: { recorder: Recorder; kind: MediaKind }) {
  const { capture, upload, take } = recorder;
  if (!take) return null;
  return (
    <>
      <UploadBar recorder={recorder} />
      {capture.notice ? <Notice className="mrec__notice">{capture.notice}</Notice> : null}
      {upload.status === "failed" && upload.error ? (
        <Notice tone="error" className="mrec__notice">
          {upload.error}
        </Notice>
      ) : null}
      <div className="review mrec__review">
        {upload.status === "failed" && upload.canRetry ? (
          <Button variant="primary" icon="hochladen" onClick={recorder.retry}>
            Erneut versuchen
          </Button>
        ) : null}
        <Button variant="secondary" icon="neu" onClick={recorder.recordAgain}>
          Neu aufnehmen
        </Button>
        <Button variant="quiet" icon="loeschen" onClick={recorder.reset}>
          Verwerfen
        </Button>
      </div>
      {take.origin === "file" && upload.status !== "ready" && upload.status !== "failed" ? (
        <p className="mrec__filehint">
          {take.fileName ? <span className="mrec__filename">{take.fileName}</span> : null}
          {kind === "video" ? "Die Vorschau erscheint, sobald das Video vorbereitet ist." : "Du kannst die Aufnahme anhören, sobald sie vorbereitet ist."}
        </p>
      ) : null}
    </>
  );
}

/** Der große runde Stopp-Knopf mit seiner Beschriftung. */
export function StopButton({ onStop, disabled }: { onStop: () => void; disabled: boolean }) {
  return (
    <div className="rec__live">
      <button className="rec__stop" type="button" onClick={onStop} disabled={disabled} aria-label="Aufnahme stoppen">
        <Icon name="stop" />
      </button>
      <p className="rec__stoplabel" aria-hidden="true">
        Stopp
      </p>
    </div>
  );
}
