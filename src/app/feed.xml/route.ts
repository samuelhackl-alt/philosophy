import { site } from "@/config/site";
import { listFeedEssays } from "@/server/feeds";
import { appOrigin } from "@/server/request";

export const dynamic = "force-dynamic";

/**
 * Zeichen, die in XML eine Bedeutung haben, werden ersetzt. Was XML 1.0 gar nicht erlaubt
 * (Steuerzeichen, U+FFFE, U+FFFF, einzelne Surrogate), entfällt: ein einziges solches Zeichen
 * macht den ganzen Feed für strenge Leseprogramme unlesbar.
 */
function xml(value: string): string {
  return value
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Atom-Feed der neuesten Essays – für Feed-Reader. */
export async function GET(): Promise<Response> {
  const origin = await appOrigin();
  const essays = listFeedEssays(30);
  const updated = essays.reduce((latest, entry) => Math.max(latest, entry.updatedAt), 0);

  const entries = essays
    .map(({ post, updatedAt }) => {
      const url = `${origin}${post.href}`;
      return [
        "  <entry>",
        `    <id>${xml(url)}</id>`,
        `    <title>${xml(post.essay?.title ?? "")}</title>`,
        `    <link rel="alternate" type="text/html" href="${xml(url)}"/>`,
        `    <published>${new Date(post.publishedAt).toISOString()}</published>`,
        `    <updated>${new Date(updatedAt).toISOString()}</updated>`,
        // Erfundene Profile aus den Beispielinhalten sind auch im Feed als solche benannt.
        `    <author><name>${xml(post.author.isDemo ? `${post.author.displayName} (Beispielprofil)` : post.author.displayName)}</name><uri>${xml(`${origin}/koepfe/${post.author.username}`)}</uri></author>`,
        ...post.topics.map((topic) => `    <category term="${xml(topic.slug)}" label="${xml(topic.name)}"/>`),
        `    <summary>${xml([post.essay?.subtitle, post.body].filter(Boolean).join(" – "))}</summary>`,
        "  </entry>",
      ].join("\n");
    })
    .join("\n");

  const body = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${site.language}">`,
    `  <id>${xml(`${origin}/`)}</id>`,
    `  <title>${xml(`${site.name} – Essays`)}</title>`,
    `  <subtitle>${xml(site.claim)}</subtitle>`,
    `  <link rel="self" type="application/atom+xml" href="${xml(`${origin}/feed.xml`)}"/>`,
    `  <link rel="alternate" type="text/html" href="${xml(`${origin}/`)}"/>`,
    `  <updated>${new Date(updated || Date.now()).toISOString()}</updated>`,
    entries,
    "</feed>",
    "",
  ].join("\n");

  return new Response(body, {
    headers: {
      "Content-Type": "application/atom+xml; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
