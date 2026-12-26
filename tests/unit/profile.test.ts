import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { updateProfileAction } from "@/app/_actions/settings";
import { limits } from "@/config/site";
import { db, schema } from "@/db";
import { normalizeWebsite, profileSchema } from "@/lib/validation/profile";
import { RATE } from "@/server/rate-limit";

import { makeUser } from "../helpers/factories";

// Die Action fragt, wer angemeldet ist, und lässt Next.js die Seiten neu zeichnen: beides gibt es im Test nicht.
const session = vi.hoisted(() => ({ viewer: null as { id: string; isAdmin: boolean } | null }));
vi.mock("@/server/auth/viewer", () => ({ getViewer: async () => session.viewer }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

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

  it("prüft den Anzeigenamen in den Einstellungen wie bei der Registrierung", () => {
    const withName = (displayName: string) => profileSchema.safeParse({ displayName, tagline: "", bio: "", website: "" });
    const flipped = withName("\u202eAda\u200b  Austin\u202c");
    expect(flipped.success && flipped.data.displayName).toBe("Ada Austin");
    for (const name of ["\u3164\u3164", "Thinkle Moderation", "Anna \u202egnureif\u202c Mod\u200beration", "KI-Agent", "??"]) {
      const result = withName(name);
      expect(result.success, name).toBe(false);
      if (!result.success) expect(new Set(result.error.issues.map((issue) => issue.path[0]))).toEqual(new Set(["displayName"]));
    }
  });

  it("begrenzt die Länge, bevor gereinigt und gezählt wird", () => {
    const started = performance.now();
    const huge = profileSchema.safeParse({
      displayName: `A${" ".repeat(500_000)}B`,
      tagline: `${" ".repeat(500_000)}x`,
      bio: `${" \n".repeat(250_000)}x`,
      website: "",
    });
    expect(performance.now() - started).toBeLessThan(500);
    expect(huge.success).toBe(false);
    if (huge.success) return;
    expect(new Set(huge.error.issues.map((issue) => issue.path[0]))).toEqual(new Set(["displayName", "tagline", "bio"]));
    // Viel Leerraum in vernünftiger Länge wird weiter aufgeräumt, nicht abgelehnt.
    const padded = profileSchema.safeParse({ displayName: "Helene   Brandt", tagline: `Philosophin${" ".repeat(300)}`, bio: `Erste Zeile.${"\n".repeat(400)}Zweite.`, website: "" });
    expect(padded.success && padded.data).toMatchObject({ displayName: "Helene Brandt", tagline: "Philosophin", bio: "Erste Zeile.\n\nZweite." });
  });
});

describe("Profil speichern: Grenze", () => {
  const form = (displayName: string, bio: string) => {
    const data = new FormData();
    data.set("displayName", displayName);
    data.set("tagline", "");
    data.set("bio", bio);
    data.set("website", "");
    return data;
  };
  const bioOf = (id: string) => db.select({ bio: schema.users.bio }).from(schema.users).where(eq(schema.users.id, id)).get()!.bio;

  it("nimmt zwanzig Änderungen in zehn Minuten an, die nächste nicht – und sagt, wann es weitergeht", async () => {
    // Ein neuer Anzeigename trägt jeden Beitrag neu in den Suchindex ein: beliebig oft darf das niemand auslösen.
    const vera = makeUser("vielaendern", { displayName: "Vera Viel" });
    const otto = makeUser("selten", { displayName: "Otto Selten" });
    expect(RATE.profilePerUser.limit).toBe(20);

    session.viewer = { id: vera.id, isAdmin: false };
    // Eine Eingabe, die gar nicht gespeichert wird, zählt nicht mit.
    expect((await updateProfileAction({ ok: false }, form("", "ohne Namen"))).errors?.displayName).toBeTruthy();
    for (let index = 0; index < RATE.profilePerUser.limit; index += 1) {
      expect(await updateProfileAction({ ok: false }, form("Vera Viel", `Fassung ${index}`))).toMatchObject({ ok: true, message: "Dein Profil ist gespeichert." });
    }
    expect(bioOf(vera.id)).toBe("Fassung 19");

    const blocked = await updateProfileAction({ ok: false }, form("Vera Viel", "Eine Fassung zu viel"));
    expect(blocked.ok).toBe(false);
    expect(blocked.message).toMatch(/^Das waren viele Änderungen in kurzer Zeit\. Versuch es in \d+ (Sekunden|Minuten) noch einmal\.$/);
    // Nichts gespeichert – und die Eingabe steht weiter im Formular.
    expect(bioOf(vera.id)).toBe("Fassung 19");
    expect(blocked.values?.bio).toBe("Eine Fassung zu viel");

    // Die Grenze gilt je Mitglied.
    session.viewer = { id: otto.id, isAdmin: false };
    expect((await updateProfileAction({ ok: false }, form("Otto Selten", "Zum ersten Mal"))).ok).toBe(true);
    expect(bioOf(otto.id)).toBe("Zum ersten Mal");
  });
});

