"use server";

import { cookies } from "next/headers";
import { z } from "zod";

import { env, isProduction } from "@/lib/env";
import { THEME_CHOICES, THEME_COOKIE, type ThemeChoice } from "@/lib/theme";

const choiceSchema = z.enum(THEME_CHOICES);

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * Merkt sich die gewählte Darstellung. Der Server setzt das Cookie (statt des Browsers), weil
 * Safari per Skript gesetzte Cookies nach sieben Tagen verwirft. Es enthält nur "light" oder
 * "dark" – eine notwendige Einstellung, keine Kennung. „System“ löscht das Cookie.
 * Gilt auch für Gäste; darum prüft diese Action keine Sitzung.
 */
export async function setThemeChoice(choice: ThemeChoice): Promise<void> {
  const parsed = choiceSchema.safeParse(choice);
  if (!parsed.success) return;
  const jar = await cookies();
  if (parsed.data === "system") {
    jar.delete(THEME_COOKIE);
    return;
  }
  jar.set(THEME_COOKIE, parsed.data, {
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
    sameSite: "lax",
    // wie beim Sitzungs-Cookie: im Betrieb nur über HTTPS
    secure: isProduction && env.SESSION_COOKIE_INSECURE !== "1",
    // kein httpOnly: der Wert ist nicht geheim, und die Oberfläche darf ihn lesen
    httpOnly: false,
  });
}

/** Dasselbe für ein Formular (Feld `theme`), damit das Umschalten auch ohne Skript geht. */
export async function setThemeAction(formData: FormData): Promise<void> {
  const value = formData.get("theme");
  const parsed = choiceSchema.safeParse(value);
  if (parsed.success) await setThemeChoice(parsed.data);
}
