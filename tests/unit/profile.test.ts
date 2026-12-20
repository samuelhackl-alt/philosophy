import { describe, expect, it } from "vitest";

import { limits } from "@/config/site";
import { normalizeWebsite, profileSchema } from "@/lib/validation/profile";

describe("Profil: Eingaben", () => {
  it("ergänzt bei der Webadresse das Protokoll und lässt nur http und https zu", () => {
    expect(normalizeWebsite("")).toBe("");
    expect(normalizeWebsite("  beispiel.org ")).toBe("https://beispiel.org");
    expect(normalizeWebsite("http://beispiel.org/pfad/")).toBe("http://beispiel.org/pfad");
    expect(normalizeWebsite("https://beispiel.org/a?b=c")).toBe("https://beispiel.org/a?b=c");
    expect(normalizeWebsite("javascript:alert(1)")).toBeNull();
    expect(normalizeWebsite("data:text/html,x")).toBeNull();
    expect(normalizeWebsite("ftp://beispiel.org")).toBeNull();
    expect(normalizeWebsite("https://nutzer:geheim@beispiel.org")).toBeNull();
    expect(normalizeWebsite("localhost")).toBeNull();
    expect(normalizeWebsite("kein leerzeichen erlaubt.org")).toBeNull();
  });

  it("räumt Kurzzeile und Biografie auf und prüft die Längen", () => {
    const ok = profileSchema.safeParse({
      displayName: "  Helene Brandt ",
      tagline: " Philosophin,\n schreibt über Technik ",
      bio: "Erste Zeile.\r\n\r\n\r\n\r\nZweite Zeile.  ",
      website: "helene.example.org",
    });
    expect(ok.success).toBe(true);
    if (!ok.success) return;
    expect(ok.data.displayName).toBe("Helene Brandt");
    expect(ok.data.tagline).not.toContain("\n");
    expect(ok.data.bio.startsWith("Erste Zeile.")).toBe(true);
    expect(ok.data.bio.endsWith("Zweite Zeile.")).toBe(true);
    expect(ok.data.website).toBe("https://helene.example.org");

    const tooLong = profileSchema.safeParse({
      displayName: "Helene Brandt",
      tagline: "x".repeat(limits.taglineChars + 1),
      bio: "y".repeat(limits.bioChars + 1),
      website: "nicht://gut",
    });
    expect(tooLong.success).toBe(false);
    if (tooLong.success) return;
    const fields = new Set(tooLong.error.issues.map((issue) => issue.path[0]));
    expect(fields).toEqual(new Set(["tagline", "bio", "website"]));
  });
});
