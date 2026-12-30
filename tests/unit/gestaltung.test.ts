import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Regeln der Gestaltung, die sich an den Stylesheets selbst prüfen lassen: Schriftgrößen kommen nur aus
 * den Tokens, und die Farben „Schrift auf gefüllter Fläche“ (--accent-ink, --danger-ink) stehen nur dort,
 * wo auch die gefüllte Fläche ist – auf dem gewöhnlichen Hintergrund sind sie unsichtbar.
 */

const STYLES = path.resolve(import.meta.dirname, "../../src/styles");
const SRC = path.resolve(import.meta.dirname, "../../src");

type Rule = { file: string; selector: string; declarations: { property: string; value: string }[]; /** die @-Regeln, in denen die Regel steht, von außen nach innen */ within: string[] };

/** Zerlegt ein Stylesheet in seine Regeln; @media, @supports und @container werden durchschritten und stehen in `within`. */
function parseRules(file: string, css: string): Rule[] {
  const rules: Rule[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let position = 0;
  const walk = (end: number, within: string[]): void => {
    while (position < end) {
      const open = text.indexOf("{", position);
      if (open === -1 || open >= end) {
        position = end;
        return;
      }
      const prelude = text.slice(position, open).trim();
      // das passende Ende der Klammer suchen
      let depth = 1;
      let close = open + 1;
      while (close < text.length && depth > 0) {
        if (text[close] === "{") depth += 1;
        else if (text[close] === "}") depth -= 1;
        close += 1;
      }
      const inner = text.slice(open + 1, close - 1);
      if (/^@(media|supports|layer|container)\b/.test(prelude)) {
        position = open + 1;
        walk(close - 1, [...within, prelude.replace(/\s+/g, " ")]);
      } else if (!prelude.startsWith("@")) {
        const declarations = inner
          .split(";")
          .map((part) => part.trim())
          .filter(Boolean)
          .map((part) => {
            const colon = part.indexOf(":");
            return { property: part.slice(0, colon).trim(), value: part.slice(colon + 1).trim().replace(/\s+/g, " ") };
          });
        rules.push({ file, selector: prelude.replace(/\s+/g, " "), declarations, within });
      }
      position = close;
    }
  };
  walk(text.length, []);
  return rules;
}

function stylesheets(): { file: string; css: string }[] {
  return fs
    .readdirSync(STYLES)
    .filter((name) => name.endsWith(".css"))
    .sort()
    .map((file) => ({ file, css: fs.readFileSync(path.join(STYLES, file), "utf8") }));
}

function allRules(): Rule[] {
  return stylesheets().flatMap(({ file, css }) => parseRules(file, css));
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(tsx?|css)$/.test(entry.name) ? [full] : [];
  });
}

describe("Stylesheets lesen", () => {
  it("findet Regeln auch innerhalb von @media", () => {
    const rules = parseRules("probe.css", "/* a { color: red } */ .a, .b { color: var(--ink); font: 400 var(--t-s) / 1.3 var(--font-ui); } @media (min-width: 700px) { .c { margin: 0 } }");
    expect(rules.map((rule) => rule.selector)).toEqual([".a, .b", ".c"]);
    expect(rules.map((rule) => rule.within)).toEqual([[], ["@media (min-width: 700px)"]]);
    expect(rules[0]?.declarations).toEqual([
      { property: "color", value: "var(--ink)" },
      { property: "font", value: "400 var(--t-s) / 1.3 var(--font-ui)" },
    ]);
  });
});

