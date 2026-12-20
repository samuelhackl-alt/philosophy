import { type NextRequest, NextResponse } from "next/server";

/**
 * Läuft vor jeder Seitenanfrage und setzt die Content-Security-Policy mit einem Zufallswert
 * (Nonce) pro Anfrage. Sie erlaubt nur eigene Skripte, Schriften, Bilder und Aufnahmen – es gibt
 * keine Anfragen an fremde Server. Alle übrigen Sicherheits-Header stehen in next.config.ts.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64");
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
  ],
};
