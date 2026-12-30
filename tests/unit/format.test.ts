import { describe, expect, it } from "vitest";

import { calendarDaysBetween, cardTime, formatDateTime, formatDuration, plural, relativeTime, spokenDuration } from "@/lib/format";
import { cleanLine, cleanName, cleanPieces, cleanText, countChars, countWords, hasLetterOrDigit, hasVisibleText, splitLinks, unwantedSpans } from "@/lib/text";

/** Zeitpunkt in Berliner Winterzeit (UTC+1), z. B. at("2026-12-16", "01:00") */
function at(day: string, time: string): number {
  return Date.parse(`${day}T${time}:00+01:00`);
}

describe("relativeTime", () => {
  const now = at("2026-12-16", "10:00"); // ein Mittwoch

  it("nennt die letzten Minuten und Stunden", () => {
    expect(relativeTime(now - 20_000, now)).toBe("gerade eben");
    expect(relativeTime(now - 12 * 60_000, now)).toBe("vor 12\u00a0Min.");
    expect(relativeTime(at("2026-12-16", "07:00"), now)).toBe("vor 3\u00a0Std.");
  });

  it("sagt „gestern“ für den Kalendertag davor – auch wenn es nur eine Stunde her ist", () => {
    expect(relativeTime(at("2026-12-15", "08:00"), now)).toBe("gestern");
    expect(relativeTime(at("2026-12-15", "23:30"), at("2026-12-16", "00:30"))).toBe("gestern");
  });

  it("zählt danach Kalendertage und sagt nie „vor 1 Tagen“", () => {
    // Montagabend, gesehen in der Nacht auf Mittwoch: 30 Stunden her, aber zwei Kalendertage.
    expect(relativeTime(at("2026-12-14", "19:00"), at("2026-12-16", "01:00"))).toBe("vor 2\u00a0Tagen");
    expect(relativeTime(at("2026-12-14", "09:00"), now)).toBe("vor 2\u00a0Tagen");
    expect(relativeTime(at("2026-12-10", "23:00"), now)).toBe("vor 6\u00a0Tagen");
  });

  it("zeigt nach einer Woche das Datum, im Vorjahr mit Jahreszahl", () => {
    expect(relativeTime(at("2026-12-09", "09:00"), now)).toBe("9. Dez.");
    expect(relativeTime(at("2025-11-03", "09:00"), now)).toBe("3. November 2025");
  });

  it("liegt nie in der Zukunft", () => {
    expect(relativeTime(now + 60_000, now)).toBe("gerade eben");
  });

  it("bleibt am selben Tag bei Stunden – auch kurz vor Mitternacht", () => {
    expect(relativeTime(at("2026-12-16", "00:10"), at("2026-12-16", "23:45"))).toBe("vor 23\u00a0Std.");
    expect(relativeTime(at("2026-12-16", "00:00"), at("2026-12-16", "23:59"))).toBe("vor 23\u00a0Std.");
    expect(relativeTime(at("2026-12-16", "08:20"), at("2026-12-16", "10:00"))).toBe("vor 2\u00a0Std.");
  });

  it("zählt Kalendertage in Berlin, auch an den Tagen der Zeitumstellung", () => {
    // Herbst 2026: Sonntag, der 25. Oktober, hat 25 Stunden (um 3 Uhr zurück auf 2 Uhr).
    const saturdayEvening = Date.parse("2026-10-24T22:00:00+02:00");
    const sundayNight = Date.parse("2026-10-25T23:30:00+01:00");
    expect(calendarDaysBetween(saturdayEvening, sundayNight)).toBe(1);
    expect(relativeTime(saturdayEvening, sundayNight)).toBe("gestern");
    // Derselbe lange Sonntag: 00:10 Sommerzeit bis 23:50 Winterzeit sind fast 25 Stunden – und heute.
    expect(relativeTime(Date.parse("2026-10-25T00:10:00+02:00"), Date.parse("2026-10-25T23:50:00+01:00"))).toBe("vor 23\u00a0Std.");
    expect(relativeTime(Date.parse("2026-10-23T12:00:00+02:00"), sundayNight)).toBe("vor 2\u00a0Tagen");

    // Frühjahr 2026: Sonntag, der 29. März, hat 23 Stunden (um 2 Uhr vor auf 3 Uhr).
    const before = Date.parse("2026-03-28T23:30:00+01:00");
    const shortSunday = Date.parse("2026-03-29T23:50:00+02:00");
    expect(calendarDaysBetween(before, shortSunday)).toBe(1);
    expect(relativeTime(before, shortSunday)).toBe("gestern");
    expect(relativeTime(Date.parse("2026-03-29T00:30:00+01:00"), shortSunday)).toBe("vor 22\u00a0Std.");
    expect(relativeTime(shortSunday, Date.parse("2026-03-30T08:00:00+02:00"))).toBe("gestern");
    expect(relativeTime(before, Date.parse("2026-03-30T00:30:00+02:00"))).toBe("vor 2\u00a0Tagen");
  });
});

