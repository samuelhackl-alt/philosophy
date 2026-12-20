import type { MetadataRoute } from "next";

import { site } from "@/config/site";
import { THEME_COLORS } from "@/lib/theme";

/**
 * Web-App-Manifest: damit lässt sich die Plattform auf dem iPhone über „Zum Home-Bildschirm“
 * wie eine App ablegen (eigenes Symbol, ohne Browserleiste).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: site.name,
    short_name: site.name,
    description: site.description,
    lang: "de",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: THEME_COLORS.light,
    theme_color: THEME_COLORS.light,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
