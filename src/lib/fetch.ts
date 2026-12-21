/**
 * Eine Antwort verwerfen, deren Inhalt niemand liest (Fehlerstatus, oder nur der Status zählt).
 * Ohne das hält der Browser die Verbindung offen, bis er irgendwann selbst aufräumt – und von
 * diesen Verbindungen gibt es je Adresse nur wenige.
 */
export function discardBody(response: Response): void {
  try {
    void response.body?.cancel().catch(() => {});
  } catch {
    /* schon gelesen oder gesperrt: dann ist nichts mehr offen */
  }
}
