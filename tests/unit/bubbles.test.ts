import { describe, expect, it } from "vitest";

import { bubbleLabel, bubbleName, shortName, toBubbleItem, toBubbleItems } from "@/components/bubbles/item";
import {
  BUBBLE,
  BUBBLE_TYPE,
  FIELD,
  type Measure,
  bubbleBase,
  chordAt,
  createNodes,
  fieldCapacity,
  fitBubble,
  lensLines,
  looseBreaks,
  newtonRings,
  orbSize,
  pack,
  relax,
  resonanceRange,
  seedPositions,
  softBreaks,
  solve,
  spreadSubset,
  step,
  topicBubbleSize,
  worstOverlap,
} from "@/components/bubbles/layout";
import { parseView } from "@/components/bubbles/view";
import type { PostView } from "@/server/posts/types";

/** Jedes Zeichen ist so breit wie die halbe Schriftgröße – reicht, um das Setzen zu prüfen. */
const measure: Measure = (text, font) => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 12);
  return Array.from(text).length * size * 0.5;
};
const fonts = { thought: "serif", ui: "sans-serif" };

const PHONE = { width: 393, height: 501 };
const DESK = { width: 444, height: 380 };

function post(overrides: Partial<PostView> = {}): PostView {
  return {
    id: "p1",
    kind: "text",
    status: "published",
    body: "Eine Antwort, die nichts kostet, ist noch kein Wissen.",
    author: { id: "u1", username: "helene", displayName: "Helene Brandt", tagline: "", avatarVersion: null, isDemo: false },
    topics: [{ id: "t1", slug: "technik-ki", name: "Technik & KI", hue: 215 }],
    media: null,
    essay: null,
    isReply: false,
    replyToId: null,
    rootId: null,
    originId: null,
    agentRole: null,
    publishedAt: 1_700_000_000_000,
    resonanceCount: 248,
    replyCount: 17,
    viewer: { resonated: false, bookmarked: false, isAuthor: false },
    href: "/t/p1",
    hiddenReason: null,
    isDemo: false,
    ...overrides,
  };
}

describe("Größe einer Blase", () => {
  it("wächst mit der Resonanz und bleibt zwischen kleinster und größter Blase", () => {
    const range = resonanceRange([0, 4, 25, 100]);
    const sizes = [0, 4, 25, 100].map((value) => bubbleBase(value, "text", range));
    expect(sizes[0]).toBe(BUBBLE.min);
    expect(sizes[3]).toBe(BUBBLE.max);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(new Set(sizes).size).toBe(4);
  });

  it("rechnet mit der Wurzel: viermal so viel Resonanz ist nicht viermal so groß", () => {
    const range = { min: 0, max: 400 };
    const small = bubbleBase(100, "text", range) - BUBBLE.min;
    const large = bubbleBase(400, "text", range) - BUBBLE.min;
    expect(large / small).toBeCloseTo(2, 5);
  });

  it("bläst kleine Unterschiede nicht auf", () => {
    const range = resonanceRange([0, 1]);
    expect(bubbleBase(1, "text", range) - bubbleBase(0, "text", range)).toBeLessThan((BUBBLE.max - BUBBLE.min) / 2);
    expect(bubbleBase(7, "text", { min: 7, max: 7 })).toBe(BUBBLE.min);
  });

  it("gibt Aufnahmen und Essays etwas mehr Raum, der Einladung eine feste Größe", () => {
    const range = { min: 0, max: 50 };
    expect(bubbleBase(10, "audio", range)).toBe(bubbleBase(10, "text", range) + BUBBLE.mediaBonus);
    expect(bubbleBase(10, "video", range)).toBe(bubbleBase(10, "essay", range));
    expect(bubbleBase(999, "invite", range)).toBe(BUBBLE.invite);
  });

  it("verträgt unsinnige Zahlen", () => {
    expect(bubbleBase(-5, "text", { min: -5, max: 10 })).toBe(BUBBLE.min);
    expect(bubbleBase(1e9, "text", { min: 0, max: 10 })).toBe(BUBBLE.max);
    expect(resonanceRange([])).toEqual({ min: 0, max: 0 });
  });

  it("lässt die Resonanz-Blase am Knopf langsam wachsen", () => {
    expect(orbSize(0)).toBe(30);
    expect(orbSize(96)).toBeGreaterThan(orbSize(9));
    expect(orbSize(1_000_000)).toBe(44);
  });
});

