"use client";

import { useEffect } from "react";

import { Page } from "@/components/shell/page";
import { Button, LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

/**
 * Fängt Fehler einer Seite ab. Navigation und Fußzeile bleiben stehen; `retry` rendert nur
 * die Seite neu. Einzelheiten des Fehlers zeigen wir nicht – sie stehen im Protokoll des Servers.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <Page width="text">
      <EmptyState
        as="h1"
        icon="warnung"
        title="Das hat gerade nicht geklappt."
        text="Beim Laden dieser Seite ist ein Fehler aufgetreten. Deine Entwürfe und Einstellungen sind davon nicht betroffen."
      >
        <Button variant="primary" onClick={() => retry()}>
          Noch einmal versuchen
        </Button>
        <LinkButton href="/">Zum Denkraum</LinkButton>
      </EmptyState>
    </Page>
  );
}
