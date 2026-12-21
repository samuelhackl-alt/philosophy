import { site } from "@/config/site";

/** Das Vorschaubild für geteilte Links: public/og/thinkle.png, 1200 × 630. */
export const shareImage = {
  url: "/og/thinkle.png",
  width: 1200,
  height: 630,
  type: "image/png",
  alt: `${site.name} – ${site.claim}`,
};

/**
 * Grundangaben für Open Graph (Vorschau beim Teilen eines Links). Next.js ersetzt das
 * `openGraph` des Layouts als Ganzes, sobald eine Seite ein eigenes setzt – darum nimmt jede
 * solche Seite diese Angaben mit:
 *
 *   openGraph: { ...openGraphBase, type: "article", title, description, url }
 */
export const openGraphBase = {
  siteName: site.name,
  locale: site.locale.replace("-", "_"),
  images: [shareImage],
};
