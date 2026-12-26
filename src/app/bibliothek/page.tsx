import type { Metadata } from "next";

import { loadLibraryPage } from "@/app/_actions/stream";
import { first, type Query } from "@/components/search/logic";
import { Page } from "@/components/shell/page";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { site } from "@/config/site";
import { requireViewer } from "@/server/auth/viewer";
import { listBookmarks } from "@/server/posts/queries";
import type { PostPage } from "@/server/posts/types";

import { LibraryList } from "./library-list";

export const metadata: Metadata = {
  title: "Bibliothek",
  description: `Deine Bibliothek auf ${site.name}: Thinkles und Essays, die du dir gemerkt hast, um später zu ihnen zurückzukehren.`,
  alternates: { canonical: "/bibliothek" },
  robots: { index: false },
};

type LibraryPageProps = { searchParams: Promise<Query> };

/** `?vor=`: der Cursor von „Mehr laden“ ohne Skript (Zeitpunkt des Merkens). */
function parseCursor(value: string | undefined): string | null {
  return value && /^\d{1,16}(_[a-z0-9]{6,40})?$/.test(value) ? value : null;
}

/**
 * Liest die erste Seite. Gemerktes, das inzwischen gelöscht oder ausgeblendet ist, fehlt in der
 * Antwort – ist eine ganze Seite davon betroffen, geht es gleich mit der nächsten weiter.
 */
function readLibrary(viewer: { id: string; isAdmin: boolean }, cursor: string | null): PostPage {
  let page = listBookmarks({ viewer, cursor });
  for (let round = 0; round < 5 && page.posts.length === 0 && page.nextCursor; round += 1) {
    page = listBookmarks({ viewer, cursor: page.nextCursor });
  }
  return page;
}

/** Die Bibliothek: was man sich gemerkt hat, zuletzt Gemerktes zuerst. Nur für Mitglieder. */
export default async function LibraryPage({ searchParams }: LibraryPageProps) {
  const [query, viewer] = await Promise.all([searchParams, requireViewer("/bibliothek")]);
  const cursor = parseCursor(first(query.vor));
  const page = readLibrary({ id: viewer.id, isAdmin: viewer.isAdmin }, cursor);

  return (
    <Page title="Bibliothek" lead="Gedanken, zu denen du zurückkehren willst. Zuletzt Gemerktes steht oben." className="page--bibliothek">
      <LibraryList
        initial={page}
        loadMore={loadLibraryPage}
        empty={
          cursor ? (
            <EmptyState icon="bibliothek" title="Weiter unten ist nichts mehr." text="Das war alles, was du dir gemerkt hast.">
              <LinkButton href="/bibliothek" variant="secondary">
                Zum Anfang der Bibliothek
              </LinkButton>
            </EmptyState>
          ) : (
            <EmptyState
              icon="bibliothek"
              title="Deine Bibliothek ist noch leer."
              text="Tippe bei einer Thinkle oder einem Essay auf das Lesezeichen. Der Beitrag wartet dann hier auf dich – nur du siehst, was du sammelst."
            >
              <LinkButton href="/" variant="primary">
                Zum Denkraum
              </LinkButton>
              <LinkButton href="/themen" variant="secondary">
                Themen ansehen
              </LinkButton>
            </EmptyState>
          )
        }
      />
    </Page>
  );
}
