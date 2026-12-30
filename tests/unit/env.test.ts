import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { site } from "@/config/site";
import { parseEnv } from "@/lib/env";
import { configurationWarnings, toolWarnings } from "@/server/startup";

/** Liest KEY=VALUE-Zeilen so, wie es Next.js mit einer .env-Datei tut (für diesen Test genügt das Einfache). */
function readEnvFile(file: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match) result[match[1]!] = match[2]!;
  }
  return result;
}

describe("Einstellungen aus der Umgebung", () => {
  it("eine unverändert kopierte .env.example ist gültig (alles leer = alles Standard)", () => {
    const source = readEnvFile(path.join(process.cwd(), ".env.example"));
    expect(Object.keys(source).length).toBeGreaterThan(8);
    const env = parseEnv({ ...source, NODE_ENV: "development" });
    expect(env.APP_ORIGIN).toBeUndefined();
    expect(env.ADMIN_EMAILS).toEqual([]);
    expect(env.AI_PROVIDER).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.DATA_DIR.endsWith("data")).toBe(true);
  });

  it("räumt Angaben auf und weist Unsinn mit einer klaren Meldung zurück", () => {
    const env = parseEnv({ NODE_ENV: "production", APP_ORIGIN: "https://thinkle.example/pfad", ADMIN_EMAILS: " A@Example.org , b@example.org ", AI_PROVIDER: "mock" });
    expect(env.APP_ORIGIN).toBe("https://thinkle.example");
    expect(env.ADMIN_EMAILS).toEqual(["a@example.org", "b@example.org"]);
    expect(env.AI_PROVIDER).toBe("mock");
    expect(() => parseEnv({ APP_ORIGIN: "thinkle.example" })).toThrow(/APP_ORIGIN/);
    expect(() => parseEnv({ AI_PROVIDER: "irgendwas" })).toThrow(/Ungültige Umgebungsvariablen/);
  });

  it("kennt den Schalter für Tests, der E-Mails im Betrieb ins Protokoll schreibt", () => {
    expect(parseEnv({ MAIL_LOG_LINKS: "1" }).MAIL_LOG_LINKS).toBe("1");
    expect(parseEnv({ MAIL_LOG_LINKS: "" }).MAIL_LOG_LINKS).toBeUndefined();
    expect(parseEnv({}).MAIL_LOG_LINKS).toBeUndefined();
    expect(() => parseEnv({ MAIL_LOG_LINKS: "ja" })).toThrow(/MAIL_LOG_LINKS/);
  });

  it("verlangt APP_ORIGIN nicht schon beim Einlesen – sonst scheiterte `next build`, das ohne die Angaben des Betreibers läuft", () => {
    expect(parseEnv({ NODE_ENV: "production" }).APP_ORIGIN).toBeUndefined();
  });
});

