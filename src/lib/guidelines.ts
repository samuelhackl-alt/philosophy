/**
 * Die Richtlinien der Plattform – an einer Stelle, als Daten.
 *
 * Dieselbe Konstante speist die Seite /richtlinien und die KI-Moderation: Die KI prüft also genau
 * gegen den Text, den auch die Mitglieder lesen. Wer hier etwas ändert, ändert beides.
 * Diese Datei läuft auch im Browser (keine Server-Module importieren).
 */
import { site } from "@/config/site";

/* ─────────────────────────────── Was nicht erlaubt ist ─────────────────────────────── */

/** Die Verstöße, zu denen die KI-Moderation ein Veto vorschlagen kann. */
export const VETO_CATEGORIES = [
  "beleidigung",
  "hass",
  "drohung",
  "private_daten",
  "spam",
  "plagiat",
  "rechtswidrig",
] as const;
export type VetoCategory = (typeof VETO_CATEGORIES)[number];

/** Kategorie einer Empfehlung ohne Veto. */
export const NO_VETO_CATEGORY = "keine" as const;
export type ReviewCategory = VetoCategory | typeof NO_VETO_CATEGORY;

export type GuidelineRule = {
  id: VetoCategory;
  /** kurze Bezeichnung, auch im Hinweis an einem ausgeblendeten Beitrag */
  title: string;
  text: string;
};

export const guidelineRules: readonly GuidelineRule[] = [
  {
    id: "beleidigung",
    title: "Beleidigung und Belästigung",
    text: "Wer Menschen beschimpft, verhöhnt, bloßstellt oder ihnen nachstellt, greift die Person an und nicht den Gedanken. Das gilt auch, wenn es als Witz gemeint ist.",
  },
  {
    id: "hass",
    title: "Hass und Herabwürdigung",
    text: "Niemand wird wegen Herkunft, Hautfarbe, Religion, Geschlecht, sexueller Orientierung, Behinderung, Alter oder sozialer Lage abgewertet oder entmenschlicht.",
  },
  {
    id: "drohung",
    title: "Drohungen und Aufrufe zu Gewalt",
    text: "Wer Gewalt androht, sie anderen wünscht oder dazu aufruft, hat das Gespräch verlassen. Das gilt auch für Andeutungen, die erkennbar einschüchtern sollen.",
  },
  {
    id: "private_daten",
    title: "Private Daten anderer",
    text: "Adressen, Telefonnummern, private Nachrichten, Arbeitgeber oder Fotos anderer Menschen werden nicht ohne deren Einverständnis veröffentlicht – auch dann nicht, wenn sie anderswo auffindbar sind.",
  },
  {
    id: "spam",
    title: "Spam und Werbung",
    text: "Massenhaft gleiche Beiträge, Werbung, Lockangebote und Beiträge, die nur auf eine andere Seite führen sollen, haben hier keinen Platz.",
  },
  {
    id: "plagiat",
    title: "Plagiat",
    text: "Was du hier teilst, stammt von dir. Fremde Gedanken und Texte kennzeichnest du als Zitat und nennst, woher sie kommen. Fremdes als Eigenes auszugeben ist nicht erlaubt.",
  },
  {
    id: "rechtswidrig",
    title: "Rechtswidrige Inhalte",
    text: "Inhalte, die gegen geltendes Recht verstoßen, werden entfernt – zum Beispiel Volksverhetzung, Verleumdung, die Verletzung von Urheberrechten oder Anleitungen zu Straftaten.",
  },
];

export const vetoCategoryLabels = Object.fromEntries(guidelineRules.map((rule) => [rule.id, rule.title])) as Record<
  VetoCategory,
  string
>;

export function isVetoCategory(value: string): value is VetoCategory {
  return (VETO_CATEGORIES as readonly string[]).includes(value);
}

/** Bezeichnung einer Kategorie für die Oberfläche; leer, wenn es keine (bekannte) gibt. */
export function reviewCategoryLabel(category: string): string {
  return isVetoCategory(category) ? vetoCategoryLabels[category] : "";
}

/* ─────────────────────────────── Der Text der Richtlinien ─────────────────────────────── */

export type GuidelineSection = {
  /** stabile Kennung, taugt als Sprungmarke (#streit) */
  id: string;
  title: string;
  paragraphs: string[];
  /** einzelne Regeln mit eigener Überschrift (nur im Abschnitt „Was hier keinen Platz hat“) */
  rules?: readonly GuidelineRule[];
  /** Absätze, die nach den Regeln stehen */
  closing?: string[];
};

export type Guidelines = {
  title: string;
  /** Datum der letzten inhaltlichen Änderung (JJJJ-MM-TT) */
  updated: string;
  intro: string;
  sections: GuidelineSection[];
};

