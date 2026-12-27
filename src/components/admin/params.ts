/**
 * Adressen und Texte des Moderationsbereichs – ohne Zugriff auf Server oder Browser, damit sie
 * sich einzeln prüfen lassen (tests/unit/admin-params.test.ts).
 */
import { plural } from "@/lib/format";

export const ADMIN_PATH = "/admin";

export const ADMIN_AREAS = ["meldungen", "beitraege", "themen", "konten", "betrieb"] as const;
export type AdminArea = (typeof ADMIN_AREAS)[number];

export const adminAreaLabels: Record<AdminArea, string> = {
  meldungen: "Meldungen",
  beitraege: "Beiträge",
  themen: "Themen",
  konten: "Konten",
  betrieb: "Betrieb",
};

/** Titel der Seite je Bereich („Meldungen – Moderation“): fünf Bereiche, fünf Titel. */
export function adminTitle(area: AdminArea): string {
  return `${adminAreaLabels[area]} – Moderation`;
}

export type ReportQueue = "offen" | "erledigt";
export type AccountStatusFilter = "alle" | "aktiv" | "gesperrt";

export type AdminQuery = {
  area: AdminArea;
  /** Meldungen: offene Warteschlange oder Erledigtes */
  queue: ReportQueue;
  /** Meldungen und Beiträge: ab hier weiterblättern */
  cursor: string | null;
  /** Konten: Suchwort */
  q: string;
  accountStatus: AccountStatusFilter;
  /** Konten: Seite ab 1 */
  page: number;
};

type RawParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

const CURSOR = /^\d{1,16}_[a-z0-9]{6,40}$/;

/** Liest die Angaben aus der Adresse; alles Unbekannte fällt auf die Voreinstellung zurück. */
export function parseAdminQuery(raw: RawParams): AdminQuery {
  const areaText = first(raw.bereich);
  const area = (ADMIN_AREAS as readonly string[]).includes(areaText) ? (areaText as AdminArea) : "meldungen";
  const statusText = first(raw.status);
  const cursor = first(raw.ab);
  const page = Number.parseInt(first(raw.seite), 10);
  return {
    area,
    queue: statusText === "erledigt" ? "erledigt" : "offen",
    cursor: CURSOR.test(cursor) ? cursor : null,
    q: first(raw.q).trim().slice(0, 80),
    accountStatus: statusText === "aktiv" || statusText === "gesperrt" ? statusText : "alle",
    page: Number.isFinite(page) && page >= 1 && page <= 10_000 ? page : 1,
  };
}

/** Baut eine Adresse im Moderationsbereich; leere Angaben und Voreinstellungen bleiben weg. */
export function adminHref(area: AdminArea, params: { status?: string; ab?: string | null; q?: string; seite?: number } = {}): string {
  const search = new URLSearchParams();
  if (area !== "meldungen") search.set("bereich", area);
  if (params.q) search.set("q", params.q);
  if (params.status && params.status !== "offen" && params.status !== "alle") search.set("status", params.status);
  if (params.ab) search.set("ab", params.ab);
  if (params.seite && params.seite > 1) search.set("seite", String(params.seite));
  const text = search.toString();
  return text ? `${ADMIN_PATH}?${text}` : ADMIN_PATH;
}

/** „3 offene Meldungen warten auf eine Entscheidung.“ */
export function openReportsLead(count: number): string {
  if (count === 0) return "Keine offenen Meldungen.";
  return count === 1 ? "1 offene Meldung wartet auf eine Entscheidung." : `${count} offene Meldungen warten auf eine Entscheidung.`;
}

type Tally = { total: number; created: number };
export type SeedSummaryLike = { people: Tally; thinkles: Tally; agentPosts: Tally; essays: Tally; revised?: number; skipped: string[] };
export type RemoveSummaryLike = { people: number; thinkles: number; essays: number };

/** Was das Einspielen bewirkt hat, in einem Satz – plus, was übersprungen wurde. */
export function seedSummaryText(summary: SeedSummaryLike): string {
  const created = summary.people.created + summary.thinkles.created + summary.agentPosts.created + summary.essays.created;
  const skipped = summary.skipped.length > 0 ? ` Übersprungen: ${summary.skipped.join("; ")}.` : "";
  // Überarbeitete Beispieltexte zieht das Einspielen an ihrer Stelle nach – auch das ist eine Änderung.
  const revised = summary.revised ? ` Auf den neuen Stand gebracht: ${plural(summary.revised, "Beispieltext", "Beispieltexte")}.` : "";
  if (created === 0 && revised) return `Die Beispielinhalte waren schon vorhanden.${skipped}${revised}`;
  if (created === 0) return `Die Beispielinhalte waren schon vollständig vorhanden. Es wurde nichts verändert.${skipped}`;
  const parts = [
    summary.people.created > 0 ? plural(summary.people.created, "Beispielprofil", "Beispielprofile") : "",
    summary.thinkles.created > 0 ? plural(summary.thinkles.created, "Thinkle", "Thinkles") : "",
    summary.agentPosts.created > 0 ? plural(summary.agentPosts.created, "KI-Beitrag", "KI-Beiträge") : "",
    summary.essays.created > 0 ? plural(summary.essays.created, "Essay", "Essays") : "",
  ].filter(Boolean);
  return `Eingespielt: ${joinList(parts)}. Alle Beispielprofile sind erfunden und als „Beispielprofil“ gekennzeichnet.${skipped}${revised}`;
}

/** Was das Entfernen bewirkt hat, in einem Satz. */
export function removeSummaryText(summary: RemoveSummaryLike): string {
  if (summary.people === 0 && summary.thinkles === 0 && summary.essays === 0) {
    return "Es waren keine Beispielinhalte vorhanden. Es wurde nichts verändert.";
  }
  const parts = [
    plural(summary.people, "Beispielprofil", "Beispielprofile"),
    plural(summary.thinkles, "Thinkle", "Thinkles"),
    plural(summary.essays, "Essay", "Essays"),
  ];
  return `Entfernt: ${joinList(parts)} – samt Resonanz, Bibliothekseinträgen und Folgen, die daran hingen. Echte Konten und ihre Beiträge wurden nicht verändert.`;
}

/** „a, b und c“ */
export function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} und ${parts[parts.length - 1]}`;
}
