"use client";

import { useEffect, useRef } from "react";

/**
 * Für Listen, die abschnittsweise weitergehen („Folgende“, „Folgt“): Zeigt die Seite nach „Mehr laden“
 * oder „Zum Anfang“ einen anderen Abschnitt, geht der Fokus an dessen Anfang (`targetId`). Sonst
 * bliebe er auf dem Link unter der Liste, während die Seite schon ihren Anfang zeigt – wer mit
 * Tastatur oder Vorleseprogramm blättert, müsste durch alle Zeilen zurück.
 *
 * `section` nennt den Abschnitt (z. B. die Kennung seiner ersten Zeile). Beim ersten Einhängen
 * geschieht nichts: Ein frisch geladenes Dokument beginnt für den Browser ohnehin am Anker.
 */
export function ListFocus({ targetId, section }: { targetId: string; section: string }) {
  const shown = useRef(section);
  useEffect(() => {
    if (shown.current === section) return;
    shown.current = section;
    // Die Stelle im Bild bestimmt der Link (Anker und `scroll`), nicht der Fokus.
    document.getElementById(targetId)?.focus({ preventScroll: true });
  }, [section, targetId]);
  return null;
}