describe("Was an der Einrichtung fehlt (Start des Servers, /admin)", () => {
  const complete = {
    NODE_ENV: "production",
    APP_ORIGIN: "https://thinkle.example",
    SMTP_URL: "smtps://benutzer:passwort@smtp.example.org:465",
    MAIL_FROM: "Thinkle <post@thinkle.example>",
    ADMIN_EMAILS: "chefin@example.org",
    LEGAL_NAME: "Helene Beispiel",
    LEGAL_ADDRESS: "Musterweg 1, 12345 Musterstadt",
    LEGAL_EMAIL: "post@thinkle.example",
  };

  it("meldet nichts, wenn alles eingerichtet ist – und nichts beim Ausprobieren", () => {
    expect(configurationWarnings(parseEnv(complete))).toEqual([]);
    expect(configurationWarnings(parseEnv({ NODE_ENV: "development" }))).toEqual([]);
    expect(configurationWarnings(parseEnv({ NODE_ENV: "test" }))).toEqual([]);
  });

  it("nennt im Betrieb jede fehlende Angabe in einem eigenen, ganzen Satz", () => {
    const warnings = configurationWarnings(parseEnv({ NODE_ENV: "production" }));
    expect(warnings).toHaveLength(4);
    expect(warnings[0]).toMatch(/^APP_ORIGIN fehlt: .*keine E-Mails versendet/);
    expect(warnings[1]).toMatch(/^SMTP_URL fehlt: E-Mails werden nicht versendet\./);
    expect(warnings[2]).toMatch(/^ADMIN_EMAILS ist leer: /);
    expect(warnings[3]).toMatch(/^LEGAL_NAME, LEGAL_ADDRESS und LEGAL_EMAIL fehlen: /);
    for (const warning of warnings) expect(warning.endsWith(".")).toBe(true);

    expect(configurationWarnings(parseEnv({ ...complete, APP_ORIGIN: "" }))).toEqual([expect.stringMatching(/^APP_ORIGIN fehlt/)]);
    expect(configurationWarnings(parseEnv({ ...complete, ADMIN_EMAILS: " , " }))).toEqual([expect.stringMatching(/^ADMIN_EMAILS ist leer/)]);
  });

  it("nennt im Betrieb, welche Angaben für Impressum und Datenschutzerklärung fehlen", () => {
    expect(configurationWarnings(parseEnv({ ...complete, LEGAL_EMAIL: "" }))).toEqual([
      expect.stringMatching(/^LEGAL_EMAIL fehlt: .*\/impressum und \/datenschutz.*\.$/),
    ]);
    expect(configurationWarnings(parseEnv({ ...complete, LEGAL_NAME: " ", LEGAL_EMAIL: "" }))).toEqual([expect.stringMatching(/^LEGAL_NAME und LEGAL_EMAIL fehlen: /)]);
    // Eine Anschrift nur aus Trennzeichen ist keine: so sieht es auch das Impressum.
    expect(configurationWarnings(parseEnv({ ...complete, LEGAL_ADDRESS: " , ; " }))).toEqual([expect.stringMatching(/^LEGAL_ADDRESS fehlt: /)]);
    // Beim Ausprobieren stört der Hinweis nur.
    expect(configurationWarnings(parseEnv({ NODE_ENV: "development" }))).toEqual([]);
  });

  it("merkt, wenn in DOMAIN die ganze Adresse statt des Namens steht", () => {
    // compose.yaml bildet APP_ORIGIN aus „https://“ und DOMAIN; mit DOMAIN=https://thinkle.example entsteht daraus Unsinn.
    const twisted = parseEnv({ ...complete, APP_ORIGIN: "https://https://thinkle.example" });
    expect(twisted.APP_ORIGIN).toBe("https://https");
    expect(configurationWarnings(twisted)).toEqual([expect.stringMatching(/^APP_ORIGIN lautet „https:\/\/https“: .*DOMAIN.*ohne „https:\/\/“.*\.$/)]);
    expect(configurationWarnings(parseEnv({ ...complete, APP_ORIGIN: "https://http://thinkle.example" }))).toHaveLength(1);
    expect(configurationWarnings(parseEnv({ ...complete, APP_ORIGIN: "https://https.example" }))).toEqual([]);
  });

  it("merkt, wenn in DOMAIN mehr steht als der Name – ein Schrägstrich am Ende genügt, und nur die Startseite käme an", () => {
    // compose.yaml reicht DOMAIN an die Plattform weiter. Aus „thinkle.example/“ entsteht eine gültige APP_ORIGIN,
    // aber Caddy liefert dann nur noch „/“ aus: Dieser Satz ist der einzige Hinweis auf Deutsch.
    const slash = parseEnv({ ...complete, DOMAIN: "thinkle.example/", APP_ORIGIN: "https://thinkle.example/" });
    expect(slash.APP_ORIGIN).toBe("https://thinkle.example");
    const sentence = (value: string) => new RegExp(`^DOMAIN lautet „${value}“: .*nur der Name.*ohne „https://“ und ohne Schrägstrich.*thinkle\\.example\\..*\\.$`);
    expect(configurationWarnings(slash)).toEqual([expect.stringMatching(sentence("thinkle\\.example/"))]);
    expect(configurationWarnings(slash)[0]).toMatch(/Seiten.*leer/);
    for (const value of ["thinkle.example/pfad", "thinkle.example:8443", "thinkle.example, www.thinkle.example", "post@thinkle.example"]) {
      expect(configurationWarnings(parseEnv({ ...complete, DOMAIN: value })), value).toEqual([expect.stringMatching(/^DOMAIN lautet „/)]);
    }
    // Die ganze Adresse: ein Satz, nicht zwei (der über APP_ORIGIN sagte dasselbe).
    const twisted = parseEnv({ ...complete, DOMAIN: "https://thinkle.example", APP_ORIGIN: "https://https://thinkle.example" });
    expect(configurationWarnings(twisted)).toEqual([expect.stringMatching(sentence("https://thinkle\\.example"))]);
    // Auch beim Ausprobieren, falls jemand das Paket mit einer eigenen .env startet.
    expect(configurationWarnings(parseEnv({ NODE_ENV: "development", DOMAIN: "thinkle.example/" }))).toHaveLength(1);

    // Ein Name – auch mit Bindestrich, Unterdomain oder Umlaut – ist richtig; leer heißt: ohne Docker.
    for (const value of ["thinkle.example", "denk-raum.thinkle.example", "THINKLE.example", "köpfe.example", "localhost", "", "  "]) {
      expect(configurationWarnings(parseEnv({ ...complete, DOMAIN: value })), value).toEqual([]);
    }
    expect(parseEnv({ DOMAIN: " thinkle.example " }).DOMAIN).toBe("thinkle.example");
    expect(parseEnv({}).DOMAIN).toBeUndefined();
  });

  it("warnt vor einem Versand ohne Absender, denn den lehnen die meisten Mailserver ab", () => {
    expect(configurationWarnings(parseEnv({ ...complete, MAIL_FROM: "" }))).toEqual([expect.stringMatching(/^MAIL_FROM fehlt: .*no-reply@localhost/)]);
    // Das gilt auch beim Ausprobieren mit einem echten Mailserver.
    expect(configurationWarnings(parseEnv({ NODE_ENV: "development", SMTP_URL: complete.SMTP_URL }))).toEqual([expect.stringMatching(/^MAIL_FROM fehlt/)]);
  });

  it("warnt, wenn sich SMTP_URL nicht lesen lässt – mit dem Rat zum Kodieren und ohne das Passwort zu nennen", () => {
    const sentence = expect.stringMatching(/^SMTP_URL lässt sich nicht lesen: E-Mails werden nicht versendet\. .*# als %23, \/ als %2F, \? als %3F, @ als %40\)\.$/);
    for (const url of ["smtps://post@thinkle.example:Sehr#Geheim/9?x@smtp.example.org:465", "smtp://user:12#Geheim@smtp.example.org:587", "smtp.example.org:587"]) {
      const warnings = configurationWarnings(parseEnv({ ...complete, SMTP_URL: url }));
      expect(warnings, url).toEqual([sentence]);
      expect(warnings.join(" ")).not.toContain("Geheim");
    }
    // Auch beim Ausprobieren: sonst sucht man den Fehler beim Mailserver.
    expect(configurationWarnings(parseEnv({ NODE_ENV: "development", SMTP_URL: "smtp://user:geh#eim@smtp.example.org:587", MAIL_FROM: complete.MAIL_FROM }))).toEqual([sentence]);
    // Richtig kodiert und über 587: kein Satz.
    expect(configurationWarnings(parseEnv({ ...complete, SMTP_URL: "smtp://benutzer:pass%23wort@smtp.example.org:587" }))).toEqual([]);
  });

  it(".env.example nennt als Beispiel den Anschluss 587, den die Server-Vermieter nicht sperren, und sagt, wann 465 richtig ist", () => {
    const text = readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
    expect(text).toContain("# Beispiel: smtp://benutzer:passwort@smtp.example.org:587");
    expect(text).not.toMatch(/Beispiel: smtps:/);
    expect(text).toMatch(/Anschluss 465 – dann mit smtps:\/\/ am Anfang/);
  });

  it("sagt, wenn ffmpeg fehlt – das steht nicht in der Datei .env, sondern ist eine Frage der Installation", () => {
    const sentence = expect.stringMatching(/^ffmpeg fehlt oder ist unvollständig: Audio- und Videoaufnahmen werden nicht angenommen\. .*ffmpeg und ffprobe installiert.*\.$/);
    expect(configurationWarnings(parseEnv(complete), { ffmpeg: false })).toEqual([sentence]);
    // Auch beim Ausprobieren: ohne das Programm gibt es keine Aufnahmen.
    expect(configurationWarnings(parseEnv({ NODE_ENV: "development" }), { ffmpeg: false })).toEqual([sentence]);
    expect(toolWarnings({ ffmpeg: false })).toEqual([sentence]);
    // Vorhanden oder noch nicht geprüft: kein Satz.
    expect(configurationWarnings(parseEnv(complete), { ffmpeg: true })).toEqual([]);
    expect(configurationWarnings(parseEnv(complete), { ffmpeg: null })).toEqual([]);
    // Nach den Angaben aus der Umgebung, als letzter Satz.
    expect(configurationWarnings(parseEnv({ NODE_ENV: "production" }), { ffmpeg: false }).at(-1)).toEqual(sentence);
  });

  it("sagt deutlich, wenn im Betrieb der Schalter für Tests eingeschaltet ist", () => {
    const warnings = configurationWarnings(parseEnv({ ...complete, SMTP_URL: "", MAIL_FROM: "", MAIL_LOG_LINKS: "1" }));
    expect(warnings).toEqual([expect.stringMatching(/^SMTP_URL fehlt und MAIL_LOG_LINKS ist eingeschaltet: .*nur für Tests/)]);
    // Mit eingerichtetem Versand hat der Schalter keine Wirkung.
    expect(configurationWarnings(parseEnv({ ...complete, MAIL_LOG_LINKS: "1" }))).toEqual([]);
  });
});

describe("Auslieferung (compose.yaml, Dockerfile, .env.example)", () => {
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  /** Der Abschnitt eines Dienstes aus compose.yaml (bis zum nächsten Dienst oder zum Ende der Dienste). */
  const service = (name: string) => {
    const match = new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|\\nvolumes:\\n)`).exec(read("compose.yaml"));
    if (!match) throw new Error(`Dienst ${name} fehlt in compose.yaml`);
    return match[1]!;
  };
  /** Was der Betreiber in .env einträgt und was im Betrieb zählt. */
  const passedOn = ["ADMIN_EMAILS", "SMTP_URL", "MAIL_FROM", "LEGAL_NAME", "LEGAL_ADDRESS", "LEGAL_EMAIL", "ANTHROPIC_API_KEY", "AI_MODEL"];
  /** Schalter für Tests und Entwicklung: auf einem echten Server haben sie nichts verloren. */
  const testOnly = ["MAIL_LOG_LINKS", "SESSION_COOKIE_INSECURE", "AI_PROVIDER", "DB_LOG", "MIGRATIONS_DIR"];

  it("die Plattform bekommt ihre Adresse aus DOMAIN – ohne DOMAIN startet nichts", () => {
    const thinkle = service("thinkle");
    expect(thinkle).toMatch(/\n {6}APP_ORIGIN: https:\/\/\$\{DOMAIN:\?[^}]+\}\n/);
    expect(service("caddy")).toMatch(/\n {6}DOMAIN: \$\{DOMAIN:\?[^}]+\}\n/);
    // Auch die Plattform bekommt den Namen, wie er in .env steht: nur so kann sie sagen, wenn er falsch geschrieben ist.
    expect(thinkle).toMatch(/\n {6}DOMAIN: \$\{DOMAIN:\?[^}]+\}\n/);
    expect(thinkle).toMatch(/\n {6}DATA_DIR: \/data\n/);
    expect(thinkle).toMatch(/\n {6}KEEP_ALIVE_TIMEOUT: "65000"\n/);
  });

  it("reicht weiter, was der Betreiber einträgt, und keinen Schalter für Tests", () => {
    const thinkle = service("thinkle");
    for (const name of passedOn) expect(thinkle).toContain(`\n      ${name}: \${${name}:-}\n`);
    for (const name of testOnly) expect(thinkle).not.toMatch(new RegExp(`^\\s*${name}:`, "m"));
    // Kein `env_file`: sonst käme alles aus .env an, auch die Schalter.
    expect(thinkle).not.toMatch(/^\s*env_file:/m);
  });

  it("die Plattform ist nur über den Proxy erreichbar (sie vertraut dessen X-Forwarded-For)", () => {
    const thinkle = service("thinkle");
    expect(thinkle).not.toMatch(/^\s*ports:/m);
    expect(thinkle).toMatch(/\n {4}expose:\n {6}- "3000"\n/);
    expect(service("caddy")).toMatch(/\n {4}ports:\n {6}- "80:80"\n {6}- "443:443"\n/);
  });

  it(".env.example nennt jede Einstellung – auch DOMAIN und die Schalter für Tests", () => {
    const names = Object.keys(readEnvFile(path.join(process.cwd(), ".env.example")));
    for (const name of ["DOMAIN", "APP_ORIGIN", "DATA_DIR", "AI_PROVIDER", ...passedOn, ...testOnly]) expect(names).toContain(name);
    // In der Reihenfolge, in der ein Betreiber sie braucht: zuerst die Adresse, die Schalter zuletzt.
    expect(names[0]).toBe("DOMAIN");
    expect(names.indexOf("ADMIN_EMAILS")).toBeLessThan(names.indexOf("SMTP_URL"));
    expect(names.indexOf("LEGAL_EMAIL")).toBeLessThan(names.indexOf("MAIL_LOG_LINKS"));
  });

  it("das Paket enthält die Migrationen und das Skript für Sicherungen, der Proxy sendet HSTS", () => {
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toContain("COPY --from=build /app/drizzle ./drizzle");
    expect(dockerfile).toContain("COPY --from=build /app/scripts/backup.mjs ./scripts/backup.mjs");
    const caddyfile = read("deploy/Caddyfile");
    expect(caddyfile).toMatch(/^\theader Strict-Transport-Security "max-age=31536000"$/m);
    expect(caddyfile).not.toMatch(/includeSubDomains"|preload"/);
    expect(caddyfile).not.toMatch(/^\s*trusted_proxies/m);
  });

  it("der Proxy sagt einen deutschen Satz, solange die Plattform steht – und lässt jede andere Antwort, wie sie ist", () => {
    const caddyfile = read("deploy/Caddyfile");
    // Nur die drei Fehler des Proxys selbst: Ein nacktes „413“ (Aufnahme zu groß) erkennt der Rekorder am Status.
    const block = /^\thandle_errors 502 503 504 \{\n([\s\S]*?)\n\t\}$/m.exec(caddyfile)?.[1];
    expect(block).toBeDefined();
    expect(block).toMatch(/^\t\trespond "[^"!]+\." 503$/m);
    expect(block).toMatch(/^\t\theader Content-Type "text\/plain; charset=utf-8"$/m);
    expect(block).toMatch(/^\t\theader Retry-After \d+$/m);
    // Der Name der Plattform kommt nur aus site.name – in dieser Datei steht er deshalb in keinem Satz für Besucher.
    expect(/respond "([^"]+)"/.exec(block!)![1]).not.toContain(site.name);
    expect(caddyfile.match(/^\thandle_errors/gm)).toHaveLength(1);
  });
});
