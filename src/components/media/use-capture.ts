"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import { checkCaptureSupport, describeCaptureError, EMPTY_TAKE, INTERRUPTED_NOTICE, type CaptureProblem } from "@/lib/media/capture-problems";
import { pauseAllPlayback } from "@/lib/media/exclusive-playback";
import { createAudioContextInGesture, createLevelMeter, type LevelMeter } from "@/lib/media/level-meter";
import { peaksFromLevels } from "@/lib/media/peaks";
import { blobTypeFor, pickRecordingFormat, RECORDING_BITRATES } from "@/lib/media/recording-format";
import { maxDurationText, maxSeconds, type MediaKind } from "@/lib/media/rules";
import { keepScreenAwake, type WakeLockHandle } from "@/lib/media/wake-lock";

/**
 * Alles, was eine Aufnahme braucht und keine Oberfläche ist: Erlaubnis, MediaRecorder, Zeitgeber,
 * Pegel, Bildschirm wach halten, Aufräumen. <AudioRecorder> und <VideoRecorder> sind dünne Hüllen
 * darum.
 *
 * Phasen:  idle → requesting → [ready →] recording → finishing → (onTake)
 *          „ready“ gibt es nur bei Video: erst die Vorschau der Kamera, dann der Start.
 */
export type CapturePhase = "idle" | "requesting" | "ready" | "recording" | "finishing";
export type StopReason = "user" | "limit" | "interrupted" | "error";
export type Facing = "user" | "environment";

/** Eine fertige Aufnahme, noch im Browser. */
export type Take = {
  kind: MediaKind;
  blob: Blob;
  /** gemessene Dauer – der Server ermittelt später die genaue */
  durationMs: number;
  /** Wellenform aus den Pegeln während der Aufnahme, oder `null` ohne Web Audio */
  peaks: number[] | null;
  /** nur Video: Maße und ein Bild aus der Vorschau (Blob-Adresse; gibt der Aufrufer wieder frei) */
  width: number | null;
  height: number | null;
  posterUrl: string | null;
  /** gesetzt, wenn die Aufnahme nicht von Hand beendet wurde */
  notice: string | null;
};

export type UseCaptureOptions = {
  kind: MediaKind;
  /** Vorschau der Kamera (Video): daraus entstehen Standbild und Maße */
  previewRef?: RefObject<HTMLVideoElement | null>;
  onTake: (take: Take) => void;
};

/** Für Sprache eingestellt. Was ein Browser nicht kennt, übergeht er. */
const SPEECH_AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: { ideal: 1 } };

/** Ein Gesicht: 720p mit 30 Bildern genügt und hält den Upload klein. `ideal`, damit jede Kamera passt. */
function videoConstraints(facing: Facing, deviceId?: string): MediaTrackConstraints {
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } }),
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30, max: 30 },
  };
}

/** Jede Sekunde ein Stück: eine unterbrochene Aufnahme hat dann trotzdem Daten. */
const TIMESLICE_MS = 1000;
const TICK_MS = 200;

function stopTracks(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

/** Bild aus der laufenden Vorschau als JPEG-Blob-Adresse; `null`, wenn es (noch) kein Bild gibt. */
function captureFrame(video: HTMLVideoElement): Promise<string | null> {
  return new Promise((resolve) => {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      resolve(null);
      return;
    }
    try {
      const scale = Math.min(1, 720 / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const context = canvas.getContext("2d");
      if (!context) {
        resolve(null);
        return;
      }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : null), "image/jpeg", 0.8);
    } catch {
      resolve(null);
    }
  });
}