describe("Platz im Feld", () => {
  it("zeigt am iPhone und in der Seitenspalte so viele Blasen, wie lesbar bleiben", () => {
    expect(fieldCapacity(PHONE.width, PHONE.height)).toBe(11);
    expect(fieldCapacity(DESK.width, DESK.height)).toBe(9);
    expect(fieldCapacity(0, 500)).toBe(0);
    expect(fieldCapacity(4000, 4000)).toBe(18);
    expect(fieldCapacity(120, 120)).toBe(4);
  });

  it("liefert für jede Zahl von Blasen Ausgangslagen innerhalb des Felds, immer dieselben", () => {
    for (const wide of [false, true]) {
      for (let count = 0; count <= 18; count++) {
        const points = seedPositions(count, wide);
        expect(points).toHaveLength(count);
        for (const [x, y] of points) {
          expect(x).toBeGreaterThan(0.05);
          expect(x).toBeLessThan(0.95);
          expect(y).toBeGreaterThan(0.05);
          expect(y).toBeLessThan(0.95);
        }
        expect(seedPositions(count, wide)).toEqual(points);
      }
    }
  });

  it("verteilt eine Teilmenge gleichmäßig statt an einem Rand", () => {
    const points = seedPositions(12, false);
    const subset = spreadSubset([...points], 6);
    expect(subset).toHaveLength(6);
    expect(subset.some(([x]) => x < 0.4)).toBe(true);
    expect(subset.some(([x]) => x > 0.6)).toBe(true);
    expect(subset.some(([, y]) => y < 0.4)).toBe(true);
    expect(subset.some(([, y]) => y > 0.6)).toBe(true);
    expect(spreadSubset([...points], 20)).toHaveLength(12);
  });
});

describe("Packen", () => {
  const bases = [138, 120, 97, 104, 131, 110, 99, 112, 96, 118, 92];

  it.each([
    ["iPhone", PHONE],
    ["Seitenspalte", DESK],
    ["iPad", { width: 640, height: 640 }],
  ])("packt elf Blasen ohne Überlappung ins Feld (%s)", (_name, size) => {
    const nodes = createNodes(bases);
    const result = pack(nodes, size);
    expect(result.ok).toBe(true);
    expect(worstOverlap(nodes)).toBeLessThan(0.3);
    for (const node of nodes) {
      expect(node.x - node.r).toBeGreaterThanOrEqual(FIELD.padX - 0.01);
      expect(node.x + node.r).toBeLessThanOrEqual(size.width - FIELD.padX + 0.01);
      expect(node.y - node.r).toBeGreaterThanOrEqual(FIELD.padY - 0.01);
      expect(node.y + node.r).toBeLessThanOrEqual(size.height - FIELD.padY + 0.01);
      expect(node.hx).toBe(node.x);
      expect(node.hy).toBe(node.y);
    }
  });

  it("behält die Reihenfolge der Größen: mehr Resonanz bleibt größer", () => {
    const nodes = createNodes(bases);
    pack(nodes, PHONE);
    expect(nodes[0]!.r).toBeGreaterThan(nodes[8]!.r);
    expect(nodes[4]!.r).toBeGreaterThan(nodes[2]!.r);
  });

  it("ist bei gleicher Eingabe immer gleich", () => {
    const a = createNodes(bases);
    const b = createNodes(bases);
    pack(a, PHONE);
    pack(b, PHONE);
    expect(a.map((node) => [node.x, node.y, node.r])).toEqual(b.map((node) => [node.x, node.y, node.r]));
  });

  it("macht wenige Blasen nicht riesig", () => {
    const nodes = createNodes([100, 100, 100]);
    const result = pack(nodes, PHONE);
    expect(result.ok).toBe(true);
    expect(result.scale).toBeLessThanOrEqual(1.14);
  });

  it("meldet, wenn es zu viele für das Feld sind", () => {
    const nodes = createNodes(new Array<number>(30).fill(130));
    expect(pack(nodes, { width: 320, height: 300 }).ok).toBe(false);
    expect(pack([], PHONE).ok).toBe(false);
    expect(pack(createNodes([100]), { width: 0, height: 0 }).ok).toBe(false);
  });

  it("findet keinen Platz für eine Blase, die größer ist als das Feld", () => {
    expect(relax(createNodes([400]), { width: 200, height: 200 }, 1)).toBe(false);
  });

  it("trennt zwei Blasen, die aufeinander liegen, und lässt die gehaltene fast stehen", () => {
    const nodes = createNodes([100, 100]);
    for (const node of nodes) {
      node.r = 50;
      node.x = 200;
      node.y = 200;
    }
    solve(nodes, PHONE, 20, nodes[0]!);
    expect(worstOverlap(nodes)).toBeLessThan(0.3);
    expect(Math.hypot(nodes[0]!.x - 200, nodes[0]!.y - 200)).toBeLessThan(Math.hypot(nodes[1]!.x - 200, nodes[1]!.y - 200));
  });
});