describe("cardTime – die Zeitangabe im Kopf einer Karte", () => {
  const now = at("2026-12-16", "10:00");

  it("schreibt ein früheres Jahr kurz: „23.11.2025“ – das lange Datum bleibt für den title", () => {
    const earlier = at("2025-11-23", "09:00");
    expect(cardTime(earlier, now)).toBe("23.11.2025");
    expect(cardTime(at("2025-11-03", "09:00"), now)).toBe("03.11.2025");
    expect(cardTime(at("2019-01-09", "09:00"), now)).toBe("09.01.2019");
    expect(relativeTime(earlier, now)).toBe("23. November 2025");
    expect(formatDateTime(earlier)).toBe("23. November 2025 um 09:00");
  });

  it("rechnet das Jahr in der Zeitzone der Plattform: Silvester kurz nach Mitternacht ist schon das neue Jahr", () => {
    const newYear = Date.parse("2026-01-01T00:20:00+01:00"); // in UTC noch der 31. Dezember 2025
    expect(cardTime(newYear, now)).toBe("1. Jan.");
    expect(cardTime(Date.parse("2025-12-31T23:40:00+01:00"), now)).toBe("31.12.2025");
    // am 2. Januar ist der 20. Dezember ein früheres Jahr – nach einer Woche steht das Datum kurz da
    expect(cardTime(at("2026-12-20", "09:00"), at("2027-01-02", "10:00"))).toBe("20.12.2026");
    expect(cardTime(at("2026-12-30", "09:00"), at("2027-01-02", "10:00"))).toBe("vor 3\u00a0Tagen");
  });

  it("ist sonst dasselbe wie relativeTime", () => {
    for (const then of [now - 20_000, now - 12 * 60_000, at("2026-12-16", "07:00"), at("2026-12-15", "08:00"), at("2026-12-10", "23:00"), at("2026-12-09", "09:00"), at("2026-01-02", "09:00"), now + 60_000]) {
      expect(cardTime(then, now)).toBe(relativeTime(then, now));
    }
  });
});

describe("Zahlen und Dauern", () => {
  it("setzt ein geschütztes Leerzeichen zwischen Zahl und Wort", () => {
    expect(plural(1, "Antwort", "Antworten")).toBe("1\u00a0Antwort");
    expect(plural(2418, "Antwort", "Antworten")).toBe("2.418\u00a0Antworten");
  });

  it("schreibt Dauern für Auge und Ohr", () => {
    expect(formatDuration(102_000)).toBe("1:42");
    expect(spokenDuration(102_000)).toBe("1 Minute 42 Sekunden");
    expect(spokenDuration(1_000)).toBe("1 Sekunde");
  });
});

