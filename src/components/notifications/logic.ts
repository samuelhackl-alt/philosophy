import { type AgentRole, agentRoleLabels, site } from "@/config/site";
import { calendarDaysBetween, formatDate, formatDateTime, isoDate, relativeTime } from "@/lib/format";
import { excerpt } from "@/lib/text";

/**
 * Aus einer gespeicherten Mitteilung wird eine Zeile der Oberfläche: ein Satz, der Anfang des
 * Beitrags, das Ziel. Rein und ohne Datenbank – die Seite reicht die Rohdaten herein
 * (tests/unit/sammlung.test.ts).
 */

export type NotificationKind = "follow" | "resonance" | "reply" | "replik" | "agent_draft" | "hidden";

/** Eine Mitteilung, wie `listNotifications` sie liefert. */
export type NotificationSource = {
  id: string;
  type: NotificationKind;
  createdAt: number;
  read: boolean;
  postId: string | null;
  actor: { id: string; username: string; displayName: string; avatarVersion: number | null } | null;
};

/** Was die Zeile vom Beitrag braucht (ein Ausschnitt von `PostView`). */
export type NotificationPost = {
  id: string;
  kind: "text" | "audio" | "video" | "essay";
  body: string;
  isReply: boolean;
  href: string;
  hiddenReason: string | null;
  essay: { title: string } | null;
  /** gesetzt, wenn der Beitrag von einem KI-Agenten stammt (freigegeben von einem Mitglied) */
  agentRole: AgentRole | null;
};

export type NotificationItem = {
  id: string;
  type: NotificationKind;
  /** war beim Rendern noch ungelesen */
  unread: boolean;
  actor: { id: string; name: string; avatarVersion: number | null } | null;
  /** Wer gehandelt hat – fett am Satzanfang; leer bei Mitteilungen ohne Person */
  lead: string;
  /** der Rest des Satzes */
  text: string;
  /** Anfang des Beitrags oder der Grund der Ausblendung */
  quote: string | null;
  /**
   * Rolle des KI-Agenten, wenn das Zitat Maschinentext ist („Gegenrede“): die Zeile trägt dann
   * das Zeichen „KI“ und zeigt das Zitat in der Maschinenform. Sonst null.
   */
  ki: string | null;
  /** Hinweis, wenn der Beitrag nicht mehr zu sehen ist */
  note: string | null;
  /** Ziel der Zeile; null, wenn es keines mehr gibt */
  href: string | null;
  when: { text: string; iso: string; full: string };
};

export type NotificationGroup = { key: string; label: string; items: NotificationItem[] };

/** Wie viele Mitteilungen je „Mehr laden“ dazukommen, und bis wohin es weitergeht. */
export const NOTIFICATIONS_PAGE_SIZE = 30;
export const NOTIFICATIONS_MAX_PAGE = 10;

/** `?seite=`: 1 bis NOTIFICATIONS_MAX_PAGE. */
export function parseNotificationsPage(value: string | undefined): number {
  if (!value || !/^\d{1,3}$/.test(value)) return 1;
  return Math.min(Math.max(1, Number(value)), NOTIFICATIONS_MAX_PAGE);
}

export function notificationsHref(page = 1): string {
  return page > 1 ? `/mitteilungen?seite=${page}` : "/mitteilungen";
}

const GONE = "Der Beitrag ist nicht mehr zu sehen.";

/** „deiner Thinkle“, „deinem Essay“, „deiner Antwort“, „deiner Replik“ (Dativ). */
function yourPost(post: NotificationPost | null): string {
  if (!post) return "einem deiner Beiträge";
  if (post.kind === "essay") return post.isReply ? "deiner Replik" : "deinem Essay";
  return post.isReply ? "deiner Antwort" : "deiner Thinkle";
}

/** Der Anfang eines Beitrags: Titel des Essays, sonst der Text; Aufnahmen ohne Text heißen beim Namen. */
export function postQuote(post: NotificationPost | null, max = 120): string | null {
  if (!post) return null;
  if (post.kind === "essay" && post.essay?.title) return post.essay.title;
  const text = excerpt(post.body, max);
  if (text) return text;
  if (post.kind === "audio") return "Audio ohne Beschreibung";
  if (post.kind === "video") return "Video ohne Beschreibung";
  return null;
}