describe("Bewegung", () => {
  it("treibt nur wenige Pixel um die Ruhelage und überlappt dabei nicht", () => {
    const nodes = createNodes([120, 110, 100, 96, 130, 104, 92]);
    pack(nodes, PHONE);
    for (let frame = 0; frame < 600; frame++) step(nodes, PHONE, frame * 16, null);
    expect(worstOverlap(nodes)).toBeLessThan(1);
    for (const node of nodes) expect(Math.hypot(node.x - node.hx, node.y - node.hy)).toBeLessThan(14);
  });

  it("steht bei „weniger Bewegung“ still", () => {
    const nodes = createNodes([120, 110, 100]);
    pack(nodes, PHONE);
    let moving = 1;
    for (let frame = 0; frame < 300; frame++) moving = step(nodes, PHONE, frame * 16, null, 0);
    expect(moving).toBeLessThan(0.05);
  });

  it("folgt dem Zeiger, und die anderen machen Platz", () => {
    const nodes = createNodes([120, 110, 100, 96]);
    pack(nodes, PHONE);
    const held = nodes[0]!;
    const target = { x: nodes[1]!.hx, y: nodes[1]!.hy };
    for (let frame = 0; frame < 120; frame++) step(nodes, PHONE, frame * 16, { node: held, ...target });
    expect(Math.hypot(held.x - target.x, held.y - target.y)).toBeLessThan(held.r);
    expect(worstOverlap(nodes)).toBeLessThan(6);
    // losgelassen kehrt sie in ihre Ruhelage zurück
    for (let frame = 0; frame < 900; frame++) step(nodes, PHONE, 2000 + frame * 16, null, 0);
    expect(Math.hypot(held.x - held.hx, held.y - held.hy)).toBeLessThan(6);
  });
});

