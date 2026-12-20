"use client";

import { useRef, useState } from "react";

import { AudioPlayer } from "@/components/media/audio-player";
import { AudioRecorder } from "@/components/media/audio-recorder";
import type { RecorderHandle, RecorderState } from "@/components/media/use-recorder";
import { VideoPlayer } from "@/components/media/video-player";
import { VideoRecorder } from "@/components/media/video-recorder";
import { Button } from "@/components/ui/button";

const EMPTY: RecorderState = { mediaId: null, status: "idle", error: null, media: null };

/** Was ein Rekorder nach oben meldet – so, wie es der Composer bekommt. */
function Reported({ label, state }: { label: string; state: RecorderState }) {
  return (
    <p className="mprobe__state" data-probe-state={label} data-status={state.status} data-media-id={state.mediaId ?? ""}>
      onChange → status: {state.status} · mediaId: {state.mediaId ?? "–"}
      {state.error ? ` · error: ${state.error}` : ""}
    </p>
  );
}

/** Beide Rekorder nebeneinander, darunter jeweils die fertige Aufnahme im Player. */
export function MediaProbe() {
  const [audio, setAudio] = useState<RecorderState>(EMPTY);
  const [video, setVideo] = useState<RecorderState>(EMPTY);
  const audioRef = useRef<RecorderHandle>(null);
  const videoRef = useRef<RecorderHandle>(null);

  return (
    <>
      <section className="mprobe__block" aria-labelledby="mprobe-audio" data-probe="audio">
        <h2 id="mprobe-audio">Audio aufnehmen</h2>
        <div className="mprobe__card">
          <AudioRecorder ref={audioRef} onChange={setAudio} />
        </div>
        <Reported label="audio" state={audio} />
        <div className="sp__row">
          <Button size="s" onClick={() => audioRef.current?.reset()}>
            Von außen zurücksetzen
          </Button>
        </div>
        {audio.media ? (
          <div data-probe-result="audio">
            <AudioPlayer media={audio.media} description="Probe: die fertige Audio-Aufnahme vom Server" />
          </div>
        ) : null}
      </section>

      <section className="mprobe__block" aria-labelledby="mprobe-video" data-probe="video">
        <h2 id="mprobe-video">Video aufnehmen</h2>
        <div className="mprobe__card">
          <VideoRecorder ref={videoRef} onChange={setVideo} hue={300} />
        </div>
        <Reported label="video" state={video} />
        <div className="sp__row">
          <Button size="s" onClick={() => videoRef.current?.reset()}>
            Von außen zurücksetzen
          </Button>
        </div>
        {video.media ? (
          <div data-probe-result="video">
            <VideoPlayer media={video.media} description="Probe: das fertige Video vom Server" />
          </div>
        ) : null}
      </section>
    </>
  );
}
