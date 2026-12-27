import "@/styles/index.css";

import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";

import { AppFrame } from "@/components/shell/app-frame";
import { AppProviders } from "@/components/shell/providers";
import { IconSprite } from "@/components/ui/icon";
import { site } from "@/config/site";
import { openGraphBase, shareImage } from "@/lib/share";
import { parseThemeChoice, THEME_COLORS, THEME_COOKIE } from "@/lib/theme";
import { getViewer } from "@/server/auth/viewer";
import { unreadNotificationCount } from "@/server/notifications";
import { appOrigin } from "@/server/request";

/**
 * Grundangaben für jede Seite. Eine Seite ergänzt nur, was sie selbst weiß:
 *
 *   export const metadata: Metadata = { title: "Themen", description: "…", alternates: { canonical: "/themen" } };
 *
 * Der Titel wird zu „Themen – <Name der Plattform>“; relative Adressen (canonical, Vorschaubilder)
 * beziehen sich auf die öffentliche Adresse der Plattform (`metadataBase`).
 */
export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: new URL(await appOrigin()),
    title: { default: `${site.name} – ${site.claim}`, template: `%s – ${site.name}` },
    description: site.description,
    applicationName: site.name,
    // Telefonnummern und Adressen in Gedanken sind Text, keine Links.
    formatDetection: { telephone: false, address: false, email: false },
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "32x32" },
        { url: "/icons/icon.svg", type: "image/svg+xml" },
      ],
      apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
    },
    appleWebApp: { title: site.name, statusBarStyle: "default" },
    // Titel und Beschreibung einer geteilten Seite nimmt die Vorschau aus <title> und description.
    // Das Vorschaubild (public/og/vorschau.jpg, 1200 × 630, erzeugt mit `npm run og`) gilt für jede Seite, die kein eigenes setzt.
    // Eine Seite mit eigenem `openGraph` ersetzt dieses Objekt als Ganzes und nimmt deshalb
    // `openGraphBase` aus src/lib/share.ts mit.
    openGraph: { ...openGraphBase, type: "website" },
    twitter: { card: "summary_large_image", images: [{ url: shareImage.url, alt: shareImage.alt }] },
  };
}

/**
 * Die Farbe der Browser-Leiste folgt der gewählten Darstellung: mit Cookie genau eine Farbe,
 * ohne Cookie beide – der Browser nimmt die zum System passende.
 */
export async function generateViewport(): Promise<Viewport> {
  const choice = parseThemeChoice((await cookies()).get(THEME_COOKIE)?.value);
  return {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    colorScheme: choice === "system" ? "light dark" : choice,
    themeColor:
      choice === "system"
        ? [
            { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
            { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
          ]
        : THEME_COLORS[choice],
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [jar, viewer] = await Promise.all([cookies(), getViewer()]);
  const theme = parseThemeChoice(jar.get(THEME_COOKIE)?.value);
  const unread = viewer ? unreadNotificationCount(viewer.id) : 0;

  return (
    // data-theme nur bei fester Wahl; ohne Attribut folgt das CSS dem System (tokens.css).
    // data-scroll-behavior: Sprünge innerhalb einer Seite gleiten (base.css), ein Seitenwechsel
    // dagegen beginnt sofort oben – Next.js schaltet das Gleiten dafür kurz ab.
    <html lang={site.language} data-theme={theme === "system" ? undefined : theme} data-scroll-behavior="smooth">
      <head>
        {/* Die zwei Schriften, die jede Seite sofort braucht: Gedanke und Oberfläche. */}
        <link rel="preload" href="/fonts/inria-serif-latin-400-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/host-grotesk-latin-wght-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        {/* Die neuesten Essays als Feed – Feed-Reader finden ihn so auf jeder Seite. */}
        <link rel="alternate" type="application/atom+xml" title={`${site.name} – Essays`} href="/feed.xml" />
      </head>
      <body>
        <a className="skip" href="#main">
          Zum Inhalt springen
        </a>
        <IconSprite />
        <AppProviders theme={theme} signedIn={viewer !== null} unread={unread}>
          <AppFrame viewer={viewer}>{children}</AppFrame>
        </AppProviders>
      </body>
    </html>
  );
}
