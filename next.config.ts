import type { NextConfig } from "next";

// Sicherheits-Header für jede Antwort. Die Content-Security-Policy steht nicht hier:
// sie trägt pro Anfrage einen Zufallswert (Nonce) und wird in src/proxy.ts gesetzt.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Kamera und Mikrofon nur für die eigene Seite (Aufnahme von Thinkles), alles andere aus.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), browsing-topics=()" },
];

const nextConfig: NextConfig = {
  // Ein eigenständiges Paket für den Betrieb auf einem kleinen Server (siehe Dockerfile).
  output: "standalone",
  // Die Datenbank-Migrationen werden zur Laufzeit von der Festplatte gelesen, ebenso die Texte
  // der Beispiel-Essays (die Moderation kann Beispielinhalte einspielen und wieder entfernen).
  outputFileTracingIncludes: { "/*": ["./drizzle/**/*", "./scripts/seed-data/essays/*.html"] },

  // Erlaubt mehrere Entwicklungsserver nebeneinander (jeder mit eigenem Ordner).
  distDir: process.env.NEXT_DIST_DIR || ".next",

  reactStrictMode: true,
  poweredByHeader: false,

  // Nur `next dev`: ohne diesen Eintrag lädt http://127.0.0.1:<port> keine Skripte.
  allowedDevOrigins: ["127.0.0.1"],

  experimental: {
    // Profilbilder werden im Browser auf 256 px verkleinert und per Server Action gespeichert.
    serverActions: { bodySizeLimit: "2mb" },
  },

  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
