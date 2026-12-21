"use client";

import { useEffect, useState } from "react";

import { cx } from "@/components/ui/cx";
import type { EssayTocEntry } from "@/lib/essay";

import { currentSectionIndex } from "./reading-rules";

/** Abstand der Leselinie vom oberen Rand des Fensters: eine Überschrift gilt ab hier als erreicht. */
const READING_LINE = 120;

/**
 * Das Inhaltsverzeichnis neben dem Text (ab 1000 px Breite sichtbar): alle Überschriften als
 * Sprungmarken; der Abschnitt, der gerade gelesen wird, ist markiert. Ohne Skript bleiben es
 * schlichte Links.
 */
export function EssayToc({ entries }: { entries: EssayTocEntry[] }) {
  const [current, setCurrent] = useState(-1);

  useEffect(() => {
    const headings = entries.map((entry) => document.getElementById(entry.id));
    let frame = 0;
    const update = () => {
      frame = 0;
      const tops = headings.map((heading) => (heading ? heading.getBoundingClientRect().top : Number.POSITIVE_INFINITY));
      let index = currentSectionIndex(tops, READING_LINE);
      // Am Ende der Seite kann die letzte Überschrift die Leselinie nie erreichen: dann gilt sie,
      // sobald sie zu sehen ist.
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      if (atEnd) {
        for (let last = tops.length - 1; last > index; last--) {
          const top = tops[last];
          if (top !== undefined && top < window.innerHeight) {
            index = last;
            break;
          }
        }
      }
      setCurrent(index);
    };
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [entries]);

  if (entries.length === 0) return null;
  return (
    <nav className="toc" aria-labelledby="inhalt-titel">
      <h2 className="sectionlabel toc__title" id="inhalt-titel">
        Inhalt
      </h2>
      <ol className="toc__list">
        {entries.map((entry, index) => (
          <li key={entry.id} className={cx("toc__item", entry.level === 3 && "toc__item--sub")}>
            <a className="toc__link" href={`#${entry.id}`} aria-current={index === current ? "location" : undefined}>
              {entry.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
