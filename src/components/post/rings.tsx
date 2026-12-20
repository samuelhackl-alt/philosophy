import { newtonRings } from "@/components/bubbles/layout";
import { cx } from "@/components/ui/cx";

type RingsProps = {
  /** fester Text, aus dem die Ringe entstehen (Titel oder Adresse des Essays) */
  seed: string;
  /** Maße der Zeichenfläche; sie wird auf die Größe des Elements gestreckt und beschnitten */
  width?: number;
  height?: number;
  /** Dichte der Ringe: Radius des ersten Rings */
  k?: number;
  /** Mittelpunkt als Anteil an Breite und Höhe */
  cx?: number;
  cy?: number;
  /** welche Ecke beim Beschneiden stehen bleibt (SVG `preserveAspectRatio` ohne „slice“) */
  anchor?: "xMaxYMin" | "xMidYMid" | "xMinYMin";
  className?: string;
};

/**
 * Der erzeugte Umschlag eines Essays: Newtonsche Ringe. Reiner Schmuck, wird auf dem Server
 * gezeichnet. Die Farbe kommt vom umgebenden Element (`.rings` setzt sie aus dem Farbton --h).
 */
export function Rings({ seed, width = 400, height = 240, k, cx: centerX, cy: centerY, anchor = "xMaxYMin", className }: RingsProps) {
  const set = newtonRings(seed, width, height, { k, cx: centerX, cy: centerY });
  return (
    <span className={cx("rings", className)} aria-hidden="true">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio={`${anchor} slice`} focusable="false">
        <g fill="none" stroke="currentColor" strokeWidth={0.8}>
          {set.rings.map((ring) => (
            <circle key={ring.r} cx={set.cx} cy={set.cy} r={ring.r} opacity={ring.opacity} />
          ))}
        </g>
      </svg>
    </span>
  );
}
