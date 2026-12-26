"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { scrollToShow } from "./tabs-scroll";

type TabsRowProps = {
  label: string;
  className?: string;
  /** `href` des gewählten Reiters: ändert er sich, rückt der neue ins Bild */
  current: string;
  children: ReactNode;
};

/**
 * Die Reihe der Reiter. Passt sie nicht in die Breite (fünf Bereiche der Moderation am kleinen
 * Telefon), rollt sie seitlich – und der gewählte Reiter läge sonst außerhalb des Bilds: als gäbe
 * es den Bereich nicht. Darum rückt die Reihe ihn nach dem Laden und nach jedem Wechsel in die
 * Mitte. Gerollt wird nur die Reihe, nie die Seite.
 */
export function TabsRow({ label, className, current, children }: TabsRowProps) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const row = ref.current;
    const tab = row?.querySelector<HTMLElement>("[aria-current]");
    if (!row || !tab || row.scrollWidth <= row.clientWidth) return;
    const start = tab.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
    row.scrollLeft = scrollToShow({ viewport: row.clientWidth, content: row.scrollWidth, start, size: tab.offsetWidth });
  }, [current]);

  return (
    <nav ref={ref} className={className} aria-label={label}>
      {children}
    </nav>
  );
}