describe("Text in einer Kugel", () => {
  it("kennt die Sehne eines Kreises", () => {
    expect(chordAt(50, 0, 0)).toBe(100);
    expect(chordAt(50, -30, 30)).toBeCloseTo(80, 5);
    expect(chordAt(50, 40, 60)).toBe(0);
  });

  it("setzt Wörter in die Zeilen und kürzt mit Auslassungspunkten", () => {
    const words = "Eine Theorie, die sich nie irren kann, weiß auch nichts.".split(" ");
    const all = lensLines(words, "400 12px serif", [80, 100, 100, 80], true, measure);
    expect(all?.cut).toBe(false);
    expect(all?.lines.flatMap((line) => line.words).join(" ")).toBe(words.join(" "));

    const short = lensLines(words, "400 12px serif", [80, 100], true, measure);
    expect(short?.cut).toBe(true);
    expect(short!.shown).toBeLessThan(words.length);
    for (const line of short!.lines) expect(line.width).toBeLessThanOrEqual(line.room);
    expect(lensLines(words, "400 12px serif", [80, 100], false, measure)).toBeNull();
  });

  it("lässt vor den Auslassungspunkten kein Satzzeichen und kein halbes Wort stehen", () => {
    const result = lensLines("Wissen beginnt, wo ich für einen Satz geradestehen muss".split(" "), "400 12px serif", [104], true, measure);
    expect(result?.lines[0]?.words.join(" ")).toBe("Wissen beginnt");
    const broken = lensLines("Die Aufmerksamkeit gehört niemandem".split(" "), "400 12px serif", [66], true, measure);
    expect(broken?.lines[0]?.words.join(" ")).toBe("Die");
  });

  it("trennt ein Wort, das in keine Zeile passt, an einer vorsichtigen Stelle", () => {
    expect(softBreaks("Aufmerksamkeit")).toEqual([7, 10]);
    expect(softBreaks("Sprachmodell")).toContain(6);
    expect(softBreaks("Maschine")).toEqual([]);
    expect(softBreaks("Glück")).toEqual([]);
    expect(softBreaks("Zahnarztstuhl")).toEqual([]);
    const result = lensLines("Wem gehört die Aufmerksamkeit?".split(" "), "400 12px serif", [84, 84, 60], true, measure);
    expect(result?.lines.map((line) => line.words.join(" "))).toEqual(["Wem gehört die", "Aufmerksam-", "keit?"]);
    expect(result?.cut).toBe(false);
  });

  it("gibt auf, wenn schon das erste Wort nicht passt", () => {
    expect(lensLines(["Maschine"], "400 12px serif", [20, 20], true, measure)).toBeNull();
  });

  it("bricht ein Wort, das in keine Zeile passt, im Notfall an beliebiger Stelle – nur wenn das erlaubt ist", () => {
    // Weitere Silbenfugen für den Notfall: vor einem einzelnen Konsonanten zwischen zwei Vokalen.
    expect(looseBreaks("Grundgleichungen")).toEqual([9]);
    expect(looseBreaks("Vereinigung")).toEqual([5, 7]);
    expect(looseBreaks("Glück")).toEqual([]);
    // Ohne die Erlaubnis bleibt alles wie bisher (die große Blase auf /t/<id> probiert erst kleinere Schriften).
    expect(lensLines(["Grundgleichungen"], "400 12px serif", [60, 60], false, measure)).toBeNull();
    // Mit Erlaubnis: an der Silbenfuge, mit Trennstrich; jede Zeile hält ihr Maß.
    const word = lensLines(["Grundgleichungen"], "400 12px serif", [60, 60], false, measure, true);
    expect(word?.lines.map((line) => line.words.join(" "))).toEqual(["Grundglei-", "chungen"]);
    expect(word?.lines.map((line) => line.hyphenated)).toEqual([true, false]);
    expect(word?.cut).toBe(false);
    // Ein Wort ganz ohne Fuge: so viele Zeichen, wie passen.
    const caps = lensLines(["MWMWMWMWMWMWMWMWMWMW"], "400 12px serif", [50, 50, 50], false, measure, true);
    expect(caps?.lines.map((line) => line.words.join(" "))).toEqual(["MWMWMWM-", "WMWMWMW-", "MWMWMW"]);
    for (const line of caps!.lines) expect(line.width).toBeLessThanOrEqual(line.room);
    // Eine Adresse bricht nach ihren Trennzeichen und bekommt nie einen Trennstrich.
    const url = lensLines(["https://example.org/ein/langer/pfad/index.html"], "400 12px serif", [100, 120, 100], false, measure, true);
    expect(url?.lines.map((line) => line.words.join(" "))).toEqual(["https://example.", "org/ein/langer/pfad/", "index.html"]);
    expect(url?.lines.map((line) => line.joined)).toEqual([true, true, false]);
    expect(url?.lines.some((line) => line.hyphenated)).toBe(false);
    // Ein Wort, das in eine andere Zeile passt, wird nicht zerhackt: lieber früher enden.
    const fitting = lensLines("Wer hört dem Schweigen zu".split(" "), "400 12px serif", [80, 30], true, measure, true);
    expect(fitting?.lines.map((line) => line.words.join(" "))).toEqual(["Wer hört"]);
  });

  it("kürzt ein Wort, das in keine Zeile passt, mitten im Wort – die Auslassungspunkte stehen dann ohne Abstand", () => {
    const result = lensLines(["Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz", "gibt", "es"], "400 12px serif", [70, 80], true, measure, true);
    expect(result?.cut).toBe(true);
    expect(result?.tight).toBe(true);
    expect(result?.lines).toHaveLength(2);
    const last = result!.lines[1]!;
    expect(last.hyphenated).toBe(false);
    expect(last.words.join(" ").endsWith("-")).toBe(false);
    expect(last.width).toBeLessThanOrEqual(last.room);
    // Was zu lesen ist, ist der Anfang des Wortes – nichts fehlt dazwischen.
    const visible = result!.lines.map((line, index) => (result!.lines[index]!.hyphenated ? line.words.join(" ").slice(0, -1) : line.words.join(" "))).join("");
    expect("Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz".startsWith(visible)).toBe(true);
    expect(visible.length).toBeGreaterThan(18);
    // Der gezeigte Anteil zählt mit: zwei Zeilen zeigen mehr als eine.
    const one = lensLines(["Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz"], "400 12px serif", [80], true, measure, true);
    expect(one?.tight).toBe(true);
    expect(result!.shown).toBeGreaterThan(one!.shown);
    expect(result!.shown).toBeLessThan(1);
  });

  it("lässt keine Blase leer, auch wenn der Gedanke mit einer Adresse oder einem sehr langen Wort beginnt", () => {
    const LONG = "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz";
    const contents = [
      { who: "H. Brandt", text: "https://de.wikipedia.org/wiki/Donaudampfschifffahrtsgesellschaft – lesenswert, weil es das Wort wirklich gab.", media: null },
      { who: "H. Brandt", text: LONG.slice(0, 45), media: null },
      { who: "H. Brandt", text: LONG, media: null },
      { who: "Fremd", text: "Arbeitsunfähigkeitsbescheinigung", media: null },
      { who: "Fremd", text: "MWMWMWMWMWMWMWMWMWMWMWMWMWMWMW", media: null },
      { who: "E. Varga", text: `${LONG} als Aufnahme`, media: { wave: true, label: "1:42" } },
      { who: "T. Weiss", text: `Unabhängigkeitserklärungsunterzeichnungszeremonie${LONG}`, media: { wave: false, label: "5\u00a0Min." } },
    ];
    for (const content of contents) {
      for (let r = 35; r <= 85; r++) {
        const fit = fitBubble(r, content, fonts, measure);
        expect(fit.lines.length, `r=${r} „${content.text.slice(0, 20)}“: kein Text`).toBeGreaterThan(0);
        expect(fit.joined).toHaveLength(fit.lines.length);
        // Nichts ragt über den Kreis: keine Zeile ist breiter als der Durchmesser innen.
        for (const line of fit.lines) expect(measure(line, `400 ${fit.textSize}px serif`), `r=${r} „${line}“`).toBeLessThanOrEqual(2 * r * 0.855);
        // Eine einzelne gekürzte Zeile nur, wo wirklich nicht mehr Platz ist (kleinste Blasen mit Medienzeile).
        if (fit.cut && fit.lines.length === 1) expect(r, `„${fit.lines[0]}“ steht allein`).toBeLessThan(content.media ? 48 : 36);
      }
    }
  });

  it("nutzt den Platz der Blase: ein langes Wort mitten im Satz beendet den Text nicht nach einer Zeile", () => {
    // So stand es im Denkraum: eine Blase von 118 px zeigte nur „In den …“, weil „Grundgleichungen“ in keine Zeile passt.
    const content = { who: "F. Tannert", text: "In den Grundgleichungen der Physik kommt kein „Jetzt“ vor. Es gibt Zeitpunkte, aber keiner ist ausgezeichnet.", media: null };
    const fit = fitBubble(58, content, fonts, measure);
    expect(fit.lines.length).toBeGreaterThanOrEqual(3);
    expect(fit.lines.join(" ")).toMatch(/^In den Grundglei- chungen der Physik/);
    for (let r = 35; r <= 85; r++) {
      const each = fitBubble(r, content, fonts, measure);
      if (each.cut) expect(each.lines.length, `r=${r}: ${JSON.stringify(each.lines)}`).toBeGreaterThanOrEqual(2);
    }
  });

  it("zeigt wenigstens, von wem es ist, wenn kein Wort Platz hat", () => {
    const empty = fitBubble(60, { who: "A. B", text: "", media: null }, fonts, measure);
    expect(empty.who).toBe("A. B");
    expect(empty.lines).toEqual([]);
    const audio = fitBubble(60, { who: "E. Varga", text: "", media: { wave: true, label: "1:42" } }, fonts, measure);
    expect(audio.who).toBe("E. Varga");
    expect(audio.mediaLabel).toBe(true);
    // In einer winzigen Blase hat auch der Name keinen Platz – dann lieber nichts als etwas Abgeschnittenes.
    expect(fitBubble(12, { who: "Sehr Langer Name", text: "Text", media: null }, fonts, measure).who).toBe("");
  });

  it("setzt Name und Text in eine Blase: größere Blasen fassen mehr", () => {
    const content = { who: "H. Brandt", text: "Eine Antwort, die nichts kostet, ist noch kein Wissen. Wissen fängt dort an, wo ich für einen Satz geradestehen muss.", media: null };
    const small = fitBubble(48, content, fonts, measure);
    const large = fitBubble(72, content, fonts, measure);
    expect(small.lines.length).toBeGreaterThan(0);
    expect(large.lines.join(" ").length).toBeGreaterThan(small.lines.join(" ").length);
    expect(large.textSize).toBeGreaterThan(small.textSize);
    expect(small.cut).toBe(true);
    expect(small.lines[small.lines.length - 1]!.endsWith("…")).toBe(true);
    expect(small.textSize).toBeGreaterThanOrEqual(12);
    expect(large.textSize).toBeLessThanOrEqual(15.5);
  });

  it("setzt nichts kleiner als 12 px – auch nicht Name und Dauer in der kleinsten Blase", () => {
    const content = { who: "M. Castellan", text: "Wenn ein Programm schreibt, wer spricht dann, und wer steht dafür ein?", media: { wave: false, label: "5\u00a0Min." } };
    for (let r = 20; r <= 85; r++) {
      const fit = fitBubble(r, content, fonts, measure);
      expect(fit.textSize).toBeGreaterThanOrEqual(BUBBLE_TYPE.min);
      expect(fit.whoSize).toBeGreaterThanOrEqual(BUBBLE_TYPE.min);
      expect(fit.mediaSize).toBeGreaterThanOrEqual(BUBBLE_TYPE.min);
    }
    expect(BUBBLE_TYPE.min).toBe(12);
  });

  it("kürzt oder verbirgt den Namen, wo die Blase zu klein ist, statt ihn zu verkleinern", () => {
    const content = { who: "M. Castellan", text: "Wenn ein Programm schreibt, wer spricht dann, und wer steht dafür ein?", media: null };
    const large = fitBubble(66, content, fonts, measure);
    expect(large.who).toBe("M. Castellan");
    // Mit jedem Schritt kleiner wird der Name höchstens kürzer: erst ganz, dann der Nachname, dann nichts.
    const seen: string[] = [];
    for (let r = 66; r >= 30; r--) {
      const fit = fitBubble(r, content, fonts, measure);
      if (seen[seen.length - 1] !== fit.who) seen.push(fit.who);
      // Wer den Namen zeigt, zeigt auch den Gedanken.
      if (fit.who) expect(fit.lines.length).toBeGreaterThan(0);
    }
    expect(seen).toEqual(["M. Castellan", "Castellan", ""]);
    // Die kleinste Blase im Feld (70 px) zeigt den Gedanken – ohne Namen, aber lesbar.
    const smallest = fitBubble(35, content, fonts, measure);
    expect(smallest.lines.length).toBeGreaterThanOrEqual(2);
    // Ein einzelner Name lässt sich nicht kürzen: er steht ganz da oder gar nicht.
    const single = { ...content, who: "Platon" };
    expect(fitBubble(66, single, fonts, measure).who).toBe("Platon");
    expect(["Platon", ""]).toContain(fitBubble(36, single, fonts, measure).who);
  });

  it("lässt in einer kleinen Blase die Dauer weg, das Zeichen der Aufnahme bleibt", () => {
    const content = { who: "E. Varga", text: "Über das Zögern – und warum es keine Schwäche ist.", media: { wave: true, label: "1:42" } };
    const large = fitBubble(66, content, fonts, measure);
    expect(large.mediaLabel).toBe(true);
    const small = fitBubble(38, content, fonts, measure);
    expect(small.mediaLabel).toBe(false);
    expect(small.mediaHeight).toBe(16);
    expect(small.lines.length).toBeGreaterThan(0);
  });

  it("merkt sich, wo ein Wort über zwei Zeilen läuft", () => {
    const fit = fitBubble(50, { who: "", text: "Die Aufmerksamkeitsökonomie verändert unser Gespräch", media: null }, fonts, measure);
    expect(fit.hyphenated).toHaveLength(fit.lines.length);
    fit.lines.forEach((line, index) => expect(fit.hyphenated[index]).toBe(line.endsWith("-")));
    expect(fit.hyphenated).toContain(true);
  });

  it("lässt bei Aufnahmen Platz für die Medienzeile", () => {
    const content = { who: "E. Varga", text: "Über das Zögern – und warum es keine Schwäche ist.", media: { wave: true, label: "1:42" } };
    const fit = fitBubble(60, content, fonts, measure);
    const plain = fitBubble(60, { ...content, media: null }, fonts, measure);
    expect(fit.mediaHeight).toBe(16);
    expect(plain.mediaHeight).toBe(0);
    expect(fit.lines.length).toBeLessThanOrEqual(plain.lines.length);
    expect(fitBubble(45, content, fonts, measure).bars).toBeLessThan(fit.bars);
  });

  it("bleibt bei leerem Text und winziger Blase ruhig", () => {
    expect(fitBubble(60, { who: "A. B", text: "", media: null }, fonts, measure).lines).toEqual([]);
    expect(fitBubble(12, { who: "Sehr Langer Name", text: "Text", media: null }, fonts, measure).lines).toEqual([]);
  });
});

