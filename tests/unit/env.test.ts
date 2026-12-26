import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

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
  };

  it("meldet nichts, wenn alles eingerichtet ist – und nichts beim Ausprobieren", () => {
    expect(configurationWarnings(parseEnv(complete))).toEqual([]);
    expect(configurationWarnings(parseEnv({ NODE_ENV: "development" }))).toEqual([]);
    expect(configurationWarnings(parseEnv({ NODE_ENV: "test" }))).toEqual([]);
  });

  it("nennt im Betrieb jede fehlende Angabe in einem eigenen, ganzen Satz", () => {
    const warnings = configurationWarnings(parseEnv({ NODE_ENV: "production" }));
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toMatch(/^APP_ORIGIN fehlt: .*keine E-Mails versendet/);
    expect(warnings[1]).toMatch(/^SMTP_URL fehlt: E-Mails werden nicht versendet\./);
    expect(warnings[2]).toMatch(/^ADMIN_EMAILS ist leer: /);
    for (const warning of warnings) expect(warning.endsWith(".")).toBe(true);

    expect(configurationWarnings(parseEnv({ ...complete, APP_ORIGIN: "" }))).toEqual([expect.stringMatching(/^APP_ORIGIN fehlt/)]);
    expect(configurationWarnings(parseEnv({ ...complete, ADMIN_EMAILS: " , " }))).toEqual([expect.stringMatching(/^ADMIN_EMAILS ist leer/)]);
  });

  it("warnt vor einem Versand ohne Absender, denn den lehnen die meisten Mailserver ab", () => {
    expect(configurationWarnings(parseEnv({ ...complete, MAIL_FROM: "" }))).toEqual([expect.stringMatching(/^MAIL_FROM fehlt: .*no-reply@localhost/)]);
    // Das gilt auch beim Ausprobieren mit einem echten Mailserver.
    expect(configurationWarnings(parseEnv({ NODE_ENV: "development", SMTP_URL: complete.SMTP_URL }))).toEqual([expect.stringMatching(/^MAIL_FROM fehlt/)]);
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
