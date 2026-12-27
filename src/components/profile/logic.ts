/**
 * Reine Regeln für Köpfe und Profile: Adressen lesen und bauen, Website anzeigen.
 * Läuft auf dem Server und im Browser, ohne Datenbank – darum einzeln testbar.
 */

export type PeopleSort = "aktiv" | "folgende" | "neu";

export const PEOPLE_SORTS: PeopleSort[] = ["aktiv", "folgende", "neu"];
export const PEOPLE_SORT_LABELS: Record<PeopleSort, string> = { aktiv: "Aktiv", folgende: "Folgende", neu: "Neu" };

/** `?sort=` der Köpfe; alles Unbekannte ist „Aktiv“. */
export function parsePeopleSort(value: string | undefined): PeopleSort {
  return PEOPLE_SORTS.find((sort) => sort === value) ?? "aktiv";
}

/** So viele Köpfe kommen mit jedem „Mehr laden“ dazu. */
export const PEOPLE_PAGE_SIZE = 20;
/**
 * Weiter als bis hier blättert die Übersicht nicht: zehn Seiten sind 200 Köpfe. Jede Seite zeigt
 * alle davor mit – eine höhere Grenze ließe eine einzelne Anfrage (auch die eines Suchroboters)
 * den Server sekundenlang beschäftigen. Wer jemanden Bestimmtes sucht, nimmt die Suche.
 */
export const PEOPLE_MAX_PAGE = 10;

/**
 * `?vor=` der Listen „Folgende“ und „Folgt“: nur die Form, die diese Listen selbst ausgeben –
 * „<Zeitpunkt des Folgens>_<Kennung des Kontos>“. Alles andere zählt als „von vorn“.
 */
export function parseFollowCursor(value: string | undefined): string | null {
  if (!value) return null;
  return /^\d{1,16}_[a-z0-9]{6,40}$/.test(value) ? value : null;
}

/** `?seite=` der Köpfe: eine ganze Zahl ab 1, begrenzt. */
export function parsePeoplePage(value: string | undefined): number {
  if (!value || !/^\d{1,4}$/.test(value)) return 1;
  return Math.min(Math.max(1, Number(value)), PEOPLE_MAX_PAGE);
}

/** Adresse der Köpfe; Standardwerte stehen nicht in der Adresse. */
export function peopleHref(sort: PeopleSort = "aktiv", page = 1): string {
  const query = new URLSearchParams();
  if (sort !== "aktiv") query.set("sort", sort);
  if (page > 1) query.set("seite", String(page));
  const text = query.toString();
  return text ? `/koepfe?${text}` : "/koepfe";
}

export type ProfileTab = "thinkles" | "essays" | "antworten";

export const PROFILE_TABS: ProfileTab[] = ["thinkles", "essays", "antworten"];
export const PROFILE_TAB_LABELS: Record<ProfileTab, string> = { thinkles: "Thinkles", essays: "Essays", antworten: "Antworten" };

/** `?tab=` eines Profils; alles Unbekannte ist „Thinkles“. */
export function parseProfileTab(value: string | undefined): ProfileTab {
  return PROFILE_TABS.find((tab) => tab === value) ?? "thinkles";
}

/** Adresse eines Profils; „Thinkles“ ist der Standard und steht nicht in der Adresse. */
export function profileHref(username: string, tab: ProfileTab = "thinkles"): string {
  const base = `/koepfe/${encodeURIComponent(username)}`;
  return tab === "thinkles" ? base : `${base}?tab=${tab}`;
}

/**
 * Die Website eines Profils als Link – nur http und https, sonst nichts (kein javascript:,
 * kein mailto:). `label` ist die Adresse ohne Schema, ohne „www.“ und ohne Schrägstrich am Ende.
 */
export function websiteLink(value: string): { href: string; label: string } | null {
  const text = value.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!url.hostname.includes(".") || url.username || url.password) return null;
  const host = url.host.replace(/^www\./i, "");
  let rest = `${url.pathname}${url.search}`;
  if (rest.endsWith("/")) rest = rest.slice(0, -1);
  let label = `${host}${rest}`;
  try {
    label = decodeURI(label);
  } catch {
    // Unvollständige Prozentfolge: die Adresse bleibt, wie sie ist.
  }
  if (Array.from(label).length > 48) label = `${Array.from(label).slice(0, 47).join("")}…`;
  return { href: url.toString(), label };
}

/** Beschreibung eines Profils für Suchmaschinen und Vorschauen. */
export function profileDescription(profile: { displayName: string; username: string; tagline: string; bio: string }, siteName: string): string {
  const own = (profile.tagline || profile.bio).replace(/\s+/g, " ").trim();
  const intro = `${profile.displayName} (@${profile.username}) auf ${siteName}`;
  if (!own) return `${intro}: Thinkles, Essays und Antworten.`;
  const text = `${intro}: ${own}`;
  return Array.from(text).length > 180 ? `${Array.from(text).slice(0, 179).join("").trimEnd()}…` : text;
}
