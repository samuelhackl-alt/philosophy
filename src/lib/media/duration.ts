import type { MediaKind } from "./rules";

/**
 * Liest im Browser, wie lang eine gewählte Datei ist – bevor sie hochgeladen wird. So erfährt man
 * sofort, dass sie zu lang ist, statt erst nach Minuten im Mobilfunknetz.
 *
 * Liefert Sekunden oder `null`, wenn der Browser die Datei nicht lesen kann, keine endliche Länge
 * nennt (frische WebM-Dateien, manches in Safari) oder zu lange braucht. `null` heißt immer:
 * hochladen wie bisher – über die Länge entscheidet dann der Server.
 */
export function readDurationSeconds(blob: Blob, kind: MediaKind, timeoutMs = 3000): Promise<number | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(null);
      return;
    }

    let element: HTMLMediaElement | null = null;
    let url: string | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const onMetadata = () => {
      const seconds = element?.duration;
      finish(typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds : null);
    };
    const onError = () => finish(null);

    function finish(seconds: number | null) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (element) {
        element.removeEventListener("loadedmetadata", onMetadata);
        element.removeEventListener("error", onError);
        // Die Datei wieder loslassen: sonst hält das Element sie im Speicher.
        try {
          element.removeAttribute("src");
          element.load();
        } catch {
          /* nichts zu tun */
        }
      }
      if (url) URL.revokeObjectURL(url);
      resolve(seconds);
    }

    try {
      // Ein loses Element, das nie in die Seite kommt und nie spielt.
      element = document.createElement(kind);
      element.preload = "metadata";
      element.muted = true;
      element.addEventListener("loadedmetadata", onMetadata);
      element.addEventListener("error", onError);
      timer = setTimeout(() => finish(null), timeoutMs);
      url = URL.createObjectURL(blob);
      element.src = url;
      // Safari am iPhone beginnt ohne diesen Aufruf nicht zu laden.
      element.load();
    } catch {
      finish(null);
    }
  });
}
