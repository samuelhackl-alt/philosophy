import { describe, expect, it } from "vitest";

import { POLL_MS, quotaText, regenerationText } from "@/components/agent/agent-rules";
import { afterDeleteHref, canExpandToEssay, deletedMessage, postNoun, postTitle, remainingChars, resonanceName } from "@/components/post/post-menu-rules";
import { excerpt } from "@/lib/text";

/** Regeln der Thinkle-Seite und des Gesprächs, die ohne Oberfläche auskommen. */

const thinkle = { kind: "text", isReply: false, agentRole: null } as const;
const reply = { kind: "audio", isReply: true, agentRole: null } as const;
const essay = { kind: "essay", isReply: false, agentRole: null } as const;
const replik = { kind: "essay", isReply: true, agentRole: null } as const;
const agent = { kind: "text", isReply: true, agentRole: "rueckfrage" } as const;

describe("postNoun", () => {
  it("nennt jede Art von Beitrag beim richtigen Namen", () => {
    expect(postNoun(thinkle).label).toBe("Thinkle");
    expect(postNoun(reply).label).toBe("Antwort");
    expect(postNoun(essay).label).toBe("Essay");
    expect(postNoun(replik).label).toBe("Replik");
    expect(postNoun(agent).label).toBe("KI-Beitrag");
  });

  it("beugt richtig für die Sätze der Oberfläche", () => {
    expect(`${postNoun(thinkle).capital} löschen?`).toBe("Die Thinkle löschen?");
    expect(`Mehr zu ${postNoun(essay).dative}`).toBe("Mehr zu diesem Essay");
    expect(`Rund um ${postNoun(agent).accusative}`).toBe("Rund um diesen KI-Beitrag");
    expect(`Rund um ${postNoun(reply).accusative}`).toBe("Rund um diese Antwort");
  });

  it("meldet das Löschen als ganzen Satz", () => {
    expect(deletedMessage(thinkle)).toBe("Die Thinkle ist gelöscht.");
    expect(deletedMessage(reply)).toBe("Die Antwort ist gelöscht.");
    expect(deletedMessage(essay)).toBe("Der Essay ist gelöscht.");
    expect(deletedMessage(replik)).toBe("Die Replik ist gelöscht.");
    expect(deletedMessage(agent)).toBe("Der KI-Beitrag ist gelöscht.");
  });
});

describe("canExpandToEssay", () => {
  it("gilt nur für eine Thinkle, die keine Antwort und kein KI-Beitrag ist", () => {
    expect(canExpandToEssay(thinkle)).toBe(true);
    expect(canExpandToEssay({ kind: "video", isReply: false, agentRole: null })).toBe(true);
    expect(canExpandToEssay(reply)).toBe(false);
    expect(canExpandToEssay(essay)).toBe(false);
    expect(canExpandToEssay(agent)).toBe(false);
  });
});

describe("afterDeleteHref", () => {
  const top = { id: "a1", href: "/t/a1", replyToId: null, rootId: null };
  const answer = { id: "b2", href: "/t/b2", replyToId: "a1", rootId: "a1" };
  const orphan = { id: "c3", href: "/t/c3", replyToId: null, rootId: "a1" };

  it("bleibt in Listen und im Gespräch, wo man ist", () => {
    expect(afterDeleteHref(top, "/")).toBeNull();
    expect(afterDeleteHref(answer, "/t/a1")).toBeNull();
    expect(afterDeleteHref(answer, "/koepfe/helene")).toBeNull();
  });

  it("führt von der Seite des gelöschten Beitrags zum Beitrag davor oder in den Denkraum", () => {
    expect(afterDeleteHref(top, "/t/a1")).toBe("/");
    expect(afterDeleteHref(answer, "/t/b2")).toBe("/t/a1");
    expect(afterDeleteHref(orphan, "/t/c3")).toBe("/t/a1");
  });

  it("führt von der Leseansicht eines gelöschten Essays in den Denkraum", () => {
    expect(afterDeleteHref({ id: "e5", href: "/essay/ueber-zeit", replyToId: null, rootId: null }, "/essay/ueber-zeit")).toBe("/");
  });
});

