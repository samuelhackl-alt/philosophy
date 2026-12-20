/**
 * Auf einer Seite klingt immer nur eine Aufnahme. Ein einziger Lauscher am Dokument sieht das
 * „play“ jedes <audio> und <video> (das Ereignis steigt nicht auf, lässt sich aber abfangen) und
 * hält alle anderen an – ohne Liste, die jemand pflegen müsste.
 *
 * Elemente mit `data-exclusive="off"` zählen nicht mit (die stumme Vorschau der Kamera).
 */
const FLAG = "__thinkleExclusivePlayback";

export function installExclusivePlayback(): void {
  if (typeof document === "undefined") return;
  const scope = window as typeof window & { [FLAG]?: boolean };
  if (scope[FLAG]) return;
  scope[FLAG] = true;
  document.addEventListener(
    "play",
    (event) => {
      const starting = event.target;
      if (!(starting instanceof HTMLMediaElement) || starting.dataset.exclusive === "off") return;
      document.querySelectorAll<HTMLMediaElement>("audio, video").forEach((element) => {
        if (element !== starting && !element.paused && element.dataset.exclusive !== "off") element.pause();
      });
    },
    true,
  );
}

/** Hält alles an, was gerade klingt – vor dem Start einer Aufnahme. */
export function pauseAllPlayback(): void {
  if (typeof document === "undefined") return;
  document.querySelectorAll<HTMLMediaElement>("audio, video").forEach((element) => {
    if (!element.paused && element.dataset.exclusive !== "off") element.pause();
  });
}
