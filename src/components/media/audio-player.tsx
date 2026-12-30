"use client";

import { type KeyboardEvent, type MouseEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { Waveform } from "@/components/ui/waveform";
import { formatDuration, spokenDuration } from "@/lib/format";
import { installExclusivePlayback } from "@/lib/media/exclusive-playback";
import { resamplePeaks } from "@/lib/media/peaks";
import { swipeIntent } from "@/lib/media/seek-gesture";
import { mediaUrl } from "@/lib/media/urls";
import type { MediaView } from "@/server/posts/types";

type AudioPlayerProps = {
  media: MediaView;
  /** Beschreibung der Aufnahme (die Zeile des Beitrags) – wird Screenreadern vorgelesen */
  description: string;
  /** kleine Fassung für Karten und Blasen: weniger Balken, nur die Restzeit */
  compact?: boolean;
  /** andere Quelle als die gespeicherte Aufnahme, z. B. die Blob-Adresse vor dem Teilen */
  src?: string;
  className?: string;
};

const STEP_SECONDS = 5;
const BIG_STEP_SECONDS = 15;
/** So lange nach dem Abheben des Fingers gilt ein „click“ noch als derselbe Tipp. */
const TAP_CLICK_MS = 1000;

/**
 * Spielt eine Audio-Aufnahme: Abspielen/Pause, Wellenform aus den echten Pegeln, Springen per
 * Zeiger und Tastatur, Zeiten. Ein Finger spult nur waagrecht – senkrecht rollt er die Seite.
 * Geladen wird erst nach dem ersten Tipp auf „Abspielen“; es klingt immer nur ein Player auf der
 * Seite. Ohne JavaScript bleibt der Player des Browsers (`<noscript>`).
 */
export function AudioPlayer(props: AudioPlayerProps) {
  // Neue Quelle (z. B. neu aufgenommen): ein frischer Player, der von vorn beginnt.
  return <AudioPlayerBody key={props.src ?? props.media.id} {...props} />;
}

function AudioPlayerBody({ media, description, compact = false, src, className }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  // Ein Finger auf der Wellenform, bei dem noch offen ist, ob er spult, rollt oder nur tippt.
  const touchRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  // Wann ein Finger ohne Bewegung wieder abgehoben hat: Gespult wird erst, wenn der Browser daraus einen „click“ macht.
  const tapRef = useRef<number | null>(null);

  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [current, setCurrent] = useState(0);
  const [measured, setMeasured] = useState(0);

  const source = src ?? mediaUrl(media.id);
  const playable = Boolean(src) || media.status === "ready";
  // Maßgeblich ist die Dauer aus der Datenbank; frisch Aufgenommenes (WebM) nennt selbst oft keine.
  const duration = media.durationMs > 0 ? media.durationMs / 1000 : measured;
  const bars = compact ? 28 : 44;
  const values = useMemo(() => (media.peaks && media.peaks.length > 0 ? resamplePeaks(media.peaks, bars) : undefined), [media.peaks, bars]);
  const progress = duration > 0 ? Math.min(1, current / duration) : 0;

  useEffect(() => {
    installExclusivePlayback();
  }, []);

  // Während des Abspielens die Position zehnmal je Sekunde nachführen (timeupdate allein ruckelt).
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const audio = audioRef.current;
      if (audio && !draggingRef.current) setCurrent(audio.currentTime);
    }, 100);
    return () => clearInterval(timer);
  }, [playing]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !playable) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    if (failed) {
      setFailed(false);
      audio.load();
    }
    setLoading(true);
    // Direkt im Tipp: so erlaubt es auch iOS.
    audio.play().catch((error: unknown) => {
      setLoading(false);
      // „AbortError“ heißt nur: ein anderer Player hat übernommen oder es wurde gleich wieder pausiert.
      if (error instanceof Error && error.name === "AbortError") return;
      setFailed(true);
    });
  }, [failed, playable]);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      const target = Math.max(0, Math.min(duration > 0 ? duration : 0, seconds));
      setCurrent(target);
      if (!audio) return;
      if (audio.readyState >= 1) {
        try {
          audio.currentTime = target;
        } catch {
          pendingSeekRef.current = target;
        }
      } else {
        // Noch nichts geladen: die Stelle merken und beim Start anwenden.
        pendingSeekRef.current = target;
      }
    },
    [duration],
  );

  const seekFromPointer = useCallback(
    (clientX: number) => {
      const track = trackRef.current;
      if (!track || duration <= 0) return;
      const box = track.getBoundingClientRect();
      if (box.width <= 0) return;
      seekTo(((clientX - box.left) / box.width) * duration);
    },
    [duration, seekTo],
  );

  const capturePointer = (event: PointerEvent<HTMLDivElement>) => {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ältere Browser */
    }
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    tapRef.current = null;
    if (!playable || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (event.pointerType !== "mouse") {
      // Finger (oder Stift): erst abwarten, wohin er will – wer hier ansetzt, will meist die Seite rollen.
      touchRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      return;
    }
    draggingRef.current = true;
    capturePointer(event);
    seekFromPointer(event.clientX);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const touch = touchRef.current;
    if (touch && touch.pointerId === event.pointerId) {
      const intent = swipeIntent(event.clientX - touch.x, event.clientY - touch.y);
      if (intent === null) return;
      touchRef.current = null;
      // Senkrecht: die Seite rollt (der Browser meldet gleich „pointercancel“), die Stelle bleibt.
      if (intent === "scroll") return;
      draggingRef.current = true;
      capturePointer(event);
    }
    if (draggingRef.current) seekFromPointer(event.clientX);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const touch = touchRef.current;
    // Ein Tipp ohne Bewegung springt an die Stelle – aber erst mit dem „click“ (`onTap`): Hält der
    // Tipp nur die noch rollende Seite an, meldet der Browser Aufsetzen und Abheben, aber keinen Klick.
    tapRef.current = touch && touch.pointerId === event.pointerId ? event.timeStamp : null;
    touchRef.current = null;
    draggingRef.current = false;
  };
  const onTap = (event: MouseEvent<HTMLDivElement>) => {
    const liftedAt = tapRef.current;
    tapRef.current = null;
    // Der Klick zu einem Tipp folgt sofort. Ein späterer (etwa von einer Bedienhilfe ausgelöst) gehört nicht dazu.
    if (liftedAt === null || event.timeStamp - liftedAt > TAP_CLICK_MS) return;
    seekFromPointer(event.clientX);
  };
  const onPointerCancel = () => {
    tapRef.current = null;
    touchRef.current = null;
    draggingRef.current = false;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!playable || duration <= 0) return;
    let target: number | null = null;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        target = current + STEP_SECONDS;
        break;
      case "ArrowLeft":
      case "ArrowDown":
        target = current - STEP_SECONDS;
        break;
      case "PageUp":
        target = current + BIG_STEP_SECONDS;
        break;
      case "PageDown":
        target = current - BIG_STEP_SECONDS;
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = duration;
        break;
      default:
        return;
    }
    event.preventDefault();
    seekTo(target);
  };

  const total = duration * 1000;
  const elapsed = Math.min(current, duration) * 1000;
  const timeText = compact
    ? formatDuration(playing || current > 0 ? Math.max(0, total - elapsed) : total)
    : `${formatDuration(elapsed)} / ${formatDuration(total)}`;

  if (!playable) {
    return (
      <p className={cx("mnote", className)} role="status">
        <Icon name="uhr" size="s" />
        {media.status === "failed" ? "Diese Aufnahme ist nicht verfügbar." : "Die Aufnahme wird noch vorbereitet."}
      </p>
    );
  }

  return (
    <div className={cx("player", "maudio", compact && "maudio--compact", playing && "is-playing", loading && "is-loading", className)} role="group" aria-label={`Audio: ${description}`}>
      <button
        type="button"
        className="player__btn"
        onClick={toggle}
        aria-label={playing ? "Pause" : failed ? "Noch einmal versuchen" : `Abspielen, ${spokenDuration(total)}`}
        aria-busy={loading || undefined}
      >
        <Icon name={playing ? "pause" : "play"} />
      </button>
      <div
        ref={trackRef}
        className="maudio__track"
        role="slider"
        tabIndex={0}
        aria-label="Position in der Aufnahme"
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(Math.min(current, duration))}
        aria-valuetext={`${spokenDuration(elapsed)} von ${spokenDuration(total)}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onClick={onTap}
        onPointerCancel={onPointerCancel}
        onKeyDown={onKeyDown}
      >
        <Waveform seed={media.id} bars={bars} values={values} progress={progress} />
      </div>
      <span className="player__time num" aria-hidden="true">
        {timeText}
      </span>
      {failed ? (
        <p className="maudio__error" role="alert">
          Die Aufnahme lässt sich gerade nicht abspielen. Prüf dein Netz und tipp noch einmal auf Abspielen.
        </p>
      ) : null}
      <audio
        ref={audioRef}
        src={source}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPlaying={() => setLoading(false)}
        onWaiting={() => setLoading(true)}
        onCanPlay={() => setLoading(false)}
        onPause={() => {
          setPlaying(false);
          setLoading(false);
        }}
        onLoadedMetadata={(event) => {
          const audio = event.currentTarget;
          if (Number.isFinite(audio.duration) && audio.duration > 0) setMeasured(audio.duration);
          if (pendingSeekRef.current !== null) {
            try {
              audio.currentTime = pendingSeekRef.current;
            } catch {
              /* nicht springbar: von vorn */
            }
            pendingSeekRef.current = null;
          }
        }}
        onDurationChange={(event) => {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value) && value > 0) setMeasured(value);
        }}
        onTimeUpdate={(event) => {
          if (!draggingRef.current) setCurrent(event.currentTarget.currentTime);
        }}
        onEnded={(event) => {
          event.currentTarget.currentTime = 0;
          setCurrent(0);
          setPlaying(false);
        }}
        onError={() => {
          setFailed(true);
          setPlaying(false);
          setLoading(false);
        }}
      />
      {/* Ohne JavaScript tun die Knöpfe oben nichts: dann spielt der Player des Browsers dieselbe Aufnahme. */}
      {!src ? (
        <noscript>
          <audio className="maudio__plain" src={source} controls controlsList="nodownload" preload="none" aria-label={`Audio: ${description}`} />
        </noscript>
      ) : null}
    </div>
  );
}
