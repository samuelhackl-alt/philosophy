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

type Rule = { file: string; selector: string; declarations: { property: string; value: string }[] };

/** Zerlegt ein Stylesheet in seine Regeln; @media und @supports werden durchschritten. */
function parseRules(file: string, css: string): Rule[] {
  const rules: Rule[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let position = 0;
  const walk = (end: number): void => {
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
        walk(close - 1);
      } else if (!prelude.startsWith("@")) {
        const declarations = inner
          .split(";")
          .map((part) => part.trim())
          .filter(Boolean)
          .map((part) => {
            const colon = part.indexOf(":");
            return { property: part.slice(0, colon).trim(), value: part.slice(colon + 1).trim().replace(/\s+/g, " ") };
          });
        rules.push({ file, selector: prelude.replace(/\s+/g, " "), declarations });
      }
      position = close;
    }
  };
  walk(text.length);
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
  ];

  /** Eigenschaften, die eine Schrift- oder Zeichenfarbe setzen (auch die Knopf-Variable --btn-ink). */
  const INK_PROPERTIES = new Set(["color", "fill", "stroke", "--btn-ink", "-webkit-text-fill-color"]);
  const PAIRS = [
    { token: "--accent-ink", fill: /var\(--accent\)/ },
    { token: "--danger-ink", fill: /var\(--danger\)/ },
  ];

  function offenders(rules: Rule[]): string[] {
    const found: string[] = [];
    for (const rule of rules) {
      for (const { token, fill } of PAIRS) {
        const usesInk = rule.declarations.some((declaration) => INK_PROPERTIES.has(declaration.property) && declaration.value.includes(`var(${token})`));
        if (!usesInk) continue;
        const filled = rule.declarations.some((declaration) => /^background(-color)?$/.test(declaration.property) && fill.test(declaration.value));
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

  it.each(["L", "D"] as const)("--danger-ink und --accent-ink sind nur auf ihrer gefüllten Fläche lesbar (%s)", (scheme) => {
    expect(contrast(token("--danger-ink", scheme), token("--danger", scheme))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("--accent-ink", scheme), token("--accent", scheme))).toBeGreaterThanOrEqual(4.5);
    // … und genau deshalb nicht auf dem gewöhnlichen Hintergrund:
    expect(contrast(token("--danger-ink", scheme), token("--surface", scheme))).toBeLessThan(2);
  });
});

describe("Schriftgrößen kommen aus den Tokens", () => {
  /** Eine feste Größe in px: als font-size oder als Größe in der Kurzform font (nicht die Zeilenhöhe hinter „/“). */
  function fixedSize(declaration: { property: string; value: string }): string | null {
    if (declaration.property === "font-size") return /^[0-9.]+px/.exec(declaration.value)?.[0] ?? null;
    if (declaration.property === "font") return /(?:^|\s)([0-9.]+px)(?=\s*\/|\s)/.exec(declaration.value.split("/")[0] + " ")?.[1] ?? null;
    return null;
  }

  it("erkennt feste Größen in beiden Schreibweisen", () => {
    expect(fixedSize({ property: "font-size", value: "13.5px" })).toBe("13.5px");
    expect(fixedSize({ property: "font", value: "600 14.5px/1.2 var(--font-ui)" })).toBe("14.5px");
    expect(fixedSize({ property: "font", value: "400 12px var(--font-ui)" })).toBe("12px");
    expect(fixedSize({ property: "font", value: "600 var(--t-xs) / 20px var(--font-ui)" })).toBeNull();
    expect(fixedSize({ property: "font-size", value: "var(--t-s)" })).toBeNull();
    expect(fixedSize({ property: "font-size", value: "0.85em" })).toBeNull();
  });

  it("kein Stylesheet außer tokens.css setzt eine Schriftgröße in festen Pixeln", () => {
    const found = allRules()
      .filter((rule) => rule.file !== "tokens.css")
      .flatMap((rule) => rule.declarations.map((declaration) => ({ rule, size: fixedSize(declaration) })))
      .filter((entry) => entry.size !== null)
      .map((entry) => `${entry.rule.file}: ${entry.rule.selector} → ${entry.size}`);
    expect(found).toEqual([]);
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

  it("die Befehlsform heißt überall „Prüf“", () => {
    expect(filesWith(/\b[Pp]rüfe\b/)).toEqual([]);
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
