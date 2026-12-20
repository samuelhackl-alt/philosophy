import { cx } from "./cx";

type SkeletonProps = {
  /** line = Textzeile · circle = Profilbild · block = Fläche (Standard) */
  variant?: "line" | "circle" | "block";
  /** CSS-Breite, z. B. "60%" oder 120 (Pixel) */
  width?: string | number;
  /** CSS-Höhe; bei "line" ergibt sie sich aus der Schriftgröße */
  height?: string | number;
  className?: string;
};

/** Ein Platzhalter in der Form dessen, was gleich erscheint. Reiner Schmuck (aria-hidden). */
export function Skeleton({ variant = "block", width, height, className }: SkeletonProps) {
  return <span className={cx("skel", variant !== "block" && `skel--${variant}`, className)} style={{ width, height }} aria-hidden="true" />;
}

/** Platzhalter für einen Beitrag im Strom. */
export function SkeletonPost() {
  return (
    <div className="skelpost" aria-hidden="true">
      <div className="skelpost__head">
        <Skeleton variant="circle" width={32} height={32} />
        <Skeleton variant="line" width={132} />
      </div>
      <div className="skelpost__lines">
        <Skeleton variant="line" width="94%" />
        <Skeleton variant="line" width="88%" />
        <Skeleton variant="line" width="52%" />
      </div>
    </div>
  );
}

/**
 * Platzhalter für eine Liste von Beiträgen – gedacht für `loading.tsx` einer Seite, die
 * spürbar lädt. Screenreader hören nur „Inhalte werden geladen“.
 */
export function StreamSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div role="status">
      <span className="visually-hidden">Inhalte werden geladen</span>
      {Array.from({ length: count }, (_, index) => (
        <SkeletonPost key={index} />
      ))}
    </div>
  );
}