export function useCapture({ kind, previewRef, onTake }: UseCaptureOptions) {
  const limitMs = maxSeconds(kind) * 1000;

  const [phase, setPhaseState] = useState<CapturePhase>("idle");
  const [problem, setProblem] = useState<CaptureProblem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [meter, setMeter] = useState<LevelMeter | null>(null);
  const [facing, setFacing] = useState<Facing>("user");
  const [cameraCount, setCameraCount] = useState(0);

  const phaseRef = useRef<CapturePhase>("idle");
  const mountedRef = useRef(true);
  /** Zählt die Fragen nach Mikrofon und Kamera – und jedes Abbrechen: Eine Antwort gilt nur, solange ihre Zahl noch stimmt. */
  const requestRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const meterRef = useRef<LevelMeter | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const requestedTypeRef = useRef("");
  const startedAtRef = useRef(0);
  const stoppedAtRef = useRef(0);
  const stopReasonRef = useRef<StopReason>("user");
  const discardRef = useRef(false);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const posterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeRef = useRef<WakeLockHandle | null>(null);
  const posterRef = useRef<string | null>(null);
  const sizeRef = useRef<{ width: number; height: number } | null>(null);
  const facingRef = useRef<Facing>("user");
  const deviceIdRef = useRef<string | undefined>(undefined);
  const warnedRef = useRef(false);
  const onTakeRef = useRef(onTake);
  useEffect(() => {
    onTakeRef.current = onTake;
  });

  const setPhase = useCallback((next: CapturePhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  /** Die Phase in diesem Augenblick – `phase` selbst stimmt erst, wenn React das nächste Mal gezeichnet hat. */
  const currentPhase = useCallback(() => phaseRef.current, []);

  /** Gibt Mikrofon und Kamera frei, schließt den AudioContext, lässt den Bildschirm wieder schlafen. */
  const release = useCallback(() => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    if (posterTimerRef.current) clearTimeout(posterTimerRef.current);
    posterTimerRef.current = null;
    wakeRef.current?.release();
    wakeRef.current = null;
    stopTracks(streamRef.current);
    streamRef.current = null;
    void meterRef.current?.dispose();
    meterRef.current = null;
    if (mountedRef.current) {
      setStream(null);
      setMeter(null);
    }
  }, []);

  const dropPoster = useCallback(() => {
    if (posterRef.current) URL.revokeObjectURL(posterRef.current);
    posterRef.current = null;
  }, []);

  const finish = useCallback(
    (recorder: MediaRecorder) => {
      const timerMs = Math.max(0, (stoppedAtRef.current || performance.now()) - startedAtRef.current);
      const levels = meterRef.current?.stopCollecting() ?? [];
      const chunks = chunksRef.current;
      chunksRef.current = [];
      recorderRef.current = null;
      // Zuerst die Geräte freigeben: die Aufnahmeanzeige erlischt, und iOS spielt wieder in
      // normaler Lautstärke über den Lautsprecher ab.
      release();
      if (discardRef.current || !mountedRef.current) {
        dropPoster();
        return;
      }

      const blob = new Blob(chunks, { type: blobTypeFor(kind, recorder.mimeType, requestedTypeRef.current) });
      if (blob.size === 0) {
        dropPoster();
        setProblem(EMPTY_TAKE);
        setPhase("idle");
        return;
      }

      const reason = stopReasonRef.current;
      const takeNotice =
        reason === "limit" ? `Die längste Aufnahme dauert ${maxDurationText(kind)} – hier endet sie.` : reason === "interrupted" || reason === "error" ? INTERRUPTED_NOTICE : null;
      const take: Take = {
        kind,
        blob,
        durationMs: Math.min(limitMs, Math.round(timerMs)),
        peaks: kind === "audio" && levels.length > 0 ? peaksFromLevels(levels) : null,
        width: sizeRef.current?.width ?? null,
        height: sizeRef.current?.height ?? null,
        posterUrl: posterRef.current,
        notice: takeNotice,
      };
      posterRef.current = null;
      setNotice(takeNotice);
      setPhase("idle");
      setAnnouncement("Aufnahme beendet.");
      onTakeRef.current(take);
    },
    [dropPoster, kind, limitMs, release, setPhase],
  );

  const stop = useCallback(
    (reason: StopReason = "user") => {
      const recorder = recorderRef.current;
      if (!recorder || recorder.state === "inactive" || phaseRef.current !== "recording") return;
      stopReasonRef.current = reason;
      stoppedAtRef.current = performance.now();
      if (tickRef.current) clearInterval(tickRef.current);
      tickRef.current = null;
      setPhase("finishing");
      try {
        // Das stop-Ereignis (nach dem letzten Stück Daten) ruft finish().
        recorder.stop();
      } catch {
        finish(recorder);
      }
    },
    [finish, setPhase],
  );

  const begin = useCallback(() => {
    const active = streamRef.current;
    if (!active || recorderRef.current) return;

    const format = pickRecordingFormat(kind);
    requestedTypeRef.current = format.mimeType;
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(active, { ...(format.mimeType ? { mimeType: format.mimeType } : {}), ...RECORDING_BITRATES[kind] });
    } catch {
      try {
        // Manche Browser lehnen Bitraten ab oder ein Format, das sie eben noch zugesagt haben.
        requestedTypeRef.current = "";
        recorder = new MediaRecorder(active);
      } catch (error) {
        release();
        setProblem(describeCaptureError(error, kind));
        setPhase("idle");
        return;
      }
    }

    recorderRef.current = recorder;
    chunksRef.current = [];
    discardRef.current = false;
    warnedRef.current = false;
    stoppedAtRef.current = 0;
    dropPoster();

    recorder.addEventListener("dataavailable", (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
    });
    recorder.addEventListener("stop", () => finish(recorder), { once: true });
    recorder.addEventListener("error", () => stop("error"));
    recorder.addEventListener(
      "start",
      () => {
        startedAtRef.current = performance.now();
      },
      { once: true },
    );

    try {
      recorder.start(TIMESLICE_MS);
    } catch (error) {
      recorderRef.current = null;
      release();
      setProblem(describeCaptureError(error, kind));
      setPhase("idle");
      return;
    }

    startedAtRef.current = performance.now();
    meterRef.current?.startCollecting();

    const preview = previewRef?.current;
    if (kind === "video" && preview) {
      sizeRef.current = preview.videoWidth ? { width: preview.videoWidth, height: preview.videoHeight } : null;
      // Standbild einen Moment nach dem Start – dann sitzt man ruhig.
      posterTimerRef.current = setTimeout(() => {
        void captureFrame(preview).then((url) => {
          if (url && recorderRef.current === recorder) {
            dropPoster();
            posterRef.current = url;
            if (!sizeRef.current && preview.videoWidth) sizeRef.current = { width: preview.videoWidth, height: preview.videoHeight };
          } else if (url) {
            URL.revokeObjectURL(url);
          }
        });
      }, 400);
    }

    setElapsedMs(0);
    setNotice(null);
    setPhase("recording");
    setAnnouncement(`Aufnahme läuft. Höchstens ${maxDurationText(kind)}.`);

    tickRef.current = setInterval(() => {
      const elapsed = performance.now() - startedAtRef.current;
      setElapsedMs(elapsed);
      if (!warnedRef.current && limitMs - elapsed <= 10_000 && limitMs > 15_000) {
        warnedRef.current = true;
        setAnnouncement("Noch 10 Sekunden.");
      }
      if (elapsed >= limitMs) stop("limit");
    }, TICK_MS);

    void keepScreenAwake().then((handle) => {
      if (recorderRef.current === recorder && recorder.state !== "inactive") wakeRef.current = handle;
      else handle.release();
    });
  }, [dropPoster, finish, kind, limitMs, previewRef, release, setPhase, stop]);

  /**
   * Fragt nach Mikrofon bzw. Kamera. MUSS direkt aus einem Klick aufgerufen werden: der
   * AudioContext für die Pegelanzeige entsteht hier, vor dem ersten `await`. Audio beginnt
   * sofort mit der Aufnahme; Video zeigt erst die Vorschau („ready“).
   */
  const acquire = useCallback(
    async (wanted?: { facing?: Facing; deviceId?: string }): Promise<boolean> => {
      if (phaseRef.current === "requesting" || phaseRef.current === "recording" || phaseRef.current === "finishing") return false;
      const unsupported = checkCaptureSupport(kind);
      if (unsupported) {
        setProblem(unsupported);
        return false;
      }

      const context = createAudioContextInGesture();
      const nextFacing = wanted?.facing ?? facingRef.current;
      setProblem(null);
      setNotice(null);
      pauseAllPlayback();
      // Immer nur eine Aufnahme zugleich (iOS kann keine zwei): die vorige zuerst freigeben.
      release();
      setPhase("requesting");
      // Die Erlaubnisfrage des Browsers kann lange offen stehen. Wurde inzwischen abgebrochen (eine Datei
      // gewählt, die Form gewechselt, das Blatt geschlossen), gilt ihre Antwort nicht mehr: Sonst begänne
      // mit „Erlauben“ ungefragt eine Aufnahme – über der gewählten Datei.
      const request = ++requestRef.current;
      const outdated = () => !mountedRef.current || request !== requestRef.current;

      let acquired: MediaStream;
      try {
        acquired = await navigator.mediaDevices.getUserMedia(
          kind === "video" ? { audio: SPEECH_AUDIO, video: videoConstraints(nextFacing, wanted?.deviceId) } : { audio: SPEECH_AUDIO, video: false },
        );
      } catch (error) {
        void context?.close().catch(() => {});
        if (outdated()) return false;
        setProblem(describeCaptureError(error, kind));
        setPhase("idle");
        return false;
      }

      if (outdated()) {
        stopTracks(acquired);
        void context?.close().catch(() => {});
        return false;
      }

      streamRef.current = acquired;
      meterRef.current = context ? createLevelMeter(context, acquired) : null;
      setStream(acquired);
      setMeter(meterRef.current);

      // Gerät abgezogen, Erlaubnis entzogen, oder iOS hat das Mikrofon weggenommen (Anruf, Siri).
      for (const track of acquired.getTracks()) {
        track.addEventListener("ended", () => {
          if (streamRef.current !== acquired) return;
          if (phaseRef.current === "recording") stop("interrupted");
          else if (phaseRef.current === "ready") {
            release();
            setPhase("idle");
            setNotice("Die Kamera ist nicht mehr verfügbar. Schalte sie wieder ein, um aufzunehmen.");
          }
        });
      }

      if (kind === "video") {
        const settings = acquired.getVideoTracks()[0]?.getSettings();
        facingRef.current = settings?.facingMode === "environment" ? "environment" : settings?.facingMode === "user" ? "user" : nextFacing;
        deviceIdRef.current = settings?.deviceId;
        setFacing(facingRef.current);
        // Die vollständige Liste gibt es erst nach der Erlaubnis.
        void navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => {
            if (mountedRef.current) setCameraCount(devices.filter((device) => device.kind === "videoinput").length);
          })
          .catch(() => {});
        setPhase("ready");
        setAnnouncement("Kamera ist an.");
      } else {
        begin();
      }
      return true;
    },
    [begin, kind, release, setPhase, stop],
  );

  /** Vorder- und Rückkamera am Telefon, nächste Kamera am Rechner. Nur in der Vorschau. */
  const switchCamera = useCallback(async () => {
    if (phaseRef.current !== "ready") return;
    const settings = streamRef.current?.getVideoTracks()[0]?.getSettings();
    if (settings?.facingMode) {
      await acquire({ facing: facingRef.current === "user" ? "environment" : "user" });
      return;
    }
    const cameras = (await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[])).filter((device) => device.kind === "videoinput");
    if (cameras.length < 2) return;
    const index = cameras.findIndex((camera) => camera.deviceId === deviceIdRef.current);
    const next = cameras[(index + 1) % cameras.length];
    if (next) await acquire({ deviceId: next.deviceId });
  }, [acquire]);

  /** Bricht ab, was gerade läuft (Vorschau oder Aufnahme), ohne eine Aufnahme zu liefern. */
  const cancel = useCallback(() => {
    requestRef.current += 1;
    discardRef.current = true;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        /* schon beendet */
      }
    }
    chunksRef.current = [];
    release();
    dropPoster();
    setNotice(null);
    setElapsedMs(0);
    setPhase("idle");
  }, [dropPoster, release, setPhase]);

  // Im Hintergrund schaltet der Browser das Mikrofon stumm (iOS) und bremst Zeitgeber: sauber beenden.
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden" && phaseRef.current === "recording") stop("interrupted");
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onHidden);
    };
  }, [stop]);

  // Beim Verlassen darf nichts Mikrofon oder Kamera behalten.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      discardRef.current = true;
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          /* schon beendet */
        }
      }
      release();
      dropPoster();
    };
  }, [dropPoster, release]);

  return {
    phase,
    problem,
    notice,
    /** Text für Screenreader (höfliche Live-Region) */
    announcement,
    elapsedMs,
    remainingMs: Math.max(0, limitMs - elapsedMs),
    limitMs,
    stream,
    meter,
    facing,
    cameraCount,
    currentPhase,
    acquire,
    begin,
    stop,
    cancel,
    switchCamera,
    clearProblem: () => setProblem(null),
    clearNotice: () => setNotice(null),
  };
}