describe("Links im Text", () => {
  const links = (text: string) => splitLinks(text).filter((part) => part.type === "link").map((part) => part.value);

  it("lässt Satzzeichen am Ende draußen", () => {
    expect(splitLinks("Lies https://example.org/a, dann weiter.")).toEqual([
      { type: "text", value: "Lies " },
      { type: "link", value: "https://example.org/a" },
      { type: "text", value: ", dann weiter." },
    ]);
    expect(links("Wirklich: https://example.org/a?b=c!?")).toEqual(["https://example.org/a?b=c"]);
  });

  it("behält eine schließende Klammer, die zur Adresse gehört", () => {
    expect(links("https://de.wikipedia.org/wiki/Zeit_(Philosophie)")).toEqual(["https://de.wikipedia.org/wiki/Zeit_(Philosophie)"]);
    expect(splitLinks("Siehe https://de.wikipedia.org/wiki/Zeit_(Philosophie).")).toEqual([
      { type: "text", value: "Siehe " },
      { type: "link", value: "https://de.wikipedia.org/wiki/Zeit_(Philosophie)" },
      { type: "text", value: "." },
    ]);
    expect(links("https://example.org/a_(b).")).toEqual(["https://example.org/a_(b)"]);
    expect(links("https://example.org/liste[1]")).toEqual(["https://example.org/liste[1]"]);
  });

  it("lässt eine Klammer draußen, die den Satz schließt", () => {
    expect(splitLinks("(siehe https://example.org/a)")).toEqual([
      { type: "text", value: "(siehe " },
      { type: "link", value: "https://example.org/a" },
      { type: "text", value: ")" },
    ]);
    expect(links("(vgl. https://de.wikipedia.org/wiki/Zeit_(Philosophie)).")).toEqual(["https://de.wikipedia.org/wiki/Zeit_(Philosophie)"]);
    expect(links("[https://example.org/a]")).toEqual(["https://example.org/a"]);
  });
});