describe("Essay-Umschlag", () => {
  it("zeichnet Newtonsche Ringe: Radius wächst mit der Wurzel, Abstände werden enger", () => {
    const set = newtonRings("die-maschine", 400, 240);
    expect(set.rings.length).toBeGreaterThan(8);
    const radii = set.rings.map((ring) => ring.r);
    for (let index = 2; index < radii.length; index++) {
      expect(radii[index]! - radii[index - 1]!).toBeLessThan(radii[index - 1]! - radii[index - 2]! + 0.02);
    }
    expect(radii[3]! / radii[0]!).toBeCloseTo(2, 1);
    for (const ring of set.rings) {
      expect(ring.opacity).toBeGreaterThanOrEqual(0.1);
      expect(ring.opacity).toBeLessThanOrEqual(0.6);
    }
  });

  it("ist je Essay eigen und doch immer gleich", () => {
    expect(newtonRings("a", 400, 240)).toEqual(newtonRings("a", 400, 240));
    expect(newtonRings("a", 400, 240)).not.toEqual(newtonRings("b", 400, 240));
  });
});

describe("Themen-Blasen", () => {
  it("wachsen mit der Aktivität", () => {
    expect(topicBubbleSize(0, 20, "Zeit")).toBe(96);
    expect(topicBubbleSize(20, 20, "Zeit")).toBe(136);
    expect(topicBubbleSize(5, 20, "Zeit")).toBe(116);
    expect(topicBubbleSize(3, 0, "Zeit")).toBe(96);
    expect(topicBubbleSize(20, 20, "Zeit", "s")).toBeLessThan(topicBubbleSize(20, 20, "Zeit", "l"));
  });

  it("sind groß genug für ein langes Wort im Namen", () => {
    expect(topicBubbleSize(0, 20, "Medien & Öffentlichkeit")).toBeGreaterThan(topicBubbleSize(0, 20, "Zeit"));
    expect(topicBubbleSize(0, 20, "Donaudampfschifffahrtsgesellschaft")).toBeLessThanOrEqual(144);
  });
});