describe("postTitle", () => {
  const author = { displayName: "Helene Brandt" };

  it("zitiert den Anfang des Gedankens", () => {
    expect(postTitle({ ...thinkle, body: "Wissen kostet etwas.", author }, excerpt)).toBe("„Wissen kostet etwas.“ – Helene Brandt");
  });

  it("kürzt lange Gedanken an einer Wortgrenze", () => {
    const title = postTitle({ ...thinkle, body: "Eine Antwort, die nichts kostet, ist noch kein Wissen. Wissen fängt dort an, wo ich für einen Satz geradestehen muss.", author }, excerpt);
    expect(title.startsWith("„Eine Antwort, die nichts kostet")).toBe(true);
    expect(title.endsWith("…“ – Helene Brandt")).toBe(true);
    expect(title.length).toBeLessThan(90);
  });

  it("benennt Aufnahmen ohne Beschreibung nach ihrer Art", () => {
    expect(postTitle({ kind: "audio", isReply: false, agentRole: null, body: "", author }, excerpt)).toBe("Audio von Helene Brandt");
    expect(postTitle({ kind: "video", isReply: true, agentRole: null, body: "", author }, excerpt)).toBe("Antwort als Video von Helene Brandt");
  });

  it("kennzeichnet KI-Beiträge schon im Titel", () => {
    const title = postTitle({ ...agent, body: "Vor wem steht jemand gerade?", author }, excerpt);
    expect(title).toBe("KI-Agent: „Vor wem steht jemand gerade?“ – freigegeben von Helene Brandt");
  });
});

describe("remainingChars", () => {
  it("zeigt die Zahl erst nahe der Grenze", () => {
    expect(remainingChars(0, 600)).toEqual({ left: 600, show: false, over: false });
    expect(remainingChars(509, 600).show).toBe(false);
    expect(remainingChars(510, 600)).toEqual({ left: 90, show: true, over: false });
    expect(remainingChars(600, 600)).toEqual({ left: 0, show: true, over: false });
  });

  it("meldet zu lange Texte", () => {
    expect(remainingChars(612, 600)).toEqual({ left: -12, show: true, over: true });
  });

  it("zeigt bei kleinen Grenzen mindestens die letzten 20 Zeichen an", () => {
    expect(remainingChars(79, 100).show).toBe(false);
    expect(remainingChars(80, 100).show).toBe(true);
  });
});

describe("resonanceName", () => {
  it("sagt, was der Knopf tut, und enthält Wort für Wort, was auf ihm steht (Zahl und „Resonanz“)", () => {
    // Auf dem Knopf steht „8 Resonanz“: wer das ausspricht (Sprachsteuerung), muss ihn damit treffen.
    expect(resonanceName(false, 8)).toBe("Resonanz geben. Bisher 8 Resonanz.");
    expect(resonanceName(true, 9)).toBe("Resonanz zurücknehmen. Jetzt 9 Resonanz.");
    expect(resonanceName(false, 1234)).toContain("1.234 Resonanz");
    expect(resonanceName(false, 0)).toBe("Resonanz geben. Bisher 0 Resonanz.");
  });
});

describe("Texte des KI-Agenten", () => {
  it("fragt alle anderthalb Sekunden nach", () => {
    expect(POLL_MS).toBe(1500);
  });

  it("nennt das verbleibende Tageskontingent", () => {
    expect(quotaText({ limit: 5, remaining: 3 })).toBe("Heute noch 3 von 5 Entwürfen möglich.");
    expect(quotaText({ limit: 5, remaining: 0 })).toBe("Für heute sind alle 5 Entwürfe verbraucht. Morgen geht es weiter.");
  });

  it("sagt, wie oft sich ein Entwurf noch neu erzeugen lässt", () => {
    expect(regenerationText(2)).toBe("Noch 2 neue Versuche möglich.");
    expect(regenerationText(1)).toBe("Noch 1 neuer Versuch möglich.");
    expect(regenerationText(0)).toBe("Neu erzeugen ist für diesen Entwurf aufgebraucht.");
  });
});
