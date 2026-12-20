import type { Metadata } from "next";

import { Page } from "@/components/shell/page";
import { SearchForm } from "@/components/shell/search-form";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export const metadata: Metadata = { title: "Nicht gefunden" };

export default function NotFound() {
  return (
    <Page width="text">
      <EmptyState
        as="h1"
        title="Diese Seite gibt es nicht."
        text="Vielleicht wurde der Gedanke gelöscht, oder die Adresse stimmt nicht ganz. Im Denkraum findest du, was gerade gedacht wird."
      >
        <LinkButton href="/" variant="primary">
          Zum Denkraum
        </LinkButton>
        <LinkButton href="/themen">Themen ansehen</LinkButton>
      </EmptyState>
      <div className="empty__search">
        <SearchForm placeholder="Oder suchen …" />
      </div>
    </Page>
  );
}