describe("Schrift auf gefüllter Fläche: --accent-ink und --danger-ink", () => {
  /**
   * Begründete Ausnahmen: Regeln, die die Schriftfarbe setzen, deren gefüllte Fläche aber eine andere
   * Regel desselben Elements legt. Jede mit Grund – eine neue Ausnahme braucht einen ebenso guten.
   */
  const EXCEPTIONS: { file: string; selector: string; token: string; reason: string }[] = [
    {
      file: "denkraum.css",
      selector: '.themabubble[aria-pressed="true"] .themabubble__check',
      token: "--accent-ink",
      reason: "Der Haken der gewählten Themenblase: die Fläche (background: var(--accent)) legt die Grundregel .themabubble .themabubble__check auf dasselbe Element.",
    },
    {
      file: "forms.css",
      selector: '.check input[type="checkbox"]:checked::after',
      token: "--accent-ink",
      reason: "Der Haken im angekreuzten Kästchen (zwei Rahmenlinien des ::after): die Fläche legt .check input:checked auf das Kästchen, in dem er steht.",
    },
  ];

  /**
   * Die Farbe darf überall stehen, wo sie auf ihrer Fläche liegt – als Schrift, Rahmen, Zeichen oder auf dem Umweg
   * über eine eigene Variable (`--btn-ink`, `--x`). Geprüft wird darum jede Eigenschaft außer der Fläche selbst,
   * und der Token auch mit Rückfallwert (`var(--danger-ink, #fff)`).
   */
  const PAIRS = [
    { token: "--accent-ink", use: /var\(\s*--accent-ink\s*[,)]/, fill: /var\(\s*--accent\s*[,)]/ },
    { token: "--danger-ink", use: /var\(\s*--danger-ink\s*[,)]/, fill: /var\(\s*--danger\s*[,)]/ },
  ];
  const isFill = (property: string): boolean => /^background(-color)?$/.test(property);

  function offenders(rules: Rule[]): string[] {
    const found: string[] = [];
    for (const rule of rules) {
      for (const { token, use, fill } of PAIRS) {
        const usesInk = rule.declarations.some((declaration) => !isFill(declaration.property) && use.test(declaration.value));
        if (!usesInk) continue;
        const filled = rule.declarations.some((declaration) => isFill(declaration.property) && fill.test(declaration.value));
        if (filled) continue;
        if (EXCEPTIONS.some((exception) => exception.file === rule.file && exception.selector === rule.selector && exception.token === token)) continue;
        found.push(`${rule.file}: ${rule.selector} benutzt ${token} ohne die gefüllte Fläche dazu`);
      }
    }
    return found;
  }

  it("erkennt den Fehler, den es verhindern soll", () => {
    const wrong = parseRules("probe.css", ".msg { color: var(--danger-ink); } .btn { background: var(--danger); color: var(--danger-ink); } .soft { background: var(--danger-soft); color: var(--danger-ink); }");
    expect(offenders(wrong)).toEqual(["probe.css: .msg benutzt --danger-ink ohne die gefüllte Fläche dazu", "probe.css: .soft benutzt --danger-ink ohne die gefüllte Fläche dazu"]);
  });

  it("lässt keine Umwege durch: Rückfallwert, Rahmen, eigene Variable", () => {
    const detours = parseRules(
      "probe.css",
      ".a { color: var(--danger-ink, #fff); } .b:hover { border-color: var(--danger-ink); } .c { --x: var( --accent-ink ); color: var(--x); } .d { outline: 2px solid var(--accent-ink); background: var(--accent-soft); }",
    );
    expect(offenders(detours).map((line) => line.replace(/ ohne .*$/, ""))).toEqual(["probe.css: .a benutzt --danger-ink", "probe.css: .b:hover benutzt --danger-ink", "probe.css: .c benutzt --accent-ink", "probe.css: .d benutzt --accent-ink"]);
    // … und was richtig ist, bleibt richtig – auch mit Rückfallwert an der Fläche
    const fine = parseRules("probe.css", ".e { background: var(--danger, red); border-color: var(--danger-ink); --btn-ink: var(--danger-ink); } .f { background: var(--accent-ink); }");
    expect(offenders(fine)).toEqual([]);
  });

  it("steht als Schriftfarbe nur in Regeln, die auch die passende Fläche füllen", () => {
    expect(offenders(allRules())).toEqual([]);
  });

  it("jede Ausnahme gibt es noch", () => {
    const rules = allRules();
    for (const exception of EXCEPTIONS) {
      expect(
        rules.some((rule) => rule.file === exception.file && rule.selector === exception.selector),
        `${exception.file}: ${exception.selector}`,
      ).toBe(true);
    }
  });

  it("kommt in keinem eingebetteten Stil der Bausteine vor", () => {
    const hits = sourceFiles(SRC)
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) => /--(accent|danger)-ink/.test(fs.readFileSync(file, "utf8")))
      .map((file) => path.relative(SRC, file));
    expect(hits).toEqual([]);
  });
});