describe("Texte aufräumen", () => {
  it("vereinheitlicht Umbrüche und Leerraum wie bisher", () => {
    expect(cleanText("  Zeile eins.  \r\n\r\n\r\n\r\nZeile zwei.\t\n")).toBe("Zeile eins.\n\nZeile zwei.");
    expect(cleanText("a \t \nb\rc")).toBe("a\nb\nc");
    expect(cleanText("Tab\tbleibt, Steuer\u0001zeichen\u007f nicht")).toBe("Tab\tbleibt, Steuerzeichen nicht");
    expect(cleanLine(" Eine\n Zeile \n")).toBe("Eine Zeile");
  });

  it("bleibt auch bei sehr langen Eingaben schnell (kein Ausdruck, der zurücksetzt)", () => {
    const inputs = [
      `${" ".repeat(200_000)}x`,
      `x${" \t".repeat(100_000)}x\n${" ".repeat(200_000)}`,
      `a${"\u200d".repeat(200_000)}b`,
      `Z${"\u0301".repeat(200_000)}`,
      "\n".repeat(200_000),
    ];
    const started = performance.now();
    expect(cleanText(inputs[0]!)).toBe("x");
    expect(cleanText(inputs[1]!)).toBe(`x${" \t".repeat(100_000)}x`);
    expect(cleanText(inputs[2]!)).toBe("ab");
    expect(countChars(cleanText(inputs[3]!))).toBe(1);
    expect(cleanText(inputs[4]!)).toBe("");
    for (const input of inputs) {
      cleanLine(input);
      cleanName(input);
    }
    // Der alte Ausdruck brauchte für 200 000 Leerzeichen über zehn Sekunden.
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("entfernt Richtungszeichen, Füllzeichen und was XML verbietet", () => {
    expect(cleanText("\u202enitsuA adA\u202c")).toBe("nitsuA adA");
    expect(cleanText("links\u200e \u200frechts \u2066x\u2069 \u061c")).toBe("links rechts x");
    expect(cleanText("Mod\u200beration So\u00adnne Wort\u2060laut")).toBe("Moderation Sonne Wortlaut");
    for (const filler of ["\u3164", "\u115f", "\u1160", "\u2800", "\uffa0", "\u180e", "\ufeff", "\u2028", "\u2029"]) {
      expect(cleanText(`${filler}${filler}`)).toBe("");
      expect(cleanName(`A${filler}B`)).toBe("AB");
    }
    expect(cleanText("T\ufffee\uffffl \ud800 Ende\udc00")).toBe("Tel  Ende");
    // Ein vollständiges Paar ist ein Zeichen und bleibt.
    expect(cleanText("Gut \u{1F642}")).toBe("Gut \u{1F642}");
  });

  it("lässt Schrift von rechts nach links und Zeichen anderer Schriften stehen", () => {
    expect(cleanText("שלום עולם")).toBe("שלום עולם");
    expect(cleanName("  مريم   الخطيب ")).toBe("مريم الخطيب");
    expect(cleanText("Tiếng Việt, ελληνικά, 日本語")).toBe("Tiếng Việt, ελληνικά, 日本語");
  });

  it("behält breitenlose Verbinder nur dort, wo sie etwas verbinden", () => {
    const family = "\u{1F469}\u200d\u{1F469}\u200d\u{1F467}";
    expect(cleanText(`${family} ä`)).toBe(`${family} ä`);
    expect(countChars(cleanText(`${family} ä`))).toBe(3);
    // Persisch schreibt „می‌خواهم“ mit einem breitenlosen Nichtverbinder.
    expect(cleanText("می\u200cخواهم")).toBe("می\u200cخواهم");
    expect(cleanText("\u200dRand\u200c")).toBe("Rand");
    expect(cleanText("a\u200d\u200d\u200cb")).toBe("ab");
    expect(cleanText("Wort \u200d Wort\u200d\nZeile")).toBe("Wort  Wort\nZeile");
    expect(cleanText("\u200d\u200c\u200d")).toBe("");
    // In Namen haben sie nichts verloren.
    expect(cleanName("Ada\u200d Lovelace\u200c")).toBe("Ada Lovelace");
  });

  it("begrenzt aufgesetzte Zeichen je Buchstabe", () => {
    const zalgo = `Z${"\u0335".repeat(3000)}a`;
    const clean = cleanText(zalgo);
    expect(Array.from(clean).length).toBe(1 + 6 + 1);
    expect(countChars(clean)).toBe(2);
    // Übliche Verbindungen bleiben unberührt (vietnamesisch: zwei Akzente; zerlegt eingegeben).
    expect(cleanText("Vie\u0302\u0323t")).toBe("Việt");
  });

  it("zählt aufgesetzte Zeichen erst nach den Verbindern und nach dem Zusammensetzen – ein Verbinder ist kein Buchstabe", () => {
    const m = "\u0301";
    // Sechs Akzente, Verbinder, sechs Akzente: ein Turm aus zwölf, nicht zwei aus sechs.
    expect(cleanText("q" + m.repeat(6) + "\u200c" + m.repeat(6) + "x")).toBe("q" + m.repeat(6) + "x");
    // Zwei Verbinder fallen weg – die Türme links und rechts davon sind danach einer.
    expect(cleanText("q" + m.repeat(6) + "\u200d\u200d" + m.repeat(6) + "x")).toBe("q" + m.repeat(6) + "x");
    // 500-mal „sechs Akzente + Verbinder“ auf einem Buchstaben: früher 3 000 Akzente und ein Zeichen im Zähler.
    expect(cleanText("q" + (m.repeat(6) + "\u200d").repeat(500))).toBe("q" + m.repeat(6));
    expect(cleanText("q" + (m.repeat(6) + "\u200d").repeat(500) + "a")).toBe("q" + m.repeat(6) + "\u200da");
    // „Z“ und der erste Akut werden „Ź“: gezählt wird, was danach noch aufgesetzt ist.
    const tower = cleanText("Z" + (m.repeat(6) + "\u200d").repeat(500));
    expect(tower).toBe("Ź" + m.repeat(5) + "\u200d" + m);
    expect(countChars(tower)).toBe(1);
    // Was zwischen Buchstabe und Akzent wegfällt, hindert sie nicht am Zusammenfinden (NFC kommt nach dem Streichen).
    expect(cleanText("a\u202e\u0308")).toBe("ä");
    expect(cleanText("e\u200b" + m + " e\u200d\u200d" + m)).toBe("é é");
    // In Namen fallen alle Verbinder weg – auch das, bevor gezählt wird: 47 Akzente auf einem Buchstaben bleiben nicht.
    const name = cleanName("Q" + (m.repeat(6) + "\u200d").repeat(7) + m.repeat(5) + " Guyen");
    expect(name).toBe("Q" + m.repeat(6) + " Guyen");
    expect(cleanLine("Titel q" + (m.repeat(6) + "\u200c").repeat(8) + "\n zwei")).toBe("Titel q" + m.repeat(6) + " zwei");
  });

  it("begrenzt, was als ein einziges Zeichen zählt: Ketten aus Anlauten, Hauttönen, verbundenen Emoji", () => {
    const graphemes = new Intl.Segmenter("de", { granularity: "grapheme" });
    const units = (text: string) => Array.from(graphemes.segment(text), (part) => part.segment);
    const longest = (text: string) => Math.max(0, ...units(text).map((unit) => unit.length));
    // Zeichen, die selbst Platz brauchen: alles außer aufgesetzten Zeichen, Verbindern und den Kennzeichen der Flaggen
    const widest = (text: string) => Math.max(0, ...units(text).map((unit) => Array.from(unit.replace(/[\p{M}\u200c\u200d\u{e0020}-\u{e007f}]/gu, "")).length));
    const chains: Record<string, string> = {
      "9 999 koreanische Anlaute": "\u1100".repeat(9999),
      "4 999 Hauttöne": "x" + "\u{1f3fb}".repeat(4999),
      "3 333 verbundene Emoji": Array<string>(3333).fill("😀").join("\u200d"),
      "Konsonanten mit Bindezeichen (Hindi)": "\u0915\u094d".repeat(4999) + "\u0915",
      "Konsonanten mit Bindezeichen (Khmer)": "\u1780\u17d2".repeat(4999) + "\u1780",
      "Vorsatzzeichen": "\u0600".repeat(9998) + "a",
      "Kennzeichen einer Flagge": "\u{1f3f4}" + "\u{e0067}".repeat(4999),
      "Thai mit angehängtem Vokal": "\u0e01" + "\u0e33".repeat(9998),
    };
    for (const [name, chain] of Object.entries(chains)) {
      for (const clean of [cleanText, cleanLine, cleanName]) {
        const once = clean(`vorher ${chain} nachher`);
        expect(longest(once), name).toBeLessThanOrEqual(30);
        // Höchstens zehn Zeichen, die Platz brauchen, je Einheit: so viel passt am Telefon in jede Karte.
        expect(widest(once), name).toBeLessThanOrEqual(10);
        // Im Text bleibt von der Kette eine Einheit (ein Name hat keine Verbinder: dort sind es 3 333 einzelne Emoji, und die zählen).
        if (clean !== cleanName) expect(countChars(once), name).toBeLessThanOrEqual("vorher  nachher".length + 1);
        expect(once.startsWith("vorher"), name).toBe(true);
        expect(once.endsWith("nachher"), name).toBe(true);
        expect(clean(once), name).toBe(once);
      }
    }
    expect(cleanText("\u1100".repeat(9999))).toBe("\u1100".repeat(10));
    // Was es wirklich gibt, bleibt, wie es ist.
    const real = [
      "\u{1f468}\u{1f3fb}\u200d\u{1f469}\u{1f3fc}\u200d\u{1f467}\u{1f3fd}\u200d\u{1f466}\u{1f3fe}", // Familie mit Hauttönen
      "\u{1f468}\u{1f3fb}\u200d\u2764\ufe0f\u200d\u{1f48b}\u200d\u{1f468}\u{1f3fc}", // Kuss mit Hauttönen
      "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}", // Flagge von England
      "\u{1f1e9}\u{1f1ea}\u{1f1e6}\u{1f1f9}", // zwei Flaggen
      "한글 \u1112\u1161\u11ab\u1100\u1173\u11af \u1107\u1109\u1100\u1161\u11a8", // Koreanisch, auch zerlegt eingegeben
      "कार्त्स्न्य क्षत्रिय हिंदी", // Hindi mit langen Ligaturen
      "ខ្ញុំស្រឡាញ់ភាសាខ្មែរ", // Khmer
      "ภาษาไทยทำน้ำ", // Thai
      "བོད་སྐད་ བསྒྲུབས", // Tibetisch
      "می\u200cخواهم مُحَمَّد שָׁלוֹם", // Persisch, Arabisch und Hebräisch mit Vokalzeichen
      "Việt Nam, ελληνικά, 日本語のテキスト, ｶﾞｷﾞｸﾞ",
    ];
    for (const text of real) {
      expect(cleanText(text)).toBe(text.normalize("NFC"));
      expect(cleanLine(text)).toBe(text.normalize("NFC"));
    }
  });

  it("liefert beim zweiten Durchlauf dasselbe – für jede Eingabe (Text, Zeile, Name)", () => {
    const m = "\u0301";
    const cases = [
      "q" + m.repeat(6) + "\u200c" + m.repeat(6),
      "q" + m.repeat(6) + "\u200d\u200d" + m.repeat(6) + "b",
      "Z" + (m.repeat(6) + "\u200d").repeat(500),
      "a\u202e\u0308 e\u200b" + m + "\u0344".repeat(6) + "\u0958\u093c".repeat(4),
      "\u01d6\u200b\u0323" + m.repeat(9) + "\u200c" + m.repeat(9) + " \u200c",
      "\u200d \u200c a\u200d\n\u200d\u202e\u200db",
      "\u0f73".repeat(5) + "\u200d\u200d" + "\u0f73".repeat(5),
      "\ud83d\ude00 lose Hälften \ud83d x\udc00",
      // Fällt eine überlange Einheit ganz weg, rücken ihre Nachbarn zusammen (Anlaut + Vokal werden eine Silbe).
      "\u1100" + "\u0600".repeat(40) + "x\u1161\u11a8 danach",
      ("\u1100".repeat(31) + "\u0600".repeat(31) + "😀\u200d").repeat(150),
      ("😀\u200d" + "\u0600".repeat(31)).repeat(300) + "😀",
      "Zeile\r" + "\ufe0f\uff9e".repeat(38) + "\u200d\u0995".repeat(7) + " Ende",
    ];
    // Zufall mit festem Anfang: jeder Lauf prüft dieselben Texte.
    const alphabet = [" ", "\t", "\n", "\r", "a", "ä", ".", "\u00a0", "x", "é", "e", "🙂", "\u0000", "\u200b", "\u200d", "\u200c", m, "\u0323", "\u3164", "\u202e", "👨", "ک", "\u1100", "\u1161", "\u11a8", "\uac00", "\uac01", "\u{1f3fb}", "\u0600", "\u{110bd}", "\u0915", "\u094d", "\u093c", "\u0958", "\u0e01", "\u0e33", "\u{e0067}", "\u{e007f}", "\u{1f3f4}", "\u{1f1e9}", "\ufe0f", "\u20e3", "1", "\u1780", "\u17d2", "\u0f73", "\u0344", "\u09c7", "\u09be", "\u0995", "\u09cd", "\ud83d", "\u2764", "\uff9e", "\uff76", "\u034f", "©"];
    let seed = 4711;
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const pick = () => alphabet[Math.floor(random() * alphabet.length)]!;
    for (let round = 0; round < 6000; round++) {
      let text = "";
      for (let part = 1 + Math.floor(random() * 12); part > 0; part--) {
        const piece = pick() + (random() < 0.5 ? pick() : "");
        text += piece.repeat(random() < 0.3 ? 1 + Math.floor(random() * 45) : 1);
      }
      cases.push(text);
    }
    const graphemes = new Intl.Segmenter("de", { granularity: "grapheme" });
    const unstable: string[] = [];
    for (const input of cases) {
      for (const clean of [cleanText, cleanLine, cleanName]) {
        const once = clean(input);
        if (clean(once) !== once) unstable.push(JSON.stringify(input));
        for (const { segment } of graphemes.segment(once)) if (segment.length > 30) unstable.push(`zu lang: ${JSON.stringify(input)}`);
      }
    }
    expect(unstable).toStrictEqual([]);
    // Eine Zeile bleibt auch im Reiniger für Text dieselbe, ein Name auch in dem für Zeilen.
    for (const input of cases.slice(0, 300)) {
      const line = cleanLine(input);
      expect(cleanText(line)).toBe(line);
      const name = cleanName(input);
      expect(cleanLine(name)).toBe(name);
    }
  });

  it("zählt Wörter, ohne sie an aufgesetzten Zeichen oder Verbindern zu teilen", () => {
    expect(countWords("Ein Satz mit fünf Wörtern.")).toBe(5);
    expect(countWords("  ")).toBe(0);
    expect(countWords("Rock’n’Roll und Müller-Lüdenscheidt, 3 Uhr")).toBe(5);
    // Hindi: Vokalzeichen und Bindezeichen sind aufgesetzte Zeichen mitten im Wort.
    expect(countWords("हिंदी भाषा")).toBe(2);
    expect(countWords("मैं हिंदी में सोचता हूँ")).toBe(5);
    // Arabisch und Hebräisch mit Vokalzeichen
    expect(countWords("مُحَمَّد يَكْتُبُ")).toBe(2);
    expect(countWords("שָׁלוֹם עוֹלָם")).toBe(2);
    // Persisch: der breitenlose Nichtverbinder steht im Wort.
    expect(countWords("می\u200cخواهم بنویسم")).toBe(2);
    // zerlegt eingegebene Umlaute (vor dem Reinigen) und Vietnamesisch
    expect(countWords("Ma\u0308dchen o\u0308ffnen Tu\u0308ren")).toBe(3);
    expect(countWords("Tiê\u0301ng Viê\u0323t")).toBe(2);
    // Ein Emoji aus mehreren Teilen ist kein Wort, ein Akzent allein auch nicht.
    expect(countWords("\u{1f468}\u200d\u{1f469}\u200d\u{1f467} \u0301 ja")).toBe(1);
    // Ohne Leerzeichen zwischen den Wörtern (Thai, Chinesisch) bleibt die Zahl eine Näherung: ein Satz, ein Wort.
    expect(countWords("ภาษาไทยไม่มีช่องว่าง")).toBe(1);
  });

  it("reinigt Text in Stücken nach denselben Regeln, über die Grenzen der Stücke hinweg", () => {
    // Für sich genommen wie cleanText – nur der Leerraum am Rand bleibt, er gehört zum Satz.
    expect(cleanPieces([" Ada\u202e nitsuA\u200b ", "\tund\r\ndie\u2060 Maschine  "])).toStrictEqual([" Ada nitsuA ", "\tund\ndie Maschine  "]);
    expect(cleanPieces([])).toStrictEqual([]);
    expect(cleanPieces(["", "\u200b", "a"])).toStrictEqual(["", "", "a"]);
    // Ein Verbinder am Rand eines Stücks verbindet mit dem Nachbarn; am Rand der Zeile und neben "\n" verbindet er nichts.
    expect(cleanPieces(["می\u200c", "خواهم"])).toStrictEqual(["می\u200c", "خواهم"]);
    expect(cleanPieces(["👨", "\u200d👩"])).toStrictEqual(["👨", "\u200d👩"]);
    expect(cleanPieces(["\u200da\u200c", "\n", "\u200db\u200c", "\u200cc\u200d"])).toStrictEqual(["a", "\n", "b", "c"]);
    // Aufgesetzte Zeichen zählen je Buchstabe, nicht je Stück – und ein Verbinder dazwischen ist kein Buchstabe.
    const m = "\u0301";
    expect(cleanPieces(["q" + m.repeat(4), m.repeat(4), m.repeat(4) + "x"])).toStrictEqual(["q" + m.repeat(4), m.repeat(2), "x"]);
    expect(cleanPieces(["q" + m.repeat(6) + "\u200d" + m.repeat(6) + "\u200c" + m.repeat(6) + "\u200dx"]).join("")).toBe("q" + m.repeat(6) + "\u200dx");
    // Ein Emoji aus zwei Hälften wird nie geteilt, auch wenn daneben etwas wegfällt.
    const note = "\u{1d165}"; // aufgesetztes Zeichen außerhalb der ersten 65 536 (zwei Hälften)
    const cut = cleanPieces(["a" + note.repeat(5), note.repeat(5) + "😀"]);
    expect(cut.join("")).toBe("a" + note.repeat(6) + "😀");
    expect(cut.every((piece) => !/[\ud800-\udfff]/u.test(piece))).toBe(true);
    // Zusammensetzen (NFC) kommt nach dem Streichen: „e“ und Akut finden zusammen, wenn nur Unsichtbares dazwischen stand.
    expect(cleanPieces(["e\u200b" + m, "e\u200d\u200d" + m])).toStrictEqual(["é", "é"]);
  });

  it("liefert beim zweiten Durchlauf dasselbe (Stücke)", () => {
    const m = "\u0301";
    const cases = [
      ["a" + m.repeat(6) + "\u200d\u200d" + m.repeat(6) + "b"],
      ["\u200d", "\u200c", " a\u200d", "\n", "\u200d\u202e\u200db"],
      ["e", "\u200b", m + "\u0344".repeat(6), "\u0958\u093c".repeat(4)],
      ["\u01d6\u200b\u0323" + m.repeat(9), "\u200c" + m.repeat(9) + " \u200c"],
      ["\u0f73".repeat(5) + "\u200d\u200d" + "\u0f73".repeat(5)],
      ["\ud83d", "\ude00 lose Hälften", "\udc00"],
    ];
    for (const pieces of cases) {
      const once = cleanPieces(pieces);
      expect(cleanPieces(once)).toStrictEqual(once);
      // … auch wenn leere Stücke inzwischen weggefallen sind (so speichert es der Essay)
      const kept = once.filter((piece) => piece.length > 0);
      expect(cleanPieces(kept)).toStrictEqual(kept);
    }
  });

  it("nennt dem Editor die Stellen, die in jedem Fall wegfallen", () => {
    const m = "\u0301";
    expect(unwantedSpans("ganz gewöhnlich, auch می\u200cخواهم und 👨\u200d👩")).toStrictEqual([]);
    expect(unwantedSpans("a\u202eb\u200b\u2060c")).toStrictEqual([[1, 2], [3, 5]]);
    expect(unwantedSpans("q" + m.repeat(9) + "x\ufeff")).toStrictEqual([[7, 10], [11, 12]]);
    const text = "\u200eAda\u202e nitsuA q" + m.repeat(30) + " \u00adEnde";
    const cut = unwantedSpans(text).reduceRight((rest, [from, to]) => rest.slice(0, from) + rest.slice(to), text);
    expect(cut).toBe(cleanText(text));
  });

  it("erkennt, ob etwas zu sehen ist", () => {
    expect(hasVisibleText("?")).toBe(true);
    expect(hasVisibleText("\u{1F642}")).toBe(true);
    expect(hasVisibleText("…")).toBe(true);
    expect(hasVisibleText("")).toBe(false);
    expect(hasVisibleText(" \u00a0\u3000\n")).toBe(false);
    expect(hasVisibleText("\ufe0f\u0301")).toBe(false);
    expect(hasVisibleText("\u{e0041}\u{e007f}")).toBe(false);
    // Plätze, an denen (noch) kein Zeichen steht und die kein Browser zeichnet – und solche, an denen nie eines stehen wird.
    for (const blank of ["\ufff0", "\ufff8\ufff1", "\u{e0000}", "\u{e0080}\u{e0fff}", "\u2065", "\ufdd0\ufdef", "\u{1fffe}", "\ufff0 \u0301\u{e0000}"]) {
      expect(hasVisibleText(blank), JSON.stringify(blank)).toBe(false);
      expect(hasVisibleText(cleanText(blank)), JSON.stringify(blank)).toBe(false);
      expect(hasVisibleText(cleanName(blank)), JSON.stringify(blank)).toBe(false);
    }
    // Ein Platz ohne Zeichen, den der Browser als Kästchen zeichnet, und ein Zeichen aus dem privaten Bereich sind zu sehen.
    expect(hasVisibleText("\u0378")).toBe(true);
    expect(hasVisibleText("\ue000")).toBe(true);
    expect(hasVisibleText("\ufffd")).toBe(true);
    for (const invisible of ["\u3164\u3164", "\u200b", "\u2060\u2800", "\u202e\u202c", "\u200d", "\u00ad"]) {
      expect(hasVisibleText(cleanText(invisible))).toBe(false);
    }
    expect(hasLetterOrDigit("?!")).toBe(false);
    expect(hasLetterOrDigit("\u{1F642}")).toBe(false);
    expect(hasLetterOrDigit("7")).toBe(true);
    expect(hasLetterOrDigit("李")).toBe(true);
  });
});
