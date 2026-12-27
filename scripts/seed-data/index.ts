/**
 * Die Beispielinhalte an einer Stelle – und eine Prüfung, die Tippfehler in den Daten findet,
 * bevor irgendetwas in die Datenbank geschrieben wird.
 *
 *   import { demoPeople, demoThinkles, demoEssays, demoDataIssues } from "./seed-data";
 */
import { existsSync } from "node:fs";
import path from "node:path";

import { AGENT_ROLES, type AgentRole, limits } from "@/config/site";
import { topicSeeds } from "@/config/topics";
import { countDocWords, htmlFragmentToDoc } from "@/lib/essay";
import { cleanText, countChars } from "@/lib/text";
import { checkAgentOutput } from "@/server/ai/prompt";

import { demoEssays, essaysDir, readEssayHtml } from "./essays";
import { demoPeople } from "./people";
import { demoThinkles } from "./thinkles";
import type { DemoPerson, DemoReply } from "./types";

export { demoEssays, readEssayHtml } from "./essays";
export { demoPeople } from "./people";
export { demoThinkles } from "./thinkles";
export type * from "./types";

/** Grenzen, die für die Beispieltexte gelten (strenger als die der Plattform). */
export const DEMO_RULES = {
  /** auch Kurzes gehört dazu: ein Satz, eine offene Frage */
  thinkleMinChars: 40,
  thinkleMaxChars: limits.thinkleChars,
  essayMinWords: 900,
  essayMaxWords: 1400,
  topLevelPerTopic: { min: 1, max: 5 },
} as const;

/** Eine Antwort samt der Stelle, an der sie hängt. */
export type FlatReply = { reply: DemoReply; depth: number; rootKey: string };

/** Alle Antworten unter einem Beitrag, Eltern vor Kindern. */
export function flattenReplies(replies: DemoReply[] | undefined, rootKey: string, depth = 1): FlatReply[] {
  return (replies ?? []).flatMap((reply) => [{ reply, depth, rootKey }, ...flattenReplies(reply.replies, rootKey, depth + 1)]);
}

/** Alle Antworten der Beispielinhalte: unter Thinkles und unter Essays. */
export function allDemoReplies(): FlatReply[] {
  return [
    ...demoThinkles.flatMap((thinkle) => flattenReplies(thinkle.replies, thinkle.key)),
    ...demoEssays.flatMap((essay) => flattenReplies(essay.replies, essay.key)),
  ];
}

export type DemoTotals = {
  people: number;
  /** Thinkles, die ein Gespräch eröffnen oder für sich stehen */
  thinkles: number;
  /** Antworten von Menschen (unter Thinkles und Essays) */
  replies: number;
  /** freigegebene KI-Beiträge */
  agentPosts: number;
  essays: number;
};

export function demoTotals(): DemoTotals {
  const replies = allDemoReplies();
  const agentPosts = replies.filter(({ reply }) => reply.agentRole).length;
  return {
    people: demoPeople.length,
    thinkles: demoThinkles.length,
    replies: replies.length - agentPosts,
    agentPosts,
    essays: demoEssays.length,
  };
}

/* ─────────────────────────────── Prüfung ─────────────────────────────── */

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/;

