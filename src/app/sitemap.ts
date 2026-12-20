import type { MetadataRoute } from "next";

import { listSitemapEntries } from "@/server/feeds";
import { appOrigin } from "@/server/request";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = await appOrigin();
  return listSitemapEntries().map((entry) => ({
    url: `${origin}${entry.path}`,
    lastModified: entry.lastModified ? new Date(entry.lastModified) : undefined,
    priority: entry.priority,
  }));
}
