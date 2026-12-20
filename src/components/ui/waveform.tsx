import { cx, vars } from "./cx";
import { seededRandom } from "./seed";

/**
 * Höhen (0–1) für eine Wellenform aus einem festen Text, z. B. der Kennung der Aufnahme:
 * dieselbe Aufnahme sieht überall gleich aus. Gedacht als Bild, solange keine echten Pegel
 * vorliegen.
 */
export function waveValues(seed: string, bars: number): number[] {
  const random = seededRandom(seed);
  let phase = random() * 6;
  const tilt = 1.3 + random() * 0.5;
  return Array.from({ length: bars }, (_, index) => {
    phase += 0.5 + random() * 0.6;
    const envelope = 0.5 + 0.5 * Math.sin((index / bars) * Math.PI * tilt + 0.5);
    const value = (0.2 + 0.8 * Math.abs(Math.sin(phase)) * (0.4 + 0.6 * random())) * (0.45 + 0.55 * envelope);
    return Math.min(1, Math.max(0.12, value));
  });
}

type WaveformProps = {
  /** fester Text, aus dem die Form entsteht (Kennung der Aufnahme) */
  seed: string;
  /** Zahl der Balken; Standard 44 */
  bars?: number;
  /** echte Pegel (0–1) statt der erzeugten Form */
  values?: number[];
  /** abgespielter Anteil 0–1: Balken davor sind kräftig */
  progress?: number;
  className?: string;
};

/** Wellenform einer Audio-Aufnahme. Reiner Schmuck; die Dauer steht als Text daneben. */
export function Waveform({ seed, bars = 44, values, progress = 0, className }: WaveformProps) {
  const heights = values ?? waveValues(seed, bars);
  const played = Math.round(progress * heights.length);
  return (
    <span className={cx("wave", className)} aria-hidden="true">
      {heights.map((value, index) => (
        <i key={index} className={index < played ? "is-on" : undefined} style={vars({ "--v": value.toFixed(2) })} />
      ))}
    </span>
  );
}
