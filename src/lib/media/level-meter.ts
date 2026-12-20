/**
 * Pegel des Mikrofons in Echtzeit über Web Audio.
 *
 * Regeln von iOS, nach denen diese Datei gebaut ist:
 *  - Ein AudioContext läuft nur, wenn er INNERHALB einer Nutzergeste erzeugt oder fortgesetzt
 *    wurde. `createAudioContextInGesture()` muss deshalb direkt im Klick aufgerufen werden, VOR
 *    dem ersten `await` (die Frage nach dem Mikrofon beendet die Geste).
 *  - Ein Context kann „suspended“ oder (iOS) „interrupted“ sein (Anruf, Siri, Hintergrund):
 *    bei jeder Abfrage wird `resume()` erneut versucht.
 *  - Safari begrenzt die Zahl gleichzeitiger Contexts: nach Gebrauch immer schließen.
 */
type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as typeof window & { webkitAudioContext?: AudioContextCtor };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

/** Direkt im Klick aufrufen. `null`, wenn es Web Audio nicht gibt – dann fehlt nur die Pegelanzeige. */
export function createAudioContextInGesture(): AudioContext | null {
  const Ctor = audioContextCtor();
  if (!Ctor) return null;
  try {
    const context = new Ctor({ latencyHint: "interactive" });
    // Bewusst ohne await: der Aufruf selbst muss in der Geste liegen.
    if (context.state !== "running") void context.resume().catch(() => {});
    return context;
  } catch {
    return null;
  }
}

export type LevelMeter = {
  /** Pegel 0–1 auf einer dB-Skala (−60 dB → 0, 0 dB → 1); 0, solange der Context nicht läuft */
  read(): number;
  /** beginnt, alle 50 ms einen Spitzenwert (0–1) zu sammeln – Grundlage der Wellenform beim Anhören */
  startCollecting(): void;
  /** beendet das Sammeln und gibt die Werte zurück */
  stopCollecting(): number[];
  /** hält alles an und schließt den AudioContext; mehrfacher Aufruf ist unschädlich */
  dispose(): Promise<void>;
};

const COLLECT_INTERVAL_MS = 50;
const FLOOR_DB = -60;

export function createLevelMeter(context: AudioContext, stream: MediaStream): LevelMeter {
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0;
  // Stiller Ausgang: ohne Weg zum Ziel rechnen manche WebKit-Versionen den Analyser nie.
  // Verstärkung 0 heißt: nichts ist zu hören, es gibt kein Echo.
  const silence = context.createGain();
  silence.gain.value = 0;
  source.connect(analyser);
  analyser.connect(silence);
  silence.connect(context.destination);

  const floatData = new Float32Array(analyser.fftSize);
  const byteData = new Uint8Array(analyser.fftSize);
  let disposed = false;
  let collected: number[] | null = null;
  let collectTimer: ReturnType<typeof setInterval> | null = null;

  /** [Effektivwert, Spitze] des aktuellen Fensters, beide linear 0–1 */
  const measure = (): [number, number] => {
    if (disposed) return [0, 0];
    if (context.state !== "running") {
      void context.resume().catch(() => {});
      return [0, 0];
    }
    let sumSquares = 0;
    let peak = 0;
    if (typeof analyser.getFloatTimeDomainData === "function") {
      analyser.getFloatTimeDomainData(floatData);
      for (let index = 0; index < floatData.length; index++) {
        const value = floatData[index] ?? 0;
        sumSquares += value * value;
        const abs = value < 0 ? -value : value;
        if (abs > peak) peak = abs;
      }
    } else {
      // Sehr alte Safari-Versionen kennen nur die Byte-Variante (128 = Stille).
      analyser.getByteTimeDomainData(byteData);
      for (let index = 0; index < byteData.length; index++) {
        const value = ((byteData[index] ?? 128) - 128) / 128;
        sumSquares += value * value;
        const abs = value < 0 ? -value : value;
        if (abs > peak) peak = abs;
      }
    }
    return [Math.sqrt(sumSquares / analyser.fftSize), Math.min(1, peak)];
  };

  return {
    read() {
      const [rms] = measure();
      if (rms <= 0) return 0;
      const db = 20 * Math.log10(rms);
      return Math.max(0, Math.min(1, (db - FLOOR_DB) / -FLOOR_DB));
    },
    startCollecting() {
      collected = [];
      if (collectTimer) clearInterval(collectTimer);
      collectTimer = setInterval(() => {
        const [, peak] = measure();
        collected?.push(peak);
      }, COLLECT_INTERVAL_MS);
    },
    stopCollecting() {
      if (collectTimer) clearInterval(collectTimer);
      collectTimer = null;
      const result = collected ?? [];
      collected = null;
      return result;
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      if (collectTimer) clearInterval(collectTimer);
      collectTimer = null;
      try {
        source.disconnect();
        analyser.disconnect();
        silence.disconnect();
      } catch {
        /* schon getrennt */
      }
      if (context.state !== "closed") await context.close().catch(() => {});
    },
  };
}