describe("Farben für Meldungen sind auf jedem Hintergrund lesbar", () => {
  /** Liest einen Farbwert aus tokens.css, getrennt nach heller und dunkler Fassung. */
  function token(name: string, scheme: "L" | "D"): [number, number, number] {
    const css = fs.readFileSync(path.join(STYLES, "tokens.css"), "utf8");
    const line = new RegExp(`${name}:\\s*var\\(--L,\\s*(#[0-9a-f]{6})\\)\\s*var\\(--D,\\s*(#[0-9a-f]{6})\\)`, "i").exec(css);
    if (!line) throw new Error(`Token ${name} nicht gefunden`);
    const hex = (scheme === "L" ? line[1] : line[2]) ?? "";
    return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as [number, number, number];
  }

  function luminance([r, g, b]: [number, number, number]): number {
    const channel = (value: number): number => {
      const s = value / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  }

  function contrast(a: [number, number, number], b: [number, number, number]): number {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (light + 0.05) / (dark + 0.05);
  }

  it.each(["L", "D"] as const)("--danger und --accent haben als Schrift mindestens 4,5 : 1 (%s)", (scheme) => {
    for (const ink of ["--danger", "--accent"]) {
      for (const ground of ["--space", "--space-2", "--surface"]) {
        expect(contrast(token(ink, scheme), token(ground, scheme)), `${ink} auf ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it.each(["L", "D"] as const)("auch die leiseste Schrift (--ink-3) hat auf jedem Grund mindestens 4,5 : 1 (%s)", (scheme) => {
    // --ink-3 trägt Zeiten, Zähler und Hinweise in 12 und 13 px: Darunter gibt es keine Stufe, die noch Text sein darf.
    for (const ink of ["--ink", "--ink-2", "--ink-3"]) {
      for (const ground of ["--space", "--space-2", "--surface"]) {
        expect(contrast(token(ink, scheme), token(ground, scheme)), `${ink} auf ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it.each(["L", "D"] as const)("--danger-ink und --accent-ink sind nur auf ihrer gefüllten Fläche lesbar (%s)", (scheme) => {
    expect(contrast(token("--danger-ink", scheme), token("--danger", scheme))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("--accent-ink", scheme), token("--accent", scheme))).toBeGreaterThanOrEqual(4.5);
    // … und genau deshalb nicht auf dem gewöhnlichen Hintergrund:
    expect(contrast(token("--danger-ink", scheme), token("--surface", scheme))).toBeLessThan(2);
  });
});

describe("Schriftgrößen kommen aus den Tokens", () => {
  /** Die Größe einer Angabe: der Wert von font-size oder die Größe in der Kurzform font (vor der Zeilenhöhe hinter „/“). */
  function sizeOf(declaration: { property: string; value: string }): string | null {
    if (declaration.property === "font-size") return declaration.value;
    if (declaration.property !== "font") return null;
    // in Stücke teilen: Leerzeichen und „/“ trennen, aber nicht innerhalb von Klammern (calc, max, var mit Rückfallwert)
    const pieces: string[] = [];
    let piece = "";
    let depth = 0;
    for (const char of `${declaration.value} `) {
      if (char === "(") depth += 1;
      if (char === ")") depth -= 1;
      if (depth === 0 && (char === " " || char === "/")) {
        if (piece) pieces.push(piece);
        if (char === "/") pieces.push("/");
        piece = "";
      } else piece += char;
    }
    if (pieces.length === 1) return pieces[0] ?? null; // „inherit“ und Verwandte
    const slash = pieces.indexOf("/");
    if (slash > 0) return pieces[slash - 1] ?? null;
    // ohne Zeilenhöhe: das erste Stück nach Schnitt und Stärke
    return pieces.find((piece) => !/^(normal|italic|oblique|bold|bolder|lighter|small-caps|[1-9][0-9]{0,3})$/.test(piece)) ?? null;
  }

  /**
   * Erlaubt ist eine Stufe aus den Tokens, „inherit“ und eine Größe im Verhältnis zur umgebenden Schrift (em, %:
   * Hochstellung, Code im Fließtext). Alles andere fällt auf – auch calc(), max(), rem, pt und PX; nur für den
   * Druck (@media print) gelten Punkt.
   */
  /** Begründete Ausnahmen – jede mit Grund, wie bei den Farben. */
  const SIZE_EXCEPTIONS: { file: string; selector: string; size: string; reason: string }[] = [
    {
      file: "parts.css",
      selector: ".avatar",
      size: "max(var(--t-xs), calc(var(--as) * 0.36))",
      reason: "Die Initialen wachsen mit dem Profilbild (--as), nie unter die kleinste Stufe.",
    },
  ];

  function allowedSize(size: string, within: string[]): boolean {
    if (/^var\(--th?-[a-z0-9]+\)$/.test(size)) return true;
    if (size === "inherit") return true;
    if (/^[0-9.]+(em|%)$/.test(size)) return true;
    return /^[0-9.]+pt$/.test(size) && within.some((rule) => /^@media\b.*\bprint\b/.test(rule));
  }

  function wrongSizes(rules: Rule[]): string[] {
    return rules
      .flatMap((rule) => rule.declarations.map((declaration) => ({ rule, size: sizeOf(declaration) })))
      .filter((entry): entry is { rule: Rule; size: string } => entry.size !== null && !allowedSize(entry.size, entry.rule.within))
      .filter((entry) => !SIZE_EXCEPTIONS.some((exception) => exception.file === entry.rule.file && exception.selector === entry.rule.selector && exception.size === entry.size))
      .map((entry) => `${entry.rule.file}: ${entry.rule.selector} → ${entry.size}`);
  }

  it("findet die Größe in beiden Schreibweisen", () => {
    expect(sizeOf({ property: "font-size", value: "13.5px" })).toBe("13.5px");
    expect(sizeOf({ property: "font", value: "600 14.5px/1.2 var(--font-ui)" })).toBe("14.5px");
    expect(sizeOf({ property: "font", value: "400 12px var(--font-ui)" })).toBe("12px");
    expect(sizeOf({ property: "font", value: "600 var(--t-xs) / 20px var(--font-ui)" })).toBe("var(--t-xs)");
    expect(sizeOf({ property: "font", value: "italic 300 calc(1rem + 2px) / 1.2 var(--font-thought)" })).toBe("calc(1rem + 2px)");
    expect(sizeOf({ property: "font", value: "600 max(var(--t-xs), calc(var(--as) * 0.36)) / 1 var(--font-ui)" })).toBe("max(var(--t-xs), calc(var(--as) * 0.36))");
    expect(sizeOf({ property: "font", value: "inherit" })).toBe("inherit");
    expect(sizeOf({ property: "line-height", value: "20px" })).toBeNull();
  });

  it("erkennt jede Größe, die nicht aus den Tokens kommt – auch auf Umwegen", () => {
    const wrong = parseRules(
      "probe.css",
      ".a { font-size: 9px; } .b { font-size: calc(14px); } .c { font-size: 14PX; } .d { font-size: 11pt; } .e { font-size: max(11px, 1vw); } .f { font-size: 0.9rem; } .g { font: 600 14.5px/1.2 var(--font-ui); } .h { font: 400 12px var(--font-ui); } .i { font-size: var(--t-s, 11px); } .j { font-size: calc(var(--t-s) * 0.8); }",
    );
    expect(wrongSizes(wrong).map((line) => line.replace(/^probe\.css: /, ""))).toEqual([".a → 9px", ".b → calc(14px)", ".c → 14PX", ".d → 11pt", ".e → max(11px, 1vw)", ".f → 0.9rem", ".g → 14.5px", ".h → 12px", ".i → var(--t-s, 11px)", ".j → calc(var(--t-s) * 0.8)"]);
    const fine = parseRules(
      "probe.css",
      ".a { font-size: var(--t-s); } .b { font: 600 var(--t-xs) / 20px var(--font-ui); } .c { font: inherit; } .d { font-size: 0.85em; } .e { font-size: 100%; } .f { font: 400 var(--th-m)/1.42 var(--font-thought); } @media print { .g { font-size: 11.5pt; } }",
    );
    expect(wrongSizes(fine)).toEqual([]);
  });

  it("kein Stylesheet außer tokens.css setzt eine Schriftgröße an den Tokens vorbei", () => {
    expect(wrongSizes(allRules().filter((rule) => rule.file !== "tokens.css"))).toEqual([]);
  });

  it("jede Ausnahme gibt es noch", () => {
    const rules = allRules();
    for (const exception of SIZE_EXCEPTIONS) {
      expect(
        rules.some((rule) => rule.file === exception.file && rule.selector === exception.selector && rule.declarations.some((declaration) => sizeOf(declaration) === exception.size)),
        `${exception.file}: ${exception.selector}`,
      ).toBe(true);
    }
  });

  it("jede Stufe in tokens.css hat einen eigenen Wert und liegt nicht unter 12 px", () => {
    const css = fs.readFileSync(path.join(STYLES, "tokens.css"), "utf8");
    const steps = [...css.matchAll(/^\s*(--th?-[a-z0-9]+):\s*([0-9.]+)px;/gm)].map((match) => ({ name: match[1] ?? "", px: Number(match[2]) }));
    expect(steps.length).toBeGreaterThan(10);
    for (const scale of ["--t-", "--th-"]) {
      const values = steps.filter((step) => step.name.startsWith(scale)).map((step) => step.px);
      expect(new Set(values).size, `doppelte Stufe in ${scale}*`).toBe(values.length);
      expect([...values].sort((a, b) => a - b), `${scale}* steht aufsteigend da`).toEqual(values);
      expect(Math.min(...values)).toBeGreaterThanOrEqual(12);
    }
  });
});

describe("Vorschaubild für geteilte Links", () => {
  /** Breite und Höhe aus dem Kopf einer JPEG-Datei (Abschnitt SOF0 oder SOF2). */
  function jpegSize(data: Buffer): { width: number; height: number } | null {
    let offset = 2;
    while (offset + 9 < data.length && data[offset] === 0xff) {
      const marker = data[offset + 1] ?? 0;
      if (marker === 0xc0 || marker === 0xc2) return { height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7) };
      offset += 2 + data.readUInt16BE(offset + 2);
    }
    return null;
  }

  it("liegt dort, wohin die Seiten zeigen, ist 1200 × 630 groß und klein genug", async () => {
    const { shareImage } = await import("@/lib/share");
    const file = path.resolve(import.meta.dirname, "../../public", `.${shareImage.url}`);
    expect(fs.existsSync(file), `${shareImage.url} fehlt – npm run og`).toBe(true);
    const data = fs.readFileSync(file);
    expect(data.subarray(0, 3).toString("hex")).toBe("ffd8ff"); // JPEG, wie shareImage.type sagt
    expect(shareImage.type).toBe("image/jpeg");
    expect(jpegSize(data)).toEqual({ width: shareImage.width, height: shareImage.height });
    expect(data.byteLength).toBeLessThan(150_000);
  });

  it("trägt den Namen der Plattform nicht im Dateinamen; das Skript nimmt Name und Leitsatz aus site", async () => {
    const { site } = await import("@/config/site");
    const { shareImage } = await import("@/lib/share");
    expect(shareImage.url.toLowerCase()).not.toContain(site.name.toLowerCase());
    const script = fs.readFileSync(path.resolve(import.meta.dirname, "../../scripts/og.ts"), "utf8");
    expect(script).toContain("site.name");
    expect(script).toContain("site.claim");
  });
});

describe("Wortwahl: ein Wort je Sache", () => {
  const sources = sourceFiles(SRC)
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => ({ file: path.relative(SRC, file), text: fs.readFileSync(file, "utf8") }));

  /** Dateien, in denen eine Schreibweise vorkommt, die es nicht mehr geben soll. */
  function filesWith(pattern: RegExp): string[] {
    return sources.filter((source) => pattern.test(source.text)).map((source) => source.file);
  }

  it("eine Antwort wird überall „geteilt“, nie „gesendet“", () => {
    expect(filesWith(/Antwort senden/)).toEqual([]);
  });

  it("die Taste heißt in der Oberfläche überall „Enter“", () => {
    // In Kommentaren darf „Eingabetaste“ stehen; in Texten für Menschen steht „Enter“.
    expect(filesWith(/(Strg|⌘)[^"`\n]*\+ Eingabe\b[^"`\n]*["`]/)).toEqual([]);
  });

  /**
   * Der Quelltext ohne Kommentare (`// …` und `/* … *\/`), Zeilen bleiben Zeilen. Zeichenketten werden dabei
   * mitgelesen: „https://…“ ist kein Kommentar. Eine Zeichenkette in ' oder " endet spätestens am Zeilenende –
   * ein Apostroph im Text einer Seite verschluckt so nicht den Rest der Datei.
   */
  function withoutComments(text: string): string {
    let out = "";
    let quote: string | null = null;
    for (let index = 0; index < text.length; index++) {
      const char = text[index] ?? "";
      const next = text[index + 1] ?? "";
      if (quote) {
        out += char;
        if (char === "\\" && next) {
          out += next;
          index += 1;
        } else if (char === quote || (char === "\n" && quote !== "`")) quote = null;
      } else if (char === "/" && next === "/") {
        while (index < text.length && text[index] !== "\n") index += 1;
        out += "\n";
      } else if (char === "/" && next === "*") {
        const end = text.indexOf("*/", index + 2);
        const stop = end === -1 ? text.length : end + 2;
        out += text.slice(index, stop).replace(/[^\n]/g, " ");
        index = stop - 1;
      } else {
        if (char === '"' || char === "'" || char === "`") quote = char;
        out += char;
      }
    }
    return out;
  }

  /** Stellen (Datei:Zeile), an denen die Befehlsform „Prüfe“ in einem Text für Menschen steht – nicht in Kommentaren, nicht „ich prüfe“. */
  function imperativePruefe(file: string, text: string): string[] {
    return withoutComments(text)
      .split("\n")
      .flatMap((line, index) => (/(?<!\bich )(?<![A-Za-zÄÖÜäöüß])[Pp]rüfe(?![A-Za-zÄÖÜäöüß])(?! ich\b)/.test(line) ? [`${file}:${index + 1}`] : []));
  }

  it("Kommentare zählen bei der Wortwahl nicht mit, Zeichenketten schon", () => {
    const source = ['const a = "https://example.org"; // Hier prüfe ich später noch etwas.', "/* Prüfe das", "   und prüfe jenes */", 'const b = "Prüfe deine Eingabe.";', "const c = `Bitte prüfe ${a}`; // prüfe", "<p>Das prüfe ich gern, geht's?</p>", "<p>Überprüfe nichts; ich prüfe selbst.</p>"].join("\n");
    expect(withoutComments(source).split("\n")).toHaveLength(7);
    expect(withoutComments(source)).toContain('"https://example.org";');
    expect(imperativePruefe("probe.tsx", source)).toEqual(["probe.tsx:4", "probe.tsx:5"]);
  });

  it("die Befehlsform heißt überall „Prüf“", () => {
    expect(sources.flatMap((source) => imperativePruefe(source.file, source.text))).toEqual([]);
  });

  it("der Satz der Moderation zu einem ausgeblendeten Beitrag heißt überall „Grund“", () => {
    expect(filesWith(/Begründung: \$\{/)).toEqual([]);
  });

  it("die Datenschutzerklärung nennt die Felder des Profils wie das Formular", () => {
    const privacy = sources.find((source) => source.file === path.join("app", "datenschutz", "page.tsx"))?.text ?? "";
    const form = sources.find((source) => source.file === path.join("components", "account", "profile-form.tsx"))?.text ?? "";
    for (const label of ["Kurzzeile", "Biografie", "Website"]) {
      expect(form, label).toContain(`label="${label}"`);
      expect(privacy, label).toContain(label);
    }
    expect(privacy).not.toMatch(/Leitsatz|Text über dich/);
  });

  it("der Titel von /ueber nennt den Namen der Plattform nicht selbst – die Vorlage hängt ihn an", () => {
    const about = sources.find((source) => source.file === path.join("app", "ueber", "page.tsx"))?.text ?? "";
    expect(about).toMatch(/metadata: Metadata = \{[^}]*title: "Über",/s);
  });
});
