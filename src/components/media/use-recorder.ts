"use client";

import { type RefObject, useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";

import { toMediaView } from "@/lib/media/api";
import { readDurationSeconds } from "@/lib/media/duration";
import { exceedsMaxDuration, holdsRecording, isCapturing, maxBytes, maxBytesText, type MediaKind, tooLongMessage } from "@/lib/media/rules";
import { discardRecording, UploadError, uploadRecording, waitUntilProcessed } from "@/lib/media/upload";
import type { MediaView } from "@/server/posts/types";

import { type Take, useCapture } from "./use-capture";

/**
 * Der Weg einer Aufnahme vom Mikrofon bis „bereit zum Teilen“ – gemeinsam für Audio und Video.
 * Sobald eine Aufnahme fertig ist (oder eine Datei gewählt wurde), wird sie hochgeladen und der
 * Stand abgefragt, bis der Server sie umgewandelt hat. Währenddessen kann man sie schon anhören
 * und die Beschreibung schreiben.
 */
export type RecorderStatus =
  /** nichts aufgenommen */
  | "idle"
  /** die Aufnahme läuft gerade */
  | "recording"
  | "uploading"
  /** hochgeladen; der Server wandelt um */
  | "processing"
  /** bereit zum Teilen: `mediaId` an `createThinkle` übergeben */
  | "ready"
  | "failed";

/** Das meldet ein Rekorder nach oben, sobald sich etwas ändert. */
export type RecorderState = {
  /** Kennung der Aufnahme auf dem Server; gesetzt ab „processing“ */
  mediaId: string | null;
  status: RecorderStatus;
  /** bei „failed“: was schiefging und was man tun kann */
  error: string | null;
  /** bei „ready“: die fertige Aufnahme, wie sie später im Beitrag erscheint */
  media: MediaView | null;
};

/**
 * Über `ref` erreichbar: `reset()` verwirft die Aufnahme und stellt den Anfang wieder her.
 * `busy()` sagt, ob gerade aufgenommen wird oder eine Aufnahme vorliegt (auch eine gescheiterte),
 * `capturing()`, ob in diesem Augenblick aufgenommen wird – beide sofort: `onChange` meldet dasselbe
 * erst einen Durchlauf später nach oben.
 */
export type RecorderHandle = { reset(): void; busy(): boolean; capturing(): boolean };

export type RecorderProps = {
  /** wird bei jeder Änderung von Stand, Kennung oder Fehler aufgerufen */
  onChange?: (state: RecorderState) => void;
  ref?: Ref<RecorderHandle>;
  className?: string;
};

/** Die Aufnahme, wie sie im Browser vorliegt. */
export type LocalTake = {
  blob: Blob;
  origin: "recorded" | "file";
  /** Blob-Adresse zum Anhören vor dem Teilen; `null` bei gewählten Dateien (die spielt nicht jeder Browser) */
  previewUrl: string | null;
  posterUrl: string | null;
  durationMs: number;
  peaks: number[] | null;
  width: number | null;
  height: number | null;
  fileName: string | null;
};

type UploadState = {
  status: "idle" | "uploading" | "processing" | "ready" | "failed";
  /** 0–1 während „uploading“ */
  progress: number;
  mediaId: string | null;
  media: MediaView | null;
  error: string | null;
  /** Lohnt „Erneut versuchen“ mit derselben Aufnahme? */
  canRetry: boolean;
  /** bei „failed“: Der Server hat die Datei bekommen und abgelehnt („Nicht angenommen“ statt „Nicht hochgeladen“). */
  declined: boolean;
};

const IDLE: UploadState = { status: "idle", progress: 0, mediaId: null, media: null, error: null, canRetry: false, declined: false };

export function useRecorder(kind: MediaKind, { onChange, ref, previewRef }: { onChange?: (state: RecorderState) => void; ref?: Ref<RecorderHandle>; previewRef?: RefObject<HTMLVideoElement | null> }) {
  const [take, setTake] = useState<LocalTake | null>(null);
  const [upload, setUpload] = useState<UploadState>(IDLE);

  const takeRef = useRef<LocalTake | null>(null);
  const uploadRef = useRef<UploadState>(IDLE);
  const abortRef = useRef<AbortController | null>(null);
  const runRef = useRef(0);

  const update = useCallback((next: UploadState) => {
    uploadRef.current = next;
    setUpload(next);
  }, []);

  const releaseTake = useCallback(() => {
    const current = takeRef.current;
    if (current?.previewUrl) URL.revokeObjectURL(current.previewUrl);
    if (current?.posterUrl) URL.revokeObjectURL(current.posterUrl);
    takeRef.current = null;
  }, []);

  /** Lädt hoch und wartet, bis der Server fertig ist. Ein neuer Aufruf macht jeden früheren gegenstandslos. */
  const send = useCallback(
    async (blob: Blob) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const run = ++runRef.current;
      const current = () => run === runRef.current && !controller.signal.aborted;

      update({ ...IDLE, status: "uploading" });
      try {
        const uploaded = await uploadRecording(blob, {
          kind,
          signal: controller.signal,
          onProgress: ({ ratio }) => {
            if (current() && uploadRef.current.status === "uploading") update({ ...uploadRef.current, progress: ratio });
          },
        });
        if (!current()) {
          discardRecording(uploaded.id);
          return;
        }
        update({ ...IDLE, status: "processing", progress: 1, mediaId: uploaded.id });

        const done = await waitUntilProcessed(uploaded.id, { signal: controller.signal });
        if (!current()) return;
        if (done.status === "ready") {
          update({ ...IDLE, status: "ready", progress: 1, mediaId: done.id, media: toMediaView(done) });
        } else {
          // Der Server hat die Datei abgelehnt (zu lang, nicht lesbar …): dieselbe Datei noch einmal zu senden hilft nicht.
          update({ ...IDLE, status: "failed", error: done.error ?? "Die Aufnahme konnte nicht verarbeitet werden. Nimm sie bitte noch einmal auf.", canRetry: false, declined: true });
        }
      } catch (error) {
        if (!current()) return;
        if (error instanceof UploadError) {
          if (error.code === "aborted") return;
          update({ ...IDLE, status: "failed", error: error.message, canRetry: error.retryable, declined: error.declined });
        } else {
          update({ ...IDLE, status: "failed", error: "Die Aufnahme konnte nicht hochgeladen werden. Versuch es bitte noch einmal.", canRetry: true });
        }
      }
    },
    [kind, update],
  );

  const accept = useCallback(
    (next: LocalTake) => {
      // Liegt schon eine frühere Aufnahme auf dem Server, tritt die neue an ihre Stelle: Die alte teilt
      // niemand mehr – gleich löschen, statt sie bis zur Hausarbeit liegen zu lassen.
      const { mediaId } = uploadRef.current;
      if (mediaId) discardRecording(mediaId);
      releaseTake();
      takeRef.current = next;
      setTake(next);
      void send(next.blob);
    },
    [releaseTake, send],
  );

  const onTake = useCallback(
    (recorded: Take) => {
      accept({
        blob: recorded.blob,
        origin: "recorded",
        previewUrl: URL.createObjectURL(recorded.blob),
        posterUrl: recorded.posterUrl,
        durationMs: recorded.durationMs,
        peaks: recorded.peaks,
        width: recorded.width,
        height: recorded.height,
        fileName: null,
      });
    },
    [accept],
  );

  const capture = useCapture({ kind, previewRef, onTake });

  /** Verwirft, was auf dem Server schon liegt, und bricht ab, was noch läuft. */
  const dropUpload = useCallback(() => {
    runRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    const { mediaId } = uploadRef.current;
    if (mediaId) discardRecording(mediaId);
    update(IDLE);
  }, [update]);

  const reset = useCallback(() => {
    capture.cancel();
    capture.clearProblem();
    dropUpload();
    releaseTake();
    setTake(null);
  }, [capture, dropUpload, releaseTake]);

  /** Neu aufnehmen: direkt aus dem Klick heraus, damit Mikrofon und Pegelanzeige starten dürfen. */
  const recordAgain = useCallback(() => {
    dropUpload();
    releaseTake();
    setTake(null);
    void capture.acquire();
  }, [capture, dropUpload, releaseTake]);

  const retry = useCallback(() => {
    const current = takeRef.current;
    if (current) void send(current.blob);
  }, [send]);

  /** Eine vorhandene Datei statt einer Aufnahme (auch der Weg, wenn der Browser nicht aufnehmen kann). */
  const pickFile = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      capture.cancel();
      capture.clearProblem();
      dropUpload();
      releaseTake();
      const next: LocalTake = { blob: file, origin: "file", previewUrl: null, posterUrl: null, durationMs: 0, peaks: null, width: null, height: null, fileName: file.name };
      takeRef.current = next;
      setTake(next);
      if (file.size > maxBytes(kind)) {
        update({
          ...IDLE,
          status: "failed",
          error: `Die Datei ist zu groß. ${kind === "video" ? "Ein Video" : "Eine Audio-Aufnahme"} darf höchstens ${maxBytesText(kind)} haben.`,
          canRetry: false,
        });
        return;
      }
      // Erst die Länge lesen, dann senden: eine zu lange Datei soll nicht erst ganz hochgeladen werden.
      // Kann der Browser sie nicht lesen, geht sie wie bisher hinaus – dann entscheidet der Server.
      update({ ...IDLE, status: "uploading" });
      const run = ++runRef.current;
      void readDurationSeconds(file, kind).then((seconds) => {
        if (run !== runRef.current) return;
        if (seconds !== null && exceedsMaxDuration(kind, seconds)) {
          update({ ...IDLE, status: "failed", error: tooLongMessage(kind, seconds * 1000), canRetry: false });
          return;
        }
        void send(file);
      });
    },
    [capture, dropUpload, kind, releaseTake, send, update],
  );

  const { currentPhase } = capture;
  const busy = useCallback(() => holdsRecording(currentPhase(), uploadRef.current.status), [currentPhase]);
  const capturing = useCallback(() => isCapturing(currentPhase()), [currentPhase]);
  useImperativeHandle(ref, () => ({ reset, busy, capturing }), [reset, busy, capturing]);

  // Nach oben melden – nur, wenn sich wirklich etwas geändert hat.
  const status: RecorderStatus = capture.phase === "recording" || capture.phase === "finishing" ? "recording" : upload.status;
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const lastReported = useRef("");
  useEffect(() => {
    const state: RecorderState = {
      mediaId: status === "processing" || status === "ready" ? upload.mediaId : null,
      status,
      error: status === "failed" ? upload.error : null,
      media: status === "ready" ? upload.media : null,
    };
    const signature = `${state.status}|${state.mediaId ?? ""}|${state.error ?? ""}`;
    if (signature === lastReported.current) return;
    lastReported.current = signature;
    onChangeRef.current?.(state);
  }, [status, upload.mediaId, upload.error, upload.media]);

  // Beim Verlassen: laufende Anfragen beenden, Blob-Adressen freigeben – und eine Aufnahme, die nie
  // geteilt wurde, gleich vom Server nehmen (Zurück-Taste, Seitenwechsel: dort fragt niemand mehr).
  // Was zu einem Beitrag gehört oder gerade geteilt wird, lässt `discardRecording` stehen.
  useEffect(
    () => () => {
      runRef.current += 1;
      abortRef.current?.abort();
      const { mediaId } = uploadRef.current;
      if (mediaId) discardRecording(mediaId);
      releaseTake();
    },
    [releaseTake],
  );

  return { capture, take, upload, status, reset, recordAgain, retry, pickFile };
}

export type Recorder = ReturnType<typeof useRecorder>;
