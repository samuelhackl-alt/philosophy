"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { cx, vars } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { formatDuration, spokenDuration } from "@/lib/format";
import { installExclusivePlayback } from "@/lib/media/exclusive-playback";
import { mediaUrl, posterUrl } from "@/lib/media/urls";
import type { MediaView } from "@/server/posts/types";

type VideoPlayerProps = {
  media: MediaView;
  /** Beschreibung des Videos (die Zeile des Beitrags) – wird Screenreadern vorgelesen */
  description: string;
  /** kleine Fassung für Karten und Blasen */
  compact?: boolean;
  /** andere Quelle als die gespeicherte Aufnahme, z. B. die Blob-Adresse vor dem Teilen */
  src?: string;
  /** anderes Standbild (zu `src`) */
  poster?: string;
  className?: string;
};

/**
 * Spielt ein Video: erst das Standbild mit einem Knopf, nach dem Tipp die Bedienelemente des
 * Browsers. Nie von selbst, immer im Fluss der Seite (`playsinline`), geladen erst auf Wunsch.
 */
export function VideoPlayer(props: VideoPlayerProps) {
  // Neue Quelle (z. B. neu aufgenommen): ein frischer Player, der wieder das Standbild zeigt.
  return <VideoPlayerBody key={props.src ?? props.media.id} {...props} />;
}

function VideoPlayerBody({ media, description, compact = false, src, poster, className }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);

  const source = src ?? mediaUrl(media.id);
  const playable = Boolean(src) || media.status === "ready";
  const still = poster ?? (!src && media.hasPoster ? posterUrl(media.id) : undefined);
  const ratio = media.width && media.height ? media.width / media.height : 16 / 9;

  useEffect(() => {
    installExclusivePlayback();
  }, []);

  const start = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (failed) video.load();
    setFailed(false);
    setStarted(true);
    // Direkt im Tipp: so erlaubt es auch iOS, mit Ton.
    video.play().catch((error: unknown) => {
      if (error instanceof Error && error.name === "AbortError") return;
      setFailed(true);
      setStarted(false);
    });
  }, [failed]);

  if (!playable) {
    return (
      <p className={cx("mnote", className)} role="status">
        <Icon name="uhr" size="s" />
        {media.status === "failed" ? "Dieses Video ist nicht verfügbar." : "Das Video wird noch vorbereitet."}
      </p>
    );
  }

  return (
    <figure className={cx("mvideo", compact && "mvideo--compact", started && "is-started", className)} style={vars({ "--ar": ratio.toFixed(4) })}>
      <video
        ref={videoRef}
        className="mvideo__el"
        src={source}
        poster={still}
        preload="none"
        playsInline
        controls={started}
        controlsList="nodownload"
        aria-label={`Video: ${description}`}
        tabIndex={started ? 0 : -1}
        onError={() => {
          setFailed(true);
          setStarted(false);
        }}
      />
      {!started ? (
        <>
          <button type="button" className="mvideo__play" onClick={start} aria-label={`${failed ? "Noch einmal versuchen" : "Video abspielen"}: ${description}${media.durationMs > 0 ? `, ${spokenDuration(media.durationMs)}` : ""}`}>
            <span className="mvideo__disc" aria-hidden="true">
              <Icon name="play" />
            </span>
          </button>
          {media.durationMs > 0 ? (
            <span className="mvideo__time num" aria-hidden="true">
              {formatDuration(media.durationMs)}
            </span>
          ) : null}
        </>
      ) : null}
      {failed ? (
        <figcaption className="mvideo__error" role="alert">
          Das Video lässt sich gerade nicht abspielen. Prüf dein Netz und tipp noch einmal.
        </figcaption>
      ) : null}
    </figure>
  );
}