/** Was in keinem Beispieltext stehen soll: Ausrufezeichen, gerade Anführungszeichen, Bindestrich als Gedankenstrich, Emojis. */
function styleIssues(text: string): string[] {
  const issues: string[] = [];
  if (text.includes("!")) issues.push("enthält ein Ausrufezeichen");
  if (/["']/.test(text)) issues.push("enthält gerade Anführungszeichen statt „…“ oder ’");
  if (/\s-\s/.test(text)) issues.push("enthält einen Bindestrich als Gedankenstrich (richtig: – )");
  if (/\p{Extended_Pictographic}/u.test(text)) issues.push("enthält ein Emoji");
  if (/\s{2,}/.test(text.replace(/\n/g, ""))) issues.push("enthält doppelte Leerzeichen");
  return issues;
}

/** Kommt `word` als ganzes Wort vor? („Ada“ steht nicht in „Adagio“.) */
function containsWord(text: string, word: string): boolean {
  let from = 0;
  for (;;) {
    const at = text.indexOf(word, from);
    if (at < 0) return false;
    const before = text.slice(0, at).at(-1) ?? "";
    const after = text.slice(at + word.length).at(0) ?? "";
    if (!/[\p{L}\p{N}_]/u.test(before) && !/[\p{L}\p{N}_]/u.test(after)) return true;
    from = at + word.length;
  }
}

/**
 * Was an einem KI-Beitrag der Beispielinhalte nicht stimmt. Er muss bestehen, was jeder echte
 * Entwurf besteht (`checkAgentOutput`: eine Rückfrage hat genau eine Frage, kein Link, keine
 * Auszeichnung), und er nennt niemanden: Namen und Benutzernamen gehen nie an das Modell – so
 * steht es auf /ki –, also kann ein KI-Beitrag auch keinen kennen. Er spricht über Positionen.
 */
export function agentTextIssues(role: AgentRole, text: string, people: DemoPerson[] = demoPeople): string[] {
  const issues: string[] = [];
  const checked = checkAgentOutput(role, text);
  if (!checked.ok) issues.push(`besteht die Prüfung für KI-Entwürfe nicht – ${checked.error}`);
  else if (checked.body !== text) issues.push("enthält Auszeichnungen oder Zeichen, die die Prüfung für KI-Entwürfe entfernt");
  for (const person of people) {
    const parts = [person.username, ...person.name.split(/\s+/).filter(Boolean)];
    if (parts.some((part) => containsWord(text, part))) issues.push(`nennt einen Kopf beim Namen (${person.name}); ein KI-Beitrag spricht über Positionen`);
  }
  if (/Stimme\s+\d/.test(text)) issues.push("nennt eine Stimmen-Nummer");
  return issues;
}

function isMoment(value: { daysAgo: number; time: string }): boolean {
  return Number.isInteger(value.daysAgo) && value.daysAgo >= 0 && value.daysAgo <= 28 && TIME_PATTERN.test(value.time);
}

/** Minuten seit „vor 28 Tagen, 0 Uhr“ – nur zum Vergleichen zweier Zeitpunkte der Daten. */
function momentOrder(value: { daysAgo: number; time: string }): number {
  const [hours, minutes] = value.time.split(":").map(Number);
  return (28 - value.daysAgo) * 1440 + (hours ?? 0) * 60 + (minutes ?? 0);
}

/**
 * Prüft die Beispielinhalte gegen die Regeln der Plattform und gegen die Vorgaben für diese
 * Texte. Liefert alle Verstöße als deutsche Sätze; eine leere Liste heißt: alles in Ordnung.
 */
export function demoDataIssues(): string[] {
  const issues: string[] = [];
  const topicSlugs = new Set(topicSeeds.map((topic) => topic.slug));
  const usernames = new Set<string>();

  /* ── Köpfe ── */
  for (const person of demoPeople) {
    const where = `Kopf ${person.username}`;
    if (!USERNAME_PATTERN.test(person.username)) issues.push(`${where}: ungültiger Benutzername.`);
    if (usernames.has(person.username)) issues.push(`${where}: Benutzername kommt doppelt vor.`);
    usernames.add(person.username);
    if (countChars(person.name) < 2 || countChars(person.name) > limits.displayNameChars) issues.push(`${where}: Anzeigename zu kurz oder zu lang.`);
    if (countChars(person.tagline) === 0 || countChars(person.tagline) > limits.taglineChars) issues.push(`${where}: Kurzzeile fehlt oder ist zu lang.`);
    if (countChars(person.bio) === 0 || countChars(person.bio) > limits.bioChars) issues.push(`${where}: Biografie fehlt oder ist zu lang.`);
    for (const problem of [...styleIssues(person.tagline), ...styleIssues(person.bio)]) issues.push(`${where}: Text ${problem}.`);
    if (!Number.isInteger(person.joinedDaysAgo) || person.joinedDaysAgo < 29) issues.push(`${where}: muss vor den ersten Beiträgen beigetreten sein (mindestens 29 Tage).`);
    if (new Set(person.topics).size !== person.topics.length) issues.push(`${where}: folgt einem Thema doppelt.`);
    for (const slug of person.topics) if (!topicSlugs.has(slug)) issues.push(`${where}: unbekanntes Thema „${slug}“.`);
  }
  for (const person of demoPeople) {
    if (new Set(person.follows).size !== person.follows.length) issues.push(`Kopf ${person.username}: folgt jemandem doppelt.`);
    for (const other of person.follows) {
      if (other === person.username) issues.push(`Kopf ${person.username}: folgt sich selbst.`);
      else if (!usernames.has(other)) issues.push(`Kopf ${person.username}: folgt unbekanntem Kopf „${other}“.`);
    }
  }

  /* ── Texte von Thinkles und Antworten ── */
  const checkText = (where: string, author: string, text: string): void => {
    if (!usernames.has(author)) issues.push(`${where}: unbekannter Kopf „${author}“.`);
    const length = countChars(cleanText(text));
    if (length < DEMO_RULES.thinkleMinChars || length > DEMO_RULES.thinkleMaxChars) {
      issues.push(`${where}: ${length} Zeichen (erlaubt: ${DEMO_RULES.thinkleMinChars}–${DEMO_RULES.thinkleMaxChars}).`);
    }
    for (const problem of styleIssues(text)) issues.push(`${where}: Text ${problem}.`);
  };
  const seenTexts = new Set<string>();
  const checkReplies = (replies: DemoReply[] | undefined, parentWhere: string, parentAuthor: string): void => {
    // Die Stelle einer Antwort – unter welchem Beitrag, von wem, Mensch oder KI-Rolle – ist eindeutig:
    // Daran findet das Einspielen einen Beitrag wieder, dessen Text hier überarbeitet wurde.
    const places = new Set<string>();
    (replies ?? []).forEach((reply, index) => {
      const where = `${parentWhere} › Antwort ${index + 1} (${reply.author})`;
      checkText(where, reply.author, reply.text);
      if (seenTexts.has(reply.text)) issues.push(`${where}: derselbe Text kommt doppelt vor.`);
      seenTexts.add(reply.text);
      const place = `${reply.author}|${reply.agentRole ?? ""}`;
      if (places.has(place)) issues.push(`${where}: unter einem Beitrag antwortet jeder Kopf höchstens einmal selbst und gibt je KI-Rolle höchstens einen Beitrag frei.`);
      places.add(place);
      if (!Number.isInteger(reply.afterMinutes) || reply.afterMinutes < 1) issues.push(`${where}: „afterMinutes“ muss mindestens 1 sein.`);
      if (reply.agentRole && !AGENT_ROLES.includes(reply.agentRole)) issues.push(`${where}: unbekannte KI-Rolle.`);
      else if (reply.agentRole) for (const problem of agentTextIssues(reply.agentRole, reply.text)) issues.push(`${where}: KI-Beitrag ${problem}.`);
      if (!reply.agentRole && reply.author === parentAuthor) issues.push(`${where}: antwortet sich selbst.`);
      if (reply.agentRole && reply.replies?.length) issues.push(`${where}: unter einem KI-Beitrag stehen in den Beispielen keine Antworten.`);
      checkReplies(reply.replies, where, reply.agentRole ? parentAuthor : reply.author);
    });
  };

  /* ── Thinkles ── */
  const thinkleByKey = new Map<string, (typeof demoThinkles)[number]>();
  const perTopic = new Map<string, number>();
  const slots = new Set<string>();
  for (const thinkle of demoThinkles) {
    const where = `Thinkle ${thinkle.key}`;
    if (thinkleByKey.has(thinkle.key)) issues.push(`${where}: Schlüssel kommt doppelt vor.`);
    thinkleByKey.set(thinkle.key, thinkle);
    // Kopf und Uhrzeit sind die Stelle einer Thinkle (siehe oben): Sie kommt nur einmal vor.
    const slot = `${thinkle.author}|${thinkle.at.time}`;
    if (slots.has(slot)) issues.push(`${where}: ${thinkle.author} hat schon eine Thinkle um ${thinkle.at.time} Uhr – jede braucht ihre eigene Uhrzeit.`);
    slots.add(slot);
    checkText(where, thinkle.author, thinkle.text);
    if (seenTexts.has(thinkle.text)) issues.push(`${where}: derselbe Text kommt doppelt vor.`);
    seenTexts.add(thinkle.text);
    if (!isMoment(thinkle.at)) issues.push(`${where}: ungültiger Zeitpunkt.`);
    if (thinkle.topics.length < 1 || thinkle.topics.length > limits.topicsPerPost) issues.push(`${where}: braucht 1–${limits.topicsPerPost} Themen.`);
    if (new Set(thinkle.topics).size !== thinkle.topics.length) issues.push(`${where}: Thema doppelt.`);
    for (const slug of thinkle.topics) {
      if (!topicSlugs.has(slug)) issues.push(`${where}: unbekanntes Thema „${slug}“.`);
      perTopic.set(slug, (perTopic.get(slug) ?? 0) + 1);
    }
    checkReplies(thinkle.replies, where, thinkle.author);
  }
  for (const topic of topicSeeds) {
    const total = perTopic.get(topic.slug) ?? 0;
    if (total < DEMO_RULES.topLevelPerTopic.min || total > DEMO_RULES.topLevelPerTopic.max) {
      issues.push(`Thema ${topic.slug}: ${total} Thinkles (erwartet: ${DEMO_RULES.topLevelPerTopic.min}–${DEMO_RULES.topLevelPerTopic.max}).`);
    }
  }

  /* ── KI-Beiträge: genau einer je Rolle ── */
  const roles = allDemoReplies().flatMap(({ reply }) => (reply.agentRole ? [reply.agentRole] : []));
  for (const role of AGENT_ROLES) {
    const total = roles.filter((entry: AgentRole) => entry === role).length;
    if (total !== 1) issues.push(`KI-Rolle ${role}: ${total} Beiträge (erwartet: genau 1).`);
  }

  /* ── Essays ── */
  const essayByKey = new Map<string, (typeof demoEssays)[number]>();
  for (const essay of demoEssays) {
    const where = `Essay ${essay.key}`;
    if (essayByKey.has(essay.key)) issues.push(`${where}: Schlüssel kommt doppelt vor.`);
    if (!usernames.has(essay.author)) issues.push(`${where}: unbekannter Kopf „${essay.author}“.`);
    if (!isMoment(essay.at)) issues.push(`${where}: ungültiger Zeitpunkt.`);
    if (countChars(essay.title) < 3 || countChars(essay.title) > limits.essayTitleChars) issues.push(`${where}: Titel zu kurz oder zu lang.`);
    if (countChars(essay.subtitle) === 0 || countChars(essay.subtitle) > limits.essaySubtitleChars) issues.push(`${where}: Untertitel fehlt oder ist zu lang.`);
    for (const problem of [...styleIssues(essay.title), ...styleIssues(essay.subtitle)]) issues.push(`${where}: Titel oder Untertitel ${problem}.`);
    if (essay.topics.length < 1 || essay.topics.length > limits.topicsPerPost) issues.push(`${where}: braucht 1–${limits.topicsPerPost} Themen.`);
    for (const slug of essay.topics) if (!topicSlugs.has(slug)) issues.push(`${where}: unbekanntes Thema „${slug}“.`);
    if (essay.replyTo && essay.expandedFrom) issues.push(`${where}: kann nicht zugleich Replik und ausgebaute Thinkle sein.`);

    if (essay.replyTo) {
      // Der beantwortete Essay muss in der Liste davor stehen, damit er beim Einspielen schon da ist.
      const parent = essayByKey.get(essay.replyTo);
      if (!parent) issues.push(`${where}: Replik auf „${essay.replyTo}“, das nicht davor in der Liste steht.`);
      else if (momentOrder(parent.at) >= momentOrder(essay.at)) issues.push(`${where}: die Replik muss nach dem beantworteten Essay erscheinen.`);
      else if (parent.author === essay.author) issues.push(`${where}: Replik auf einen eigenen Essay.`);
    }
    if (essay.expandedFrom) {
      const origin = thinkleByKey.get(essay.expandedFrom);
      if (!origin) issues.push(`${where}: ausgebaut aus unbekannter Thinkle „${essay.expandedFrom}“.`);
      else if (origin.author !== essay.author) issues.push(`${where}: ausbauen kann man nur eine eigene Thinkle.`);
      else if (momentOrder(origin.at) >= momentOrder(essay.at)) issues.push(`${where}: der Essay muss nach seiner Thinkle erscheinen.`);
    }
    essayByKey.set(essay.key, essay);

    if (!existsSync(path.join(essaysDir(), essay.file))) {
      issues.push(`${where}: Datei ${essay.file} fehlt.`);
    } else {
      const html = readEssayHtml(essay.file);
      const text = html.replace(/<[^>]+>/g, " ");
      for (const problem of styleIssues(text.replace(/\s+/g, " "))) issues.push(`${where}: Text ${problem}.`);
      if (!/<h2>/.test(html)) issues.push(`${where}: braucht Zwischenüberschriften (h2).`);
      const footnotes = html.match(/<fn>/g)?.length ?? 0;
      if (footnotes > 5) issues.push(`${where}: ${footnotes} Fußnoten (höchstens 5).`);
      const words = countDocWords(htmlFragmentToDoc(html));
      if (words < DEMO_RULES.essayMinWords || words > DEMO_RULES.essayMaxWords) {
        issues.push(`${where}: ${words} Wörter (erwartet: ${DEMO_RULES.essayMinWords}–${DEMO_RULES.essayMaxWords}).`);
      }
    }
    checkReplies(essay.replies, where, essay.author);
  }
  if (demoEssays.filter((essay) => essay.featured).length > 1) issues.push("Höchstens ein Essay kann Essay der Woche sein.");

  return issues;
}
