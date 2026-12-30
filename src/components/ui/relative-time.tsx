import { cardTime, formatDateTime, isoDate, relativeTime } from "@/lib/format";

/**
 * Zeitangabe wie „vor 12 Min.“ oder „gestern“ in einem <time>, das Maschinen lesen können.
 * Der genaue Zeitpunkt steht im title. Wird auf dem Server gerechnet – der Text bleibt, bis
 * die Seite neu geladen wird. `card`: im Kopf einer Karte – ein früheres Jahr steht dort kurz („23.11.2025“).
 */
export function RelativeTime({ timestamp, className, card = false }: { timestamp: number; className?: string; card?: boolean }) {
  return (
    <time className={className} dateTime={isoDate(timestamp)} title={formatDateTime(timestamp)}>
      {card ? cardTime(timestamp) : relativeTime(timestamp)}
    </time>
  );
}
