/** Die zwei Ansichten des Denkraums auf iPhone und iPad. Läuft auf dem Server und im Browser. */
export type DenkraumView = "blasen" | "strom";

/** Name des Cookies, das die gewählte Ansicht behält (eine reine Einstellung, kein Tracking). */
export const VIEW_COOKIE = "ansicht";

export function parseView(value: unknown): DenkraumView | null {
  return value === "blasen" || value === "strom" ? value : null;
}
