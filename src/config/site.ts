/**
 * Name und Grundwerte der Plattform. Der Name steht NUR hier – nirgends sonst fest eintragen,
 * damit er sich an einer Stelle ändern lässt.
 */
export const site = {
  name: "Thinkle",
  claim: "Hier denkt das 21. Jahrhundert.",
  description:
    "Der Ort für originelle Gedanken: kurze Thinkles als Text, Audio oder Video, lange Essays und Gespräche über Philosophie, Wissenschaft, Politik und die Zukunft der Menschheit.",
  language: "de",
  locale: "de-DE",
  timeZone: "Europe/Berlin",
} as const;

/** Grenzen, die an mehreren Stellen gelten (Formulare, Prüfung auf dem Server, Aufnahme). */
export const limits = {
  thinkleChars: 600,
  captionChars: 140,
  audioSeconds: 180,
  videoSeconds: 120,
  audioBytes: 20 * 1024 * 1024,
  videoBytes: 120 * 1024 * 1024,
  topicsPerPost: 3,
  displayNameChars: 50,
  usernameMin: 3,
  usernameMax: 24,
  passwordMin: 10,
  passwordMax: 200,
  taglineChars: 100,
  bioChars: 600,
  websiteChars: 200,
  essayTitleChars: 140,
  essaySubtitleChars: 220,
  essayMinWords: 150,
  reportDetailsChars: 1000,
  avatarBytes: 400 * 1024,
} as const;

export const AGENT_ROLES = ["rueckfrage", "gegenrede", "zusammenfassung"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const agentRoleLabels: Record<AgentRole, { name: string; description: string }> = {
  rueckfrage: { name: "Rückfrage", description: "stellt eine einzige, genaue Frage an den Gedanken" },
  gegenrede: { name: "Gegenrede", description: "vertritt die stärkste Gegenposition" },
  zusammenfassung: { name: "Zusammenfassung", description: "hält fest, wo das Gespräch steht und was offen ist" },
};

export const REPORT_REASONS = ["spam", "beleidigung", "rechtsverstoss", "plagiat", "sonstiges"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const reportReasonLabels: Record<ReportReason, string> = {
  spam: "Spam oder Werbung",
  beleidigung: "Beleidigung oder Herabwürdigung",
  rechtsverstoss: "Verstoß gegen geltendes Recht",
  plagiat: "Plagiat oder fremder Text ohne Quelle",
  sonstiges: "Etwas anderes",
};
