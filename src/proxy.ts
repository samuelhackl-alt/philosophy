import { type NextRequest, NextResponse } from "next/server";

import { site } from "@/config/site";

/** Lässt sich der Pfad lesen? „/t/%ff“ und „/koepfe/%E0%A4%A“ sind keine gültige Kodierung. */
function isReadablePath(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
}

/** Zufallswert für die Content-Security-Policy einer Antwort */
function newNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64");
}

/**
 * Antwort auf eine Adresse mit kaputter Prozentkodierung: ein gewöhnliches „400“ mit einer
 * kurzen Seite. Ohne diese Antwort scheitert Next.js später beim Lesen der Adresse und meldet
 * im Betrieb einen nackten Serverfehler (500), der im Protokoll wie ein Ausfall aussieht.
 * Die Seite lädt nichts nach – deshalb genügt die strengste Content-Security-Policy; erlaubt ist allein
 * ihr eigenes kleines Stylesheet (über einen Zufallswert je Antwort).
 * `color-scheme`: Im dunklen Modus zeichnet der Browser die Seite dunkel statt grellweiß – mit seinen eigenen
 * Farben, die Seite kennt unsere nicht. Der einzige Link ist 44 px hoch (Tippfläche am Telefon).
 */
function badAddress(): NextResponse {
  const nonce = newNonce();
  const page = [
    "<!doctype html>",
    `<html lang="${site.language}">`,
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="robots" content="noindex">',
    `<title>Ungültige Adresse – ${site.name}</title>`,
    `<style nonce="${nonce}">a{display:inline-block;min-height:44px;line-height:44px}</style>`,
    "<h1>Diese Adresse gibt es nicht</h1>",
    "<p>Die Adresse enthält Zeichen, die sich nicht lesen lassen. Prüf den Link noch einmal.</p>",
    '<p><a href="/">Zum Denkraum</a></p>',
    "</html>",
  ].join("\n");
  return new NextResponse(page, {
    status: 400,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Läuft vor jeder Seitenanfrage und setzt die Content-Security-Policy mit einem Zufallswert
 * (Nonce) pro Anfrage. Sie erlaubt nur eigene Skripte, Schriften, Bilder und Aufnahmen – es gibt
 * keine Anfragen an fremde Server. Alle übrigen Sicherheits-Header stehen in next.config.ts.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!isReadablePath(pathname)) return badAddress();
  // Route Handler kommen nur wegen dieser Prüfung hier vorbei (zweiter Eintrag im `matcher`):
  // sie liefern keine Dokumente und brauchen keine Nonce.
  if (pathname.startsWith("/api/") || pathname.startsWith("/media/")) return NextResponse.next();

  const nonce = newNonce();
  const isDev = process.env.NODE_ENV === "development";

  const csp = [
    "default-src 'self'",
    // 'strict-dynamic': Skripte, die ein vertrauenswürdiges Skript nachlädt, sind ebenfalls erlaubt –
    // so lädt Next.js seine Teile. React braucht eval() nur in der Entwicklung.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Die Entwicklungswerkzeuge fügen <style> ohne Nonce ein; im Betrieb gibt es das nicht.
    isDev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    // style="…" an Elementen (Position und Größe der Blasen).
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' blob: data:",
    // blob: für die Vorschau einer gerade gemachten Aufnahme
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  // Next.js liest die Nonce aus dem CSP-Header der ANFRAGE und setzt sie auf seine <script>-Elemente.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Nur Seiten: keine Route Handler unter /api und /media, keine statischen Dateien.
      source: "/((?!api/|media/|_next/static|_next/image|favicon.ico|icon|apple-icon|manifest.webmanifest|robots.txt|sitemap.xml|feed.xml).*)",
      // Vorab geladene Seitenteile sind keine Dokumente.
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
    // Alles Übrige (Route Handler, vorab geladene Seitenteile) nur dann, wenn der Pfad ein
    // Prozentzeichen enthält – damit auch dort eine kaputte Kodierung ein „400“ ergibt. Unsere
    // Kennungen haben keines: gewöhnliche Anfragen (auch große Uploads) laufen weiter am Proxy vorbei.
    { source: "/((?!_next/).*%.*)" },
  ],
};
