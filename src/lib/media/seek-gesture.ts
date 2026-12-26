/**
 * Finger auf der Wellenform: spulen oder die Seite rollen?
 *
 * Die Wellenform liegt in jeder Audio-Karte des Stroms – dort setzt der Daumen ständig an, um zu
 * rollen. Gespult wird deshalb erst nach einer klar waagrechten Bewegung; alles Senkrechte gehört
 * der Seite (`touch-action: pan-y`).
 */

/** So weit darf sich ein Finger bewegen, ohne dass es als Wischen gilt. */
export const SEEK_SLOP_PX = 8;

/**
 * Was eine Bewegung seit dem Aufsetzen bedeutet: „seek“ = waagrecht wischen (spulen), „scroll“ =
 * senkrecht (die Seite rollt), `null` = noch zu klein, um es zu sagen (bleibt es dabei, war es ein Tipp).
 */
export function swipeIntent(dx: number, dy: number): "seek" | "scroll" | null {
  const horizontal = Math.abs(dx);
  const vertical = Math.abs(dy);
  if (horizontal <= SEEK_SLOP_PX && vertical <= SEEK_SLOP_PX) return null;
  return horizontal > vertical ? "seek" : "scroll";
}
