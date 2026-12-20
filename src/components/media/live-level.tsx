"use client";

import { useEffect, useRef } from "react";

import type { LevelMeter } from "@/lib/media/level-meter";

/**
 * Laufender Pegel des Mikrofons als kleine Wellenform: rechts das Neueste. Die Balken werden
 * direkt am Element gesetzt (ohne React neu zeichnen zu lassen). Ohne Pegelmesser – wenn der
 * Browser kein Web Audio kennt – bleibt eine ruhige Linie.
 */
export function LiveLevel({ meter, bars = 24 }: { meter: LevelMeter | null; bars?: number }) {
  const rootRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !meter) return;
    const items = Array.from(root.children) as HTMLElement[];
    const history = new Array<number>(items.length).fill(0.12);
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < 70) return;
      last = now;
      history.shift();
      history.push(Math.max(0.12, meter.read()));
      for (let index = 0; index < items.length; index++) items[index]?.style.setProperty("--v", (history[index] ?? 0.12).toFixed(2));
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [meter]);

  return (
    <span ref={rootRef} className="rec__wave" aria-hidden="true">
      {Array.from({ length: bars }, (_, index) => (
        <i key={index} />
      ))}
    </span>
  );
}
