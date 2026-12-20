import { formatDateTime, isoDate, relativeTime } from "@/lib/format";

/**
 * Zeitangabe wie „vor 12 Min.“ oder „gestern“ in einem <time>, das Maschinen lesen können.
 * Der genaue Zeitpunkt steht im title. Wird auf dem Server gerechnet – der Text bleibt, bis
 * die Seite neu geladen wird.
 */
export function RelativeTime({ timestamp, className }: { timestamp: number; className?: string }) {
  return (
    <time className={className} dateTime={isoDate(timestamp)} title={formatDateTime(timestamp)}>
      {relativeTime(timestamp)}
    </time>
  );
}
