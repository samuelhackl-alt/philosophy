import type { MetadataRoute } from "next";

import { appOrigin } from "@/server/request";

export const dynamic = "force-dynamic";

/** Öffentliche Seiten dürfen gefunden werden; alles Persönliche und die Schnittstellen nicht. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const origin = await appOrigin();
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/api/",
          "/admin",
          "/anmelden",
          "/registrieren",
          "/passwort-vergessen",
          "/passwort-zuruecksetzen/",
          "/email-bestaetigen/",
          "/willkommen",
          "/neu",
          "/schreiben",
          "/entwuerfe",
          "/bibliothek",
          "/mitteilungen",
          "/einstellungen",
          "/suche",
          "/stilprobe",
        ],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
  };
}
