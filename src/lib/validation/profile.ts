import { z } from "zod";

import "@/lib/zod-config";

import { limits } from "@/config/site";
import { cleanLine, cleanText, countChars } from "@/lib/text";
import { displayNameSchema } from "@/lib/validation/auth";

/**
 * Macht aus der Eingabe eine vollständige Webadresse („beispiel.org“ → „https://beispiel.org“).
 * Leer bleibt leer. Erlaubt sind nur http und https.
 */
export function normalizeWebsite(input: string): string | null {
  const value = input.trim();
  if (value === "") return "";
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".") || url.username !== "" || url.password !== "") return null;
    return url.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

export const profileSchema = z.object({
  displayName: displayNameSchema,
  // Die Länge wird vor dem Reinigen begrenzt (grob, in Code-Einheiten), danach genau gezählt.
  tagline: z
    .string()
    .max(limits.taglineChars * 10, `Höchstens ${limits.taglineChars} Zeichen.`)
    .transform(cleanLine)
    .refine((value) => countChars(value) <= limits.taglineChars, `Höchstens ${limits.taglineChars} Zeichen.`),
  bio: z
    .string()
    .max(limits.bioChars * 10, `Höchstens ${limits.bioChars} Zeichen.`)
    .transform(cleanText)
    .refine((value) => countChars(value) <= limits.bioChars, `Höchstens ${limits.bioChars} Zeichen.`),
  website: z
    .string()
    .max(limits.websiteChars, `Höchstens ${limits.websiteChars} Zeichen.`)
    .transform((value, ctx) => {
      const normalized = normalizeWebsite(value);
      if (normalized === null) {
        ctx.addIssue({ code: "custom", message: "Bitte gib eine Webadresse an, zum Beispiel https://beispiel.org." });
        return z.NEVER;
      }
      return normalized;
    }),
});

export type ProfileField = keyof z.infer<typeof profileSchema>;
