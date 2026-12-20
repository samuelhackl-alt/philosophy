import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { parseEnv } from "@/lib/env";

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
});