/**
 * Baut die Zeile. `post` ist der Beitrag der Mitteilung, so wie ihn das Mitglied sehen darf –
 * `null`, wenn er gelöscht oder nicht mehr sichtbar ist: dann bleibt der Satz, aber ohne Ziel.
 */
export function describeNotification(source: NotificationSource, post: NotificationPost | null, now: number = Date.now()): NotificationItem {
  const actor = source.actor ? { id: source.actor.id, name: source.actor.displayName, avatarVersion: source.actor.avatarVersion } : null;
  const who = actor?.name ?? "Jemand";
  const missing = source.type !== "follow" && !post;
  // Ein freigegebener KI-Beitrag ist nie „die Antwort von …“: Die Worte stammen von der Maschine.
  const kiRole = post?.agentRole ? agentRoleLabels[post.agentRole].name : null;
  const base = {
    id: source.id,
    type: source.type,
    unread: !source.read,
    actor,
    note: missing ? GONE : null,
    ki: null,
    when: { text: relativeTime(source.createdAt, now), iso: isoDate(source.createdAt), full: formatDateTime(source.createdAt) },
  };

  switch (source.type) {
    case "follow":
      return { ...base, lead: who, text: "folgt dir jetzt.", quote: null, href: source.actor ? `/koepfe/${source.actor.username}` : null };
    case "resonance":
      if (kiRole) {
        return { ...base, lead: who, text: "hat dem KI-Beitrag, den du freigegeben hast, Resonanz gegeben.", quote: postQuote(post), ki: kiRole, href: post?.href ?? null };
      }
      return { ...base, lead: who, text: `hat ${yourPost(post)} Resonanz gegeben.`, quote: postQuote(post), href: post?.href ?? null };
    case "reply":
      if (kiRole) {
        return { ...base, lead: who, text: "hat einen KI-Beitrag zu deinem Beitrag freigegeben.", quote: postQuote(post), ki: kiRole, href: post?.href ?? null };
      }
      return { ...base, lead: who, text: "hat dir geantwortet.", quote: postQuote(post), href: post?.href ?? null };
    case "replik":
      return { ...base, lead: who, text: "hat dir mit einer Replik geantwortet.", quote: postQuote(post), href: post?.href ?? null };
    case "agent_draft":
      return { ...base, actor: null, lead: "", text: "Ein KI-Beitrag wartet auf deine Freigabe.", quote: postQuote(post), href: post ? `${post.href}#ki` : null };
    case "hidden":
      return {
        ...base,
        actor: null,
        lead: "",
        text: "Dein Beitrag wurde ausgeblendet.",
        quote: post?.hiddenReason ? `Grund: ${post.hiddenReason}` : postQuote(post),
        note: post ? "Nur du siehst ihn noch. In den Richtlinien steht, was hier gilt." : GONE,
        href: post?.href ?? null,
      };
  }
}

const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: site.timeZone });

/** Überschrift eines Tages: „Heute“, „Gestern“, sonst das Datum. */
export function dayLabel(timestamp: number, now: number = Date.now()): string {
  // Nach Kalendertagen, nicht nach 24 Stunden: sonst stimmt „Gestern“ am Tag der Zeitumstellung nicht.
  const days = calendarDaysBetween(timestamp, now);
  if (days === 0) return "Heute";
  if (days === 1) return "Gestern";
  return formatDate(timestamp);
}

/** Fasst Mitteilungen (neueste zuerst) nach Tagen zusammen; die Reihenfolge bleibt. */
export function groupByDay<T extends { createdAt: number }>(entries: T[], now: number = Date.now()): { key: string; label: string; entries: T[] }[] {
  const groups: { key: string; label: string; entries: T[] }[] = [];
  for (const entry of entries) {
    const key = dayKeyFormat.format(entry.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.entries.push(entry);
    else groups.push({ key, label: dayLabel(entry.createdAt, now), entries: [entry] });
  }
  return groups;
}