describe("Vom Beitrag zur Blase", () => {
  it("kürzt den Namen", () => {
    expect(shortName("Helene Brandt")).toBe("H. Brandt");
    expect(shortName("Anna Maria von Berg")).toBe("A. Berg");
    expect(shortName("  Platon ")).toBe("Platon");
    expect(shortName("")).toBe("");
  });

  it("beschriftet eine Blase mit Anfang, Art, Verfasserin und Resonanz", () => {
    expect(bubbleLabel(post())).toBe("Eine Antwort, die nichts kostet, ist noch kein Wissen. Thinkle von Helene Brandt. 248 Resonanz, 17\u00a0Antworten.");
    const audio = post({ kind: "audio", body: "Über das Zögern", media: { id: "m1", kind: "audio", durationMs: 102_000, width: null, height: null, peaks: [0.2, 0.8], hasPoster: false, status: "ready" }, replyCount: 1, resonanceCount: 96 });
    expect(bubbleLabel(audio)).toBe("Über das Zögern. Audio von Helene Brandt, 1 Minute 42 Sekunden. 96 Resonanz, 1\u00a0Antwort.");
    const essay = post({ kind: "essay", body: "Auszug", essay: { slug: "die-maschine", title: "Die Maschine, die nicht zweifelt", subtitle: "", readingMinutes: 9 }, replyCount: 0, href: "/essay/die-maschine" });
    expect(bubbleLabel(essay)).toBe("Die Maschine, die nicht zweifelt. Essay von Helene Brandt, 9\u00a0Minuten Lesezeit. 248 Resonanz.");
    // Ein Essay mit der Mindestlänge: Einzahl, nicht „1 Minuten“.
    const short = post({ kind: "essay", body: "Auszug", essay: { slug: "kurz", title: "Kurz gedacht", subtitle: "", readingMinutes: 1 }, replyCount: 0, href: "/essay/kurz" });
    expect(bubbleLabel(short)).toBe("Kurz gedacht. Essay von Helene Brandt, 1\u00a0Minute Lesezeit. 248 Resonanz.");
  });

  it("nennt eine Blase so, wie sie zu lesen ist: der Name beginnt mit dem sichtbaren Text", () => {
    const item = toBubbleItem(post());
    expect(bubbleName(item, null)).toBe("H. Brandt: Eine Antwort, die nichts kostet, ist noch kein Wissen. Thinkle von Helene Brandt. 248 Resonanz, 17\u00a0Antworten.");
    expect(bubbleName(item, { who: "Brandt", mediaLabel: false })).toBe("Brandt: Eine Antwort, die nichts kostet, ist noch kein Wissen. Thinkle von Helene Brandt. 248 Resonanz, 17\u00a0Antworten.");
    expect(bubbleName(item, { who: "", mediaLabel: false })).toBe(item.label);
    const audio = toBubbleItem(post({ kind: "audio", body: "Über das Zögern", media: { id: "m1", kind: "audio", durationMs: 102_000, width: null, height: null, peaks: [0.2, 0.8], hasPoster: false, status: "ready" } }));
    expect(bubbleName(audio, { who: "H. Brandt", mediaLabel: true })).toMatch(/^H\. Brandt, 1:42: Über das Zögern\. Audio von Helene Brandt, 1 Minute 42 Sekunden\./);
    expect(bubbleName(audio, { who: "H. Brandt", mediaLabel: false })).toMatch(/^H\. Brandt: Über das Zögern\./);
    expect(bubbleName(audio, { who: "", mediaLabel: true })).toMatch(/^1:42: Über das Zögern\./);
  });

  it("hält das Sichtbare Wort für Wort im Namen (Sprachsteuerung): in jeder Größe, auch mit getrenntem Wort", () => {
    // Wie die Prüfregel „label-content-name-mismatch“: die Wörter des sichtbaren Textes stehen
    // zusammenhängend und in derselben Reihenfolge im Namen. Bricht der Text mitten in einem Wort ab,
    // das in keine Zeile passt („Rindfleischetiket…“), ist das Sichtbare der Anfang dieses Wortes.
    const tokens = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]+/gu, "").trim().split(/\s+/).filter(Boolean);
    const contains = (name: string[], label: string[], openEnd: boolean) =>
      name.some((_, at) => label.every((word, index) => (openEnd && index === label.length - 1 ? name[at + index]?.startsWith(word) : name[at + index] === word)));
    const posts = [
      post({ body: "Die Aufmerksamkeitsökonomie verändert, worüber wir überhaupt noch miteinander sprechen können." }),
      post({ kind: "audio", body: "Über das Zögern – und warum es keine Schwäche ist.", media: { id: "m1", kind: "audio", durationMs: 102_000, width: null, height: null, peaks: null, hasPoster: false, status: "ready" } }),
      post({ kind: "essay", body: "Auszug", essay: { slug: "x", title: "Die Maschine, die nicht zweifelt", subtitle: "", readingMinutes: 9 } }),
      post({ body: "https://de.wikipedia.org/wiki/Donaudampfschifffahrtsgesellschaft – lesenswert, weil es das Wort wirklich gab." }),
      post({ body: "Das Wort Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz gibt es wirklich." }),
    ];
    let hyphens = 0;
    let joins = 0;
    let partials = 0;
    for (const entry of posts) {
      const item = toBubbleItem(entry);
      for (let r = 30; r <= 85; r++) {
        const fit = fitBubble(r, { who: item.who, text: item.text, media: item.mediaLabel ? { wave: item.kind === "audio", label: item.mediaLabel } : null }, fonts, measure);
        // So setzt das Feld die Blase: Name, Dauer, Zeilen – ein getrenntes Wort läuft ohne Lücke weiter.
        let visible = `${fit.who} ${fit.mediaLabel && item.mediaLabel ? item.mediaLabel : ""} `;
        fit.lines.forEach((line, index) => {
          if (fit.hyphenated[index]) hyphens++;
          if (fit.joined[index]) joins++;
          visible += fit.hyphenated[index] ? line.slice(0, -1) : fit.joined[index] ? line : `${line} `;
        });
        const openEnd = /[^\s\u00a0]…\s*$/.test(visible);
        if (openEnd) partials++;
        expect(contains(tokens(bubbleName(item, fit)), tokens(visible), openEnd), `r=${r}: „${visible}“ in „${bubbleName(item, fit)}“`).toBe(true);
      }
    }
    expect(hyphens).toBeGreaterThan(0);
    expect(joins).toBeGreaterThan(0);
    expect(partials).toBeGreaterThan(0);
  });

  it("gibt dem Feld, was es braucht: Farbton, Wellenform, Standbild", () => {
    const text = toBubbleItem(post());
    expect(text).toMatchObject({ id: "p1", href: "/t/p1", kind: "text", who: "H. Brandt", hue: 215, resonance: 248, mediaLabel: null, peaks: null, poster: null });

    const audio = toBubbleItem(post({ kind: "audio", media: { id: "m1", kind: "audio", durationMs: 102_000, width: null, height: null, peaks: [0.2, 0.8], hasPoster: false, status: "ready" } }));
    expect(audio).toMatchObject({ kind: "audio", mediaLabel: "1:42", peaks: [0.2, 0.8], poster: null });

    const video = toBubbleItem(post({ kind: "video", topics: [], media: { id: "m2", kind: "video", durationMs: 178_000, width: 1280, height: 720, peaks: null, hasPoster: true, status: "ready" } }));
    expect(video).toMatchObject({ kind: "video", mediaLabel: "2:58", poster: "/media/m2/poster", hue: null });

    const essay = toBubbleItem(post({ kind: "essay", essay: { slug: "x", title: "Titel", subtitle: "", readingMinutes: 9 } }));
    expect(essay).toMatchObject({ kind: "essay", text: "Titel", mediaLabel: "9\u00a0Min." });
  });

  it("begrenzt die Zahl der Blasen", () => {
    const posts = Array.from({ length: 30 }, (_, index) => post({ id: `p${index}` }));
    expect(toBubbleItems(posts)).toHaveLength(14);
    expect(toBubbleItems(posts, 5).map((item) => item.id)).toEqual(["p0", "p1", "p2", "p3", "p4"]);
  });
});

describe("Ansicht des Denkraums", () => {
  it("kennt nur Blasen und Strom", () => {
    expect(parseView("blasen")).toBe("blasen");
    expect(parseView("strom")).toBe("strom");
    expect(parseView("liste")).toBeNull();
    expect(parseView(undefined)).toBeNull();
    expect(parseView(["strom"])).toBeNull();
  });
});
