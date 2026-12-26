import "server-only";

import { headers } from "next/headers";

import { env, isProduction } from "@/lib/env";

/**
 * Kennung des anfragenden Geräts für die Begrenzung von Versuchen (Anmelden, Konto erstellen,
 * Passwort zurücksetzen, Suche, Herzschlag). Sie wird nur im Arbeitsspeicher verwendet und nie
 * gespeichert.
 *
 * Die Anwendung vertraut dem ersten Eintrag von `X-Forwarded-For` – ohne zu prüfen, wer ihn
 * geschrieben hat. Das stimmt nur unter zwei Bedingungen, für die der Betrieb sorgen muss
 * (siehe README, Abschnitt „Online stellen“):
 *  1. Die Anwendung ist ausschließlich über den eigenen Proxy erreichbar, nie direkt aus dem Netz.
 *     Wer sie direkt erreicht, schreibt sich die Adresse selbst und umgeht damit jede Grenze.
 *     (compose.yaml: der Port 3000 ist nur `expose`, nicht `ports`.)
 *  2. Der Proxy setzt den Kopf selbst und verwirft, was der Besucher mitschickt. Caddy tut das von
 *     sich aus (deploy/Caddyfile). Ein Proxy, der nur anhängt (nginx mit
 *     `$proxy_add_x_forwarded_for`), ließe den erfundenen Eintrag des Besuchers vorn stehen.
 * Steht davor noch ein weiterer Dienst (CDN, Lastverteiler), sieht der eigene Proxy nur dessen
 * Adresse: Dann teilen sich alle Besucher dieselben Grenzen, solange der Proxy die echte Adresse
 * nicht aus dem Kopf des vorgelagerten Dienstes übernimmt (bei Caddy: `trusted_proxies`).
 * Fehlt der Kopf ganz, teilen sich alle Anfragen die eine Kennung „unbekannt“.
 */
export async function clientKey(): Promise<string> {
  const forwarded = (await headers()).get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || "unbekannt";
}

export async function userAgent(): Promise<string> {
  return ((await headers()).get("user-agent") ?? "").slice(0, 300);
}

/**
 * Ziel nach dem Anmelden (`?weiter=`). Erlaubt sind nur Pfade der eigenen Seite, damit niemand
 * über einen präparierten Link auf eine fremde Seite weitergeleitet wird.
 */
export function safeNextPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string" || value.length > 500) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  try {
    const url = new URL(value, "http://intern.invalid");
    if (url.origin !== "http://intern.invalid") return fallback;
    // Geprüft wird das Ergebnis, nicht die Eingabe: aus „/.//fremd.example“ wird beim Auflösen
    // „//fremd.example“, und das läse ein Browser als fremde Adresse.
    const path = url.pathname + url.search + url.hash;
    return path.startsWith("//") ? fallback : path;
  } catch {
    return fallback;
  }
}

/**
 * Herkunftsprüfung für schreibende Route Handler (POST). Server Actions prüft Next.js selbst,
 * Route Handler nicht. Ist APP_ORIGIN gesetzt, muss `Origin` genau passen; sonst muss der Host
 * von `Origin` dem angefragten Host entsprechen. Ohne `Origin` wird abgelehnt.
 */
export function verifyOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") return false;
  if (env.APP_ORIGIN) return origin === env.APP_ORIGIN;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host");
  return Boolean(host) && originHost === host;
}

/**
 * Öffentliche Adresse der Plattform für Feeds und Metadaten. Ohne APP_ORIGIN stammt sie aus den
 * Kopfzeilen der Anfrage – für Links in E-Mails deshalb nie diese Funktion, sondern `mailOrigin()`.
 */
export async function appOrigin(): Promise<string> {
  if (env.APP_ORIGIN) return env.APP_ORIGIN;
  const list = await headers();
  const host = list.get("x-forwarded-host")?.split(",")[0]?.trim() || list.get("host") || "localhost:3000";
  const protocol = list.get("x-forwarded-proto")?.split(",")[0]?.trim() || (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${protocol}://${host}`;
}

/**
 * Adresse für Links in E-Mails. Im Betrieb ausschließlich APP_ORIGIN: die Kopfzeilen einer Anfrage
 * bestimmt, wer sie schickt – ein Link zum Zurücksetzen des Passworts ließe sich sonst auf einen
 * fremden Server lenken. Fehlt APP_ORIGIN im Betrieb, gibt es `undefined`, und es wird keine
 * E-Mail verschickt (siehe `skipMail`). Beim Entwickeln genügt die Adresse der Anfrage.
 */
export async function mailOrigin(): Promise<string | undefined> {
  if (env.APP_ORIGIN) return env.APP_ORIGIN;
  if (isProduction) return undefined;
  return appOrigin();
}
