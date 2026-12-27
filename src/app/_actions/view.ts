"use server";

import { cookies } from "next/headers";
import { z } from "zod";

import { VIEW_COOKIE, type DenkraumView } from "@/components/bubbles/view";
import { env, isProduction } from "@/lib/env";

const viewSchema = z.enum(["blasen", "strom"]);

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * Merkt sich, ob der Denkraum als Blasen oder als Strom gezeigt wird. Wie bei der Darstellung
 * (`theme.ts`) setzt der Server das Cookie statt des Browsers, weil Safari per Skript gesetzte
 * Cookies nach sieben Tagen verwirft – unter /datenschutz steht „ein Jahr“. Es enthält nur
 * "blasen" oder "strom": eine notwendige Einstellung, keine Kennung.
 * Gilt auch für Gäste; darum prüft diese Action keine Sitzung.
 */
export async function setDenkraumView(view: DenkraumView): Promise<void> {
  const parsed = viewSchema.safeParse(view);
  if (!parsed.success) return;
  const jar = await cookies();
  jar.set(VIEW_COOKIE, parsed.data, {
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
    sameSite: "lax",
    // wie beim Sitzungs-Cookie: im Betrieb nur über HTTPS
    secure: isProduction && env.SESSION_COOKIE_INSECURE !== "1",
    // kein httpOnly: der Wert ist nicht geheim
    httpOnly: false,
  });
}
