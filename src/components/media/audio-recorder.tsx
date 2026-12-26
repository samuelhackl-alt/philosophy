"use client";

import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { cx, vars } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/notice";
import { formatDuration, spokenDuration } from "@/lib/format";
import { maxDurationText } from "@/lib/media/rules";
import type { MediaView } from "@/server/posts/types";

import { AudioPlayer } from "./audio-player";
import { LiveLevel } from "./live-level";
import { Dial, FileChoice, ProblemNotice, StatusLine, StopButton, TakeActions, useStepFocus } from "./recorder-parts";
import { type RecorderProps, useRecorder } from "./use-recorder";

type AudioRecorderProps = RecorderProps & {
  /** Farbton der Blase (0–359), z. B. der des ersten Themas */
  hue?: number;
};

/**
 * Nimmt eine Audio-Thinkle auf: Start → läuft (Pegel, Zeit, Restzeit) → Stopp → anhören, neu
 * aufnehmen oder verwerfen. Sobald die Aufnahme steht, wird sie hochgeladen und vorbereitet; der
 * Stand geht über `onChange` nach oben ({ mediaId, status, error, media }). Kann der Browser nicht
 * aufnehmen, bleibt „Datei auswählen“.
 */
export function AudioRecorder({ onChange, ref, className, hue = 215 }: AudioRecorderProps) {
  const recorder = useRecorder("audio", { onChange, ref });
  const { capture, take, upload } = recorder;
  const live = capture.phase === "recording" || capture.phase === "finishing";
  const limitText = formatDuration(capture.limitMs);

  // Der Fokus folgt den Schritten: Start → Stopp → Player.
  const rootRef = useRef<HTMLDivElement | null>(null);
  useStepFocus(rootRef, live ? "live" : take ? "done" : "start");

  // Zum Anhören vor dem Teilen: die Aufnahme aus dem Browser; bei gewählten Dateien die fertige vom Server.
  const preview: MediaView | null = take
    ? take.previewUrl
      ? { id: "vorschau", kind: "audio", durationMs: take.durationMs, width: null, height: null, peaks: take.peaks, hasPoster: false, status: "ready" }
      : upload.media
    : null;

  return (
    <div ref={rootRef} className={cx("rec", "mrec", "mrec--audio", take && !live && "is-done", className)}>
      <StatusLine recorder={recorder} idleText="Mikrofon ist aus" busyText="Mikrofon wird freigegeben …" />

      {take && !live ? (
        <div className="rec__done mrec__done">
          {preview ? (
            <div className="mrec__listen">
              <AudioPlayer media={preview} description="deine Aufnahme, noch nicht geteilt" src={take.previewUrl ?? undefined} />
            </div>
          ) : null}
          <TakeActions recorder={recorder} kind="audio" />
        </div>
      ) : (
        <>
          <div className="rec__stage">
            {capture.phase === "recording" ? (
              <>
                <span className="rec__level" aria-hidden="true" />
                <span className="rec__level" aria-hidden="true" />
              </>
            ) : null}
            <Dial ratio={live ? capture.elapsedMs / capture.limitMs : null} />
            <div className="rec__bubble glass glass--m" style={vars({ "--h": hue })}>
              {live ? (
                <>
                  <span className="rec__time num" role="timer" aria-label={`${spokenDuration(capture.elapsedMs)} aufgenommen`}>
                    {formatDuration(capture.elapsedMs)}
                  </span>
                  <LiveLevel meter={capture.meter} />
                  <span className="rec__max">
                    noch <span className="num">{formatDuration(capture.remainingMs)}</span>
                  </span>
                </>
              ) : (
                <>
                  <Icon name="mic" className="rec__cam" />
                  <span className="rec__max">
                    höchstens <span className="num">{limitText}</span>
                  </span>
                </>
              )}
            </div>
          </div>

          {live ? (
            <StopButton onStop={() => capture.stop("user")} disabled={capture.phase !== "recording"} />
          ) : (
            <>
              <p className="rec__hint">Sprich einfach los. Höchstens {maxDurationText("audio")}.</p>
              {capture.problem ? <ProblemNotice problem={capture.problem} /> : null}
              {capture.notice && !capture.problem ? <Notice className="mrec__notice">{capture.notice}</Notice> : null}
              <div className="rec__done mrec__start">
                {!capture.problem || capture.problem.canRetry ? (
                  <Button variant="primary" wide icon="mic" busy={capture.phase === "requesting"} onClick={() => void capture.acquire()}>
                    {capture.problem ? "Noch einmal versuchen" : "Aufnahme starten"}
                  </Button>
                ) : null}
                <FileChoice kind="audio" onPick={recorder.pickFile} variant={capture.problem && !capture.problem.canRetry ? "secondary" : "quiet"}>
                  Datei auswählen
                </FileChoice>
              </div>
            </>
          )}
        </>
      )}

      <p className="visually-hidden" aria-live="polite">
        {capture.announcement}
      </p>
    </div>
  );
}
