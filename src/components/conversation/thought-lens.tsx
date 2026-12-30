"use client";

import { useEffect, useRef, useState } from "react";

import { chordAt, lensLines } from "@/components/bubbles/layout";
import { cx } from "@/components/ui/cx";

/** `joined`: je Zeile – läuft sie ohne Leerzeichen in die nächste (eine Adresse, mitten gebrochen)? */
type LensFit = { lines: string[]; joined: boolean[]; size: number; lineHeight: number };

/** Schriftgrößen, die in der großen Blase probiert werden – die größte, die passt, gewinnt. */
const SIZES = [29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 19, 18];
/** Nur für den Notfall (ein Wort ohne Leerzeichen, so lang wie die ganze Thinkle): kleiner, bis es in den Kreis passt. */
const SMALL_SIZES = [17, 16, 15, 14, 13, 12];
const LINE_HEIGHT = 1.34;
/** Abstand des Textes vom Rand der Blase, als Anteil am Radius. */
const PAD = 0.15;

function measureWith(context: CanvasRenderingContext2D | null) {
  return (text: string, font: string): number => {
    if (!context) return text.length * 9;
    context.font = font;
    return context.measureText(text).width;
  };
}

/** Sucht den größten Satz, der in den Kreis mit Durchmesser `diameter` passt (oder null). */
function fitLens(text: string, diameter: number, family: string, context: CanvasRenderingContext2D | null): LensFit | null {
  const words = text.split(" ").filter(Boolean);
  if (words.length === 0 || diameter <= 0) return null;
  const radius = (diameter / 2) * (1 - PAD);
  const measure = measureWith(context);
  // Zuerst ohne Notbehelf. Nur wenn der Text so in keiner Größe passt – ein Wort ist breiter als jede
  // Zeile und hat keine vorsichtige Trennstelle –, darf dieses Wort an beliebiger Stelle brechen.
  for (const breakAnywhere of [false, true]) {
    for (const size of breakAnywhere ? [...SIZES, ...SMALL_SIZES] : SIZES) {
      const lineHeight = Math.round(size * LINE_HEIGHT);
      const font = `400 ${size}px ${family}`;
      for (let count = 1; count <= 14; count++) {
        const height = count * lineHeight;
        if (height > 2 * radius * 0.86) break;
        // Das Maß schrittweise weiten, bis die Zeilen so gleichmäßig sind, wie die Linse erlaubt.
        for (let factor = 0.74; factor <= 1.001; factor += 0.02) {
          const widths: number[] = [];
          for (let line = 0; line < count; line++) widths.push((chordAt(radius, -height / 2 + line * lineHeight, -height / 2 + (line + 1) * lineHeight) - 2) * factor);
          const result = lensLines(words, font, widths, false, measure, breakAnywhere);
          if (result && !result.cut && result.lines.length === count) {
            return { lines: result.lines.map((line) => line.words.join(" ")), joined: result.lines.map((line) => line.joined === true), size, lineHeight };
          }
        }
      }
    }
  }
  return null;
}

/**
 * Ein kurzer Gedanke in seiner großen Blase. Der Text wird wie durch eine Linse gesetzt: die
 * Zeilen folgen der Rundung, die Schrift ist so groß, wie der Kreis erlaubt. Ohne Skript (und
 * bis die Schriften geladen sind) steht der Text schlicht mittig in der Blase; dort bricht ein
 * Wort, das breiter ist als die Blase, durch das Stylesheet um (`.root__bubble .thought`).
 */
export function ThoughtLens({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<LensFit | null>(null);
  const flat = text.replace(/\s+/g, " ").trim();

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let cancelled = false;
    let frame = 0;
    const context = document.createElement("canvas").getContext("2d");
    const family = getComputedStyle(element.querySelector("p") ?? element).fontFamily;

    const run = () => {
      if (cancelled) return;
      setFit(fitLens(flat, element.clientWidth, family, context));
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(run);
    };

    // Erst mit den geladenen Schriften stimmen die Textbreiten (höchstens 2,5 s warten).
    const loading = document.fonts?.load ? document.fonts.load(`400 20px ${family}`, "Größe ı") : Promise.resolve();
    const timeout = new Promise((resolve) => window.setTimeout(resolve, 2500));
    void Promise.race([loading, timeout])
      .catch(() => undefined)
      .then(schedule);

    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    observer?.observe(element);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [flat]);

  return (
    <div ref={ref} className={cx("root__bubble", "glass", "glass--l", className)} data-fit={fit ? "" : undefined}>
      <p className="thought" style={fit ? { fontSize: `${fit.size}px`, lineHeight: `${fit.lineHeight}px` } : undefined}>
        {fit
          ? fit.lines.map((line, index) => (
              <span className="lens__ln" key={index}>
                {line}
                {index < fit.lines.length - 1 && !fit.joined[index] ? " " : ""}
              </span>
            ))
          : flat}
      </p>
    </div>
  );
}
