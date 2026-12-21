"use client";

import { type KeyboardEvent, type RefObject, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { cx, vars } from "@/components/ui/cx";
import { limits } from "@/config/site";

import { fitThought, type TextCount, THOUGHT_MIN, type ThoughtFit } from "./logic";

type ThoughtBubbleProps = {
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Stand des Zählers (aus `countThought`) */
  count: TextCount;
  /** Farbton der Blase: das erste gewählte Thema */
  hue: number;
  /** false, solange eine andere Form gewählt ist: das Feld gehört dann nicht zum Formular */
  active: boolean;
  /** Steht der Composer in einer Fläche fester Höhe (Blatt)? Dann nutzt die Blase den freien Raum. */
  constrained: boolean;
  label: string;
  placeholder: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** Kennung einer Fehlermeldung, die zu diesem Feld gehört */
  errorId?: string;
};

/* Vor dem ersten Messen (auf dem Server gerendert): eine Blase, wie sie der leere Composer hat. */
const START: ThoughtFit = { diameter: 200, width: 144, height: 82, round: true, capsuleHeight: null };

function sameFit(a: ThoughtFit | null, b: ThoughtFit): boolean {
  return a !== null && a.diameter === b.diameter && a.width === b.width && a.height === b.height && a.round === b.round && a.capsuleHeight === b.capsuleHeight;
}

/**
 * Der Gedanke sitzt in einer Blase, die mit ihm wächst: erst als Kugel, jenseits der größten
 * Kugel als Kapsel nach unten. Ein feiner Ring um die Blase zeigt, wie viel vom Platz gebraucht
 * ist; die Zahl dazu erscheint erst nahe der Grenze.
 */
export function ThoughtBubble({ value, onChange, onKeyDown, count, hue, active, constrained, label, placeholder, inputRef, errorId }: ThoughtBubbleProps) {
  const zoneRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<ThoughtFit | null>(null);
  const counterId = useId();

  const measure = useCallback(() => {
    const zone = zoneRef.current;
    const mirror = mirrorRef.current;
    // Verborgen (andere Form gewählt) gibt es nichts zu messen.
    if (!zone || !mirror || zone.clientWidth === 0) return;

    // Wie viel Höhe hat die Blase? Im Blatt der Raum, den die übrigen Teile frei lassen – nicht
    // die eigene Höhe der Zone, sonst schaukelt sich die Blase mit ihrem Rahmen auf.
    const minHeight = Number.parseFloat(getComputedStyle(zone).minHeight) || 250;
    let room = minHeight;
    const scroller = constrained ? zone.closest<HTMLElement>("[data-compose-scroll]") : null;
    if (scroller) room = Math.max(minHeight, scroller.clientHeight - (scroller.scrollHeight - zone.offsetHeight));

    const widest = window.innerWidth >= 1180 ? 372 : 336;
    const maxDiameter = Math.max(THOUGHT_MIN, Math.min(zone.clientWidth - 52, widest, room - 62));
    mirror.textContent = `${value || placeholder}\u200b`;
    const next = fitThought((width) => {
      mirror.style.width = `${width}px`;
      return mirror.offsetHeight;
    }, maxDiameter);
    setFit((previous) => (sameFit(previous, next) ? previous : next));
  }, [value, placeholder, constrained]);

  // Vor dem Zeichnen messen, damit Text und Blase nie auseinanderlaufen.
  useLayoutEffect(() => {
    if (active) measure();
  }, [measure, active]);

  // Neu messen, wenn sich der Platz ändert (Drehen, Bildschirm-Keyboard) oder die Schrift geladen ist.
  useEffect(() => {
    const zone = zoneRef.current;
    if (!zone || !active) return;
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(later) : null;
    observer?.observe(zone);
    const scroller = zone.closest<HTMLElement>("[data-compose-scroll]");
    if (scroller) observer?.observe(scroller);
    window.addEventListener("resize", later);
    void document.fonts?.ready.then(later).catch(() => {});
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", later);
    };
  }, [measure, active]);

  const shape = fit ?? START;
  const ring = shape.diameter + 20;
  const ratio = Math.min(1, count.used / limits.thinkleChars);

  return (
    <div className="blow" ref={zoneRef}>
      <div
        className={cx("blow__bubble", "glass", shape.diameter >= 250 ? "glass--l" : "glass--m", fit === null && "is-unmeasured")}
        style={vars({ "--d": `${shape.diameter}px`, "--h": hue, ...(shape.capsuleHeight ? { "--dh": `${shape.capsuleHeight}px` } : {}) })}
      >
        {shape.round ? (
          <svg className="blow__dial" viewBox={`0 0 ${ring} ${ring}`} aria-hidden="true" focusable="false">
            <circle className="dial__track" cx={ring / 2} cy={ring / 2} r={shape.diameter / 2 + 7} />
            <circle
              className={cx("dial__value", count.over && "is-over")}
              cx={ring / 2}
              cy={ring / 2}
              r={shape.diameter / 2 + 7}
              pathLength={100}
              strokeDasharray="100 100"
              strokeDashoffset={100 - ratio * 100}
            />
          </svg>
        ) : null}
        <textarea
          ref={inputRef}
          className="blow__input"
          name={active ? "body" : undefined}
          rows={3}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          style={fit ? { width: fit.width, height: fit.height } : undefined}
          lang="de"
          spellCheck
          autoCapitalize="sentences"
          autoComplete="off"
          enterKeyHint="enter"
          placeholder={placeholder}
          aria-label={label}
          aria-describedby={cx(count.show && counterId, errorId) || undefined}
          aria-invalid={count.over || undefined}
        />
      </div>
      {/* Die Zeile hält ihren Platz frei, damit nichts springt, wenn die Zahl erscheint. */}
      <p className={cx("blow__count", count.over && "is-over")} id={counterId}>
        {count.show ? (
          <>
            <b className="num">{count.used}</b>/{limits.thinkleChars}
            <span className="visually-hidden"> Zeichen{count.over ? ` – ${-count.left} zu viel` : ""}</span>
          </>
        ) : null}
      </p>
      <div className="blow__mirror" ref={mirrorRef} aria-hidden="true" />
    </div>
  );
}
