/**
 * Form der Beispielinhalte. Alle Personen sind erfunden; ihre Beiträge werden von
 * scripts/seed.ts über die echten Funktionen der Plattform angelegt und als Beispiel markiert.
 */
import type { AgentRole } from "@/config/site";

/** Ein erfundener Kopf. `topics` und `follows` verweisen auf Themen-Slugs bzw. Benutzernamen. */
export type DemoPerson = {
  username: string;
  name: string;
  tagline: string;
  bio: string;
  /** „Dabei seit“: so viele Tage vor dem Einspielen */
  joinedDaysAgo: number;
  /** Themen, denen die Person folgt (Slugs aus src/config/topics.ts) */
  topics: string[];
  /** Köpfe, denen die Person folgt (Benutzernamen) */
  follows: string[];
};

/** Zeitpunkt relativ zum Einspielen: vor `daysAgo` Tagen um `time` Uhr (Europe/Berlin, „HH:MM“). */
export type DemoMoment = { daysAgo: number; time: string };

/** Eine Antwort in einem Gespräch. */
export type DemoReply = {
  /** Verfasserin oder Verfasser; bei KI-Beiträgen das Mitglied, das freigegeben hat */
  author: string;
  text: string;
  /** Minuten nach dem Beitrag, auf den geantwortet wird */
  afterMinutes: number;
  /** gesetzt bei einem freigegebenen KI-Beitrag */
  agentRole?: AgentRole;
  /** feste Zahl an Resonanz; ohne Angabe ergibt sie sich aus einer festen Streuung */
  resonance?: number;
  replies?: DemoReply[];
};

/** Eine Thinkle, die ein Gespräch eröffnet (oder für sich steht). */
export type DemoThinkle = {
  /** stabiler Name für Verweise innerhalb der Beispielinhalte */
  key: string;
  author: string;
  text: string;
  /** 1–3 Themen-Slugs; das erste färbt die Blase */
  topics: string[];
  at: DemoMoment;
  resonance?: number;
  bookmarks?: number;
  replies?: DemoReply[];
};

export type DemoEssay = {
  key: string;
  author: string;
  title: string;
  subtitle: string;
  /** Datei unter scripts/seed-data/essays/ */
  file: string;
  topics: string[];
  at: DemoMoment;
  /** Replik: Schlüssel des Essays, auf den geantwortet wird */
  replyTo?: string;
  /** „Ausgebaut aus einer Thinkle“: Schlüssel der Thinkle derselben Person */
  expandedFrom?: string;
  /** „Essay der Woche“ (höchstens einer) */
  featured?: boolean;
  resonance?: number;
  bookmarks?: number;
  /** Thinkles als Antworten unter dem Essay */
  replies?: DemoReply[];
};
