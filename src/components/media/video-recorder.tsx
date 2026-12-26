"use client";

import { type SyntheticEvent, useCallback, useEffect, useRef, useState } from "react";

import { Button, IconButton } from "@/components/ui/button";
import { cx, vars } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/notice";
import { formatDuration, spokenDuration } from "@/lib/format";
import { maxDurationText } from "@/lib/media/rules";
import type { MediaView } from "@/server/posts/types";

import { Dial, FileChoice, ProblemNotice, StatusLine, TakeActions, useCoarsePointer, useStepFocus } from "./recorder-parts";
import { type RecorderProps, useRecorder } from "./use-recorder";
import { VideoPlayer } from "./video-player";

type VideoRecorderProps = RecorderProps & {
  /** Farbton der Blase (0–359), z. B. der des ersten Themas */
  hue?: number;
};

/**
 * Nimmt eine Video-Thinkle auf: Kamera einschalten (vorn, gespiegelte Vorschau, umschaltbar) →
 * Aufnahme starten → Stopp → ansehen, neu aufnehmen oder verwerfen. Sobald die Aufnahme steht,
 * wird sie hochgeladen und vorbereitet; der Stand geht über `onChange` nach oben. Kann der
 * Browser nicht aufnehmen, bleiben die Kamera-App des Telefons und „Datei auswählen“.
 */
export function VideoRecorder({ onChange, ref, className, hue = 215 }: VideoRecorderProps) {
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const recorder = useRecorder("video", { onChange, ref, previewRef });
  const { capture, take, upload } = recorder;
  const coarse = useCoarsePointer();
  const live = capture.phase === "recording" || capture.phase === "finishing";
  const camera = capture.phase === "ready" || live;

  // Der Fokus folgt den Schritten: Kamera einschalten → Aufnahme starten → Stopp → Player.
  const rootRef = useRef<HTMLDivElement | null>(null);
  useStepFocus(rootRef, live ? "live" : camera ? "camera" : take ? "done" : "start");

  // Der Rahmen nimmt das Seitenverhältnis der Kamera an: was man sieht, wird aufgenommen.
  const [ratio, setRatio] = useState(3 / 4);
  const measure = useCallback((event: SyntheticEvent<HTMLVideoElement>) => {
    const { videoWidth, videoHeight } = event.currentTarget;
    if (videoWidth > 0 && videoHeight > 0) setRatio(videoWidth / videoHeight);
  }, []);

  // Die Vorschau zeigt den Strom der Kamera. Stumm – sonst hörte man sich selbst.
  useEffect(() => {
    const video = previewRef.current;
    if (!video) return;
    if (capture.stream) {
      video.muted = true;
      video.srcObject = capture.stream;
      void video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }
  }, [capture.stream, camera]);

  const preview: MediaView | null = take
    ? take.previewUrl
      ? { id: "vorschau", kind: "video", durationMs: take.durationMs, width: take.width, height: take.height, peaks: null, hasPoster: false, status: "ready" }
      : upload.media
    : null;

  return (
    <div ref={rootRef} className={cx("rec", "mrec", "mrec--video", take && !live && "is-done", className)}>
      <StatusLine recorder={recorder} idleText={camera ? "Kamera ist an" : "Kamera ist aus"} busyText="Kamera wird freigegeben …" />

      {take && !camera ? (
        <div className="rec__done mrec__done">
          {preview ? (
            <div className="mrec__watch">
              <VideoPlayer media={preview} description="dein Video, noch nicht geteilt" src={take.previewUrl ?? undefined} poster={take.posterUrl ?? undefined} />
            </div>
          ) : null}
          <TakeActions recorder={recorder} kind="video" />
        </div>
      ) : camera ? (
        <div className="mrec__frame" style={vars({ "--ar": ratio.toFixed(4) })}>
          <video
            ref={previewRef}
            className={cx("mrec__preview", capture.facing === "user" && "is-mirrored")}
            autoPlay
            muted
            playsInline
            data-exclusive="off"
            aria-label="Vorschau deiner Kamera"
            onLoadedMetadata={measure}
            onResize={measure}
          />
          {live ? (
            <>
              <p className="mrec__clock">
                <i className="live__dot" aria-hidden="true" />
                <span className="num" role="timer" aria-label={`${spokenDuration(capture.elapsedMs)} aufgenommen`}>
                  {formatDuration(capture.elapsedMs)}
                </span>
                <span className="mrec__left">
                  noch <span className="num">{formatDuration(capture.remainingMs)}</span>
                </span>
              </p>
              <div className="mrec__dock">
                <button className="rec__stop mrec__stop" type="button" onClick={() => capture.stop("user")} disabled={capture.phase !== "recording"} aria-label="Aufnahme stoppen">
                  <Icon name="stop" />
                </button>
                <span className="mrec__docklabel" aria-hidden="true">
                  Stopp
                </span>
              </div>
              <i className="mrec__progress" aria-hidden="true" style={vars({ "--p": `${Math.min(100, (capture.elapsedMs / capture.limitMs) * 100).toFixed(1)}%` })} />
            </>
          ) : (
            <>
              <IconButton className="mrec__chip mrec__off" icon="x" label="Kamera ausschalten" onClick={capture.cancel} />
              {capture.cameraCount > 1 ? <IconButton className="mrec__chip mrec__switch" icon="kamerawechsel" label="Kamera wechseln" onClick={() => void capture.switchCamera()} /> : null}
              <div className="mrec__dock">
                <Button variant="primary" icon="video" onClick={capture.begin}>
                  Aufnahme starten
                </Button>
                <span className="mrec__docklabel">
                  höchstens <span className="num">{formatDuration(capture.limitMs)}</span>
                </span>
              </div>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="rec__stage">
            <Dial ratio={null} />
            <div className="rec__bubble glass glass--m" style={vars({ "--h": hue })}>
              <Icon name="video" className="rec__cam" />
              <span className="rec__max">
                höchstens <span className="num">{formatDuration(capture.limitMs)}</span>
              </span>
            </div>
          </div>
          <p className="rec__hint">Zeig, worüber du nachdenkst. Höchstens {maxDurationText("video")}.</p>
          {capture.problem ? <ProblemNotice problem={capture.problem} /> : null}
          {capture.notice && !capture.problem ? <Notice className="mrec__notice">{capture.notice}</Notice> : null}
          <div className="rec__done mrec__start">
            {!capture.problem || capture.problem.canRetry ? (
              <Button variant="primary" wide icon="video" busy={capture.phase === "requesting"} onClick={() => void capture.acquire()}>
                {capture.problem ? "Noch einmal versuchen" : "Kamera einschalten"}
              </Button>
            ) : null}
            {capture.problem && coarse ? (
              <FileChoice kind="video" onPick={recorder.pickFile} capture variant="secondary">
                Mit der Kamera-App aufnehmen
              </FileChoice>
            ) : null}
            <FileChoice kind="video" onPick={recorder.pickFile} variant={capture.problem && !capture.problem.canRetry && !coarse ? "secondary" : "quiet"}>
              Datei auswählen
            </FileChoice>
          </div>
        </>
      )}

      <p className="visually-hidden" aria-live="polite">
        {capture.announcement}
      </p>
    </div>
  );
}