export const guidelines: Guidelines = {
  title: "Richtlinien",
  updated: "2026-12-20",
  intro: `${site.name} ist ein Ort für eigene Gedanken und für Gespräche, in denen man einander ernst nimmt. Diese Richtlinien sagen, was hier erwünscht ist, was nicht – und wie entschieden wird, wenn etwas gemeldet wird.`,
  sections: [
    {
      id: "streit",
      title: "Streit um Ideen ist erwünscht",
      paragraphs: [
        "Widersprich, zweifle, halte dagegen. Eine These scharf zu kritisieren ist kein Verstoß, sondern der Zweck dieses Ortes. Das gilt auch für unbequeme, unfertige und unpopuläre Gedanken – und für solche, die sich später als falsch herausstellen.",
        "Die Grenze verläuft zwischen dem Gedanken und dem Menschen: Du darfst jede These angreifen, aber niemanden herabsetzen, der sie vertritt. Gib eine Position in ihrer stärksten Form wieder, bevor du ihr widersprichst.",
      ],
    },
    {
      id: "grenzen",
      title: "Was hier keinen Platz hat",
      paragraphs: ["Diese Regeln gelten für Thinkles, Essays, Antworten, Aufnahmen und Profile gleichermaßen."],
      rules: guidelineRules,
      closing: [
        "Im Zweifel gilt: Ein Beitrag, der einer Idee widerspricht, bleibt stehen. Ein Beitrag, der einen Menschen angreift, nicht.",
      ],
    },
    {
      id: "ki",
      title: "KI-Beiträge sind gekennzeichnet und von einem Menschen freigegeben",
      paragraphs: [
        "KI-Agenten schreiben hier nie von sich aus. Ein Mitglied holt sie in ein Gespräch und wählt eine Rolle: Rückfrage, Gegenrede oder Zusammenfassung. Der Entwurf ist zunächst nur für dieses Mitglied sichtbar.",
        "Veröffentlicht wird ein KI-Beitrag erst, wenn das Mitglied ihn freigibt. Er trägt dann dauerhaft die Kennzeichnung „KI“, die Rolle und den Hinweis „freigegeben von …“. Wer freigibt, steht für den Beitrag ein wie für einen eigenen und kann ihn jederzeit löschen.",
        "Texte, die du mit einer KI außerhalb der Plattform erstellt hast, gibst du nicht als eigene Gedanken aus.",
      ],
    },
    {
      id: "melden",
      title: "Melden",
      paragraphs: [
        "An jedem Beitrag und jedem Profil findest du „Melden“. Du wählst einen Grund und kannst kurz beschreiben, worum es geht. Die Meldung geht an die Moderation; die gemeldete Person erfährt nicht, von wem sie stammt.",
        "Eine Meldung blendet nichts aus. Sie sorgt dafür, dass sich ein Mensch aus der Moderation den Beitrag ansieht. Melde, was gegen diese Richtlinien verstößt – nicht, was dir bloß widerstrebt.",
      ],
    },
    {
      id: "veto",
      title: "KI-Moderation und Veto",
      paragraphs: [
        "Wird ein Beitrag gemeldet, kann die KI-Moderation ihn gegen diese Richtlinien prüfen. Sie gibt eine Empfehlung ab: Veto oder kein Veto, dazu eine Kategorie und eine kurze Begründung.",
        "Die KI entscheidet nichts und blendet nichts aus. Jede Empfehlung geht an einen Menschen aus der Moderation, der das Veto bestätigt oder ablehnt. Ein abgelehntes Veto ändert nichts am Beitrag.",
        "Wird ein Veto bestätigt, wird der Beitrag ausgeblendet und trägt den Hinweis „Ausgeblendet nach KI-Veto, bestätigt von der Moderation“. Die Verfasserin oder der Verfasser bekommt eine Mitteilung mit dem Grund.",
      ],
    },
    {
      id: "folgen",
      title: "Was nach einem Verstoß geschieht",
      paragraphs: [
        "Ein Beitrag, der gegen die Richtlinien verstößt, wird ausgeblendet; du erfährst den Grund in deinen Mitteilungen. Ausgeblendete Beiträge bleiben für dich sichtbar, für andere nicht.",
        "Bei wiederholten oder schweren Verstößen kann die Moderation ein Konto sperren. Wenn du eine Entscheidung für falsch hältst, schreib an die Adresse im Impressum – ein Mensch sieht sie sich noch einmal an.",
      ],
    },
  ],
};

/**
 * Die Richtlinien als reiner Text – so bekommt sie die KI-Moderation zu lesen.
 * Enthält ausschließlich Text aus dieser Datei.
 */
export function guidelinesAsText(): string {
  const lines: string[] = [guidelines.intro, ""];
  for (const section of guidelines.sections) {
    lines.push(section.title.toUpperCase());
    lines.push(...section.paragraphs);
    for (const rule of section.rules ?? []) lines.push(`- ${rule.title} (Kategorie "${rule.id}"): ${rule.text}`);
    lines.push(...(section.closing ?? []), "");
  }
  return lines.join("\n").trim();
}
