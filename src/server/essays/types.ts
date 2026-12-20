import type { PostStatus } from "@/db/schema";
import type { EssayDoc, EssayFootnoteEntry, EssayPublishIssue, EssayTocEntry } from "@/lib/essay";
import type { PostView, TopicRef } from "@/server/posts/types";

/**
 * Die Arbeitsfassung eines Essays, wie der Editor sie braucht. Nur die Verfasserin oder der
 * Verfasser bekommt sie zu sehen.
 */
export type EssayEditState = {
  id: string;
  status: PostStatus;
  /** entsteht bei der ersten Veröffentlichung; `null` = noch nie veröffentlicht */
  slug: string | null;
  /** Adresse der Leseansicht – nur gesetzt, solange der Essay veröffentlicht ist */
  publicHref: string | null;
  title: string;
  subtitle: string;
  doc: EssayDoc;
  topicIds: string[];
  /** bei jedem Speichern mitschicken; der Server zählt sie hoch */
  revision: number;
  /** Zeitpunkt des letzten Speicherns */
  savedAt: number;
  /** veröffentlicht, aber die Arbeitsfassung weicht vom öffentlichen Text ab */
  hasUnpublishedChanges: boolean;
  publishedAt: number | null;
  wordCount: number;
  readingMinutes: number;
  /** bei einer Replik: der Beitrag, auf den sie antwortet (falls noch sichtbar) */
  replyTo: PostView | null;
  /** true, wenn dies eine Replik ist, deren Bezug gelöscht oder ausgeblendet wurde */
  parentRemoved: boolean;
  /** die Thinkle, aus der der Essay ausgebaut wurde (falls noch sichtbar) */
  origin: PostView | null;
  /** Grund der Ausblendung durch die Moderation; nur bei status === "hidden" */
  hiddenReason: string | null;
};

export type SaveEssayDraftInput = {
  title: string;
  subtitle: string;
  /** das Dokument aus dem Editor: Objekt oder JSON-Text; wird hier geprüft */
  doc: unknown;
  topicIds: string[];
  /** die Revision, auf der diese Fassung aufbaut */
  revision: number;
};

export type SaveEssayDraftResult =
  | { ok: true; revision: number; savedAt: number; hasUnpublishedChanges: boolean; wordCount: number; readingMinutes: number }
  /** Der Essay wurde inzwischen woanders gespeichert. Nichts wurde überschrieben. */
  | { ok: false; code: "conflict"; error: string; current: EssayEditState }
  | { ok: false; code: "invalid" | "not_found"; error: string };

export type PublishEssayResult =
  | { ok: true; id: string; slug: string; href: string; firstPublication: boolean; publishedAt: number }
  | {
      ok: false;
      code: "rules" | "not_found" | "hidden" | "conflict";
      /** alle Meldungen in einem Satzgefüge – für Oberflächen, die nur eine Zeile zeigen */
      error: string;
      /** jede verletzte Regel einzeln; leer, wenn es nicht an den Regeln lag */
      issues: EssayPublishIssue[];
    };

/** Alles für die Leseansicht eines Essays. */
export type EssayReadView = {
  post: PostView;
  /** vom eigenen Renderer erzeugt; darf unverändert in die Seite */
  html: string;
  toc: EssayTocEntry[];
  footnotes: EssayFootnoteEntry[];
  wordCount: number;
  /** Zeitpunkt der letzten Überarbeitung, wenn nach der ersten Veröffentlichung noch einmal veröffentlicht wurde */
  revisedAt: number | null;
  /** „Replik auf …“: der beantwortete Beitrag, falls die schauende Person ihn sehen darf */
  replyTo: PostView | null;
  /** true, wenn dies eine Replik ist, deren Bezug nicht mehr verfügbar ist */
  parentRemoved: boolean;
  /** „Ausgebaut aus einer Thinkle“: die ursprüngliche Thinkle, falls noch sichtbar */
  origin: PostView | null;
  /** von der Moderation als „Essay der Woche“ ausgewählt */
  isFeatured: boolean;
  /** nur für die Verfasserin oder den Verfasser gefüllt: es gibt unveröffentlichte Änderungen */
  hasUnpublishedChanges: boolean;
};

/** Ein eigener Essay in der Übersicht „Entwürfe“. Titel, Umfang und Themen stammen aus der Arbeitsfassung. */
export type OwnEssayItem = {
  id: string;
  status: PostStatus;
  title: string;
  subtitle: string;
  /** Anfang des Textes der Arbeitsfassung */
  excerpt: string;
  topics: TopicRef[];
  wordCount: number;
  readingMinutes: number;
  /** zuletzt gespeichert */
  updatedAt: number;
  publishedAt: number | null;
  /** immer /schreiben/<id> */
  editHref: string;
  /** Leseansicht – nur gesetzt, solange der Essay veröffentlicht ist */
  publicHref: string | null;
  /** veröffentlicht, aber mit Änderungen, die noch nicht öffentlich sind */
  hasUnpublishedChanges: boolean;
  /** war schon einmal veröffentlicht und liegt wieder in den Entwürfen */
  wasPublished: boolean;
  isReplik: boolean;
  isExpandedThinkle: boolean;
};
