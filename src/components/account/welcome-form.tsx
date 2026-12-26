"use client";

import type { ReactNode } from "react";

import { saveTopicFollowsAction } from "@/app/_actions/settings";
import { LinkButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { useSubmitAction } from "@/lib/use-form-action";

/**
 * Das Formular auf /willkommen: Themen wählen, „Auswahl speichern“. Die Kinder sind die Auswahl
 * selbst. Kommt das Speichern nicht beim Server an, bleibt die Auswahl stehen und eine Meldung
 * sagt, was zu tun ist.
 */
export function WelcomeForm({ children }: { children: ReactNode }) {
  const { failure, form } = useSubmitAction(saveTopicFollowsAction);
  return (
    <form {...form} className="welcome">
      <input type="hidden" name="weiter" value="/" />
      {children}
      <div className="welcome__actions">
        {/* in der Leiste mit den Knöpfen: am Telefon bleibt sie am unteren Rand stehen */}
        {failure ? <Notice tone="error">{failure}</Notice> : null}
        <SubmitButton size="l">Auswahl speichern</SubmitButton>
        <LinkButton href="/" variant="quiet">
          Später
        </LinkButton>
      </div>
    </form>
  );
}
