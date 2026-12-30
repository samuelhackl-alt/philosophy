import { site } from "@/config/site";

/** Zahlen, Daten und Zeitangaben in deutscher Schreibweise. Im Browser und auf dem Server gleich. */

const numberFormat = new Intl.NumberFormat(site.locale);
const dateFormat = new Intl.DateTimeFormat(site.locale, {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: site.timeZone,
});
const shortDateFormat = new Intl.DateTimeFormat(site.locale, { day: "numeric", month: "short", timeZone: site.timeZone });
const numericDateFormat = new Intl.DateTimeFormat(site.locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: site.timeZone });
const monthYearFormat = new Intl.DateTimeFormat(site.locale, { month: "long", year: "numeric", timeZone: site.timeZone });
const dateTimeFormat = new Intl.DateTimeFormat(site.locale, {
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: site.timeZone,
});
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: site.timeZone,
});

const NBSP = "\u00a0";

/** 2418 → „2.418“ */
export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

/** „1 Antwort“ / „17 Antworten“ */
export function plural(count: number, one: string, many: string): string {
  return `${formatNumber(count)}${NBSP}${count === 1 ? one : many}`;
}

/** „12. Dezember 2026“ */
export function formatDate(timestamp: number): string {
  return dateFormat.format(timestamp);
}

/** „12. Dezember 2026, 14:05“ – z. B. als Tooltip an relativen Zeitangaben */
export function formatDateTime(timestamp: number): string {
  return dateTimeFormat.format(timestamp);
}

/** „Dezember 2026“ (für „Dabei seit“) */
export function formatMonthYear(timestamp: number): string {
  return monthYearFormat.format(timestamp);
}

/** Maschinenlesbar für <time dateTime="…"> */
export function isoDate(timestamp: number): string {
  return new Date(timestamp).toISOString();
}

function dayKey(timestamp: number): string {
  return dayKeyFormat.format(timestamp);
}

/**
 * Wie viele Kalendertage (in der Zeitzone der Plattform) liegen zwischen zwei Zeitpunkten?
 * 0 = derselbe Tag, 1 = gestern. Gerechnet wird mit dem Datum, nicht mit 24 Stunden: am Tag der
 * Zeitumstellung hat ein Tag 23 oder 25 Stunden.
 */
export function calendarDaysBetween(earlier: number, later: number): number {
  const from = Date.parse(`${dayKey(earlier)}T00:00:00Z`);
  const to = Date.parse(`${dayKey(later)}T00:00:00Z`);
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

/** Bis sechs Tage zurück in Worten („vor 12 Min.“, „gestern“), im selben Jahr „9. Dez.“ – ein früheres Jahr schreibt `earlierYear`. */
function timeAgo(timestamp: number, now: number, earlierYear: Intl.DateTimeFormat): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 60) return "gerade eben";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `vor ${minutes}${NBSP}Min.`;
  // Ab hier entscheidet der Kalendertag: „gestern“ ist der Tag davor, auch wenn es erst eine
  // Stunde her ist, und heute bleibt heute, auch kurz vor Mitternacht.
  const days = calendarDaysBetween(timestamp, now);
  if (days <= 0) return `vor ${Math.min(23, Math.round(minutes / 60))}${NBSP}Std.`;
  if (days === 1) return "gestern";
  if (days < 7) return `vor ${days}${NBSP}Tagen`;
  if (dayKey(timestamp).slice(0, 4) === dayKey(now).slice(0, 4)) return shortDateFormat.format(timestamp);
  return earlierYear.format(timestamp);
}

/** „gerade eben“, „vor 12 Min.“, „vor 3 Std.“, „gestern“, „vor 4 Tagen“, danach das Datum. */
export function relativeTime(timestamp: number, now: number = Date.now()): string {
  return timeAgo(timestamp, now, dateFormat);
}

/**
 * Die Zeitangabe im Kopf einer Karte: wie `relativeTime`, nur steht ein Beitrag aus einem früheren
 * Jahr als „23.11.2025“ da statt als „23. November 2025“ – am Telefon teilt sich die Zeile den Platz
 * mit dem Namen. Das lange Datum gehört daneben in den `title` (`formatDateTime`).
 */
export function cardTime(timestamp: number, now: number = Date.now()): string {
  return timeAgo(timestamp, now, numericDateFormat);
}

/** 102000 ms → „1:42“ */
export function formatDuration(milliseconds: number): string {
  const total = Math.max(0, Math.round(milliseconds / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** 102000 ms → „1 Minute 42 Sekunden“ (für Screenreader) */
export function spokenDuration(milliseconds: number): string {
  const total = Math.max(0, Math.round(milliseconds / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  const parts: string[] = [];
  if (minutes > 0) parts.push(`${minutes} ${minutes === 1 ? "Minute" : "Minuten"}`);
  if (seconds > 0 || minutes === 0) parts.push(`${seconds} ${seconds === 1 ? "Sekunde" : "Sekunden"}`);
  return parts.join(" ");
}

/** „9 Min. Lesezeit“ */
export function formatReadingTime(minutes: number): string {
  return `${minutes}${NBSP}Min. Lesezeit`;
}
