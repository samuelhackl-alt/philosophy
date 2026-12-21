"use client";

import { useEffect, useRef } from "react";

import { readingProgress } from "./reading-rules";

/**
 * Die feine Linie am oberen Rand, die zeigt, wie weit der Text gelesen ist. Reiner Schmuck
 * (für Screenreader unsichtbar); ohne Skript bleibt sie leer. Gemessen wird am Element mit der
 * Kennung `targetId` – dem Text des Essays, nicht der ganzen Seite mit Gespräch und Fuß.
 */
export function ReadingProgress({ targetId }: { targetId: string }) {
  const barRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const bar = barRef.current;
    const target = document.getElementById(targetId);
    if (!bar || !target) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = target.getBoundingClientRect();
      const value = readingProgress(rect.top, rect.height, window.innerHeight);
      bar.style.transform = `scaleX(${value.toFixed(4)})`;
    };
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // Schriften und Bilder können die Höhe des Textes nachträglich ändern.
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    observer?.observe(target);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
    };
  }, [targetId]);

  return (
    <div className="readbar" aria-hidden="true">
      <span ref={barRef} className="readbar__fill" />
    </div>
  );
}
