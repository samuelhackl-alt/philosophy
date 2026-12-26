/**
 * Wohin eine waagrecht rollende Reihe (Reiter) rollen muss, damit ein Eintrag zu sehen ist: so, dass
 * er in der Mitte steht – aber nie über den Anfang oder das Ende der Reihe hinaus. Ohne Browser,
 * damit es sich prüfen lässt. Alle Längen in Pixeln; `start` zählt ab dem Anfang des Inhalts.
 */
export function scrollToShow({ viewport, content, start, size }: { viewport: number; content: number; start: number; size: number }): number {
  const max = Math.max(0, content - viewport);
  const centered = start - (viewport - size) / 2;
  return Math.round(Math.max(0, Math.min(max, centered)));
}
