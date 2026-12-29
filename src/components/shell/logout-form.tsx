"use client";

import { logoutAction } from "@/app/_actions/auth";
import { MenuButton } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { useSubmitAction } from "@/lib/use-form-action";

/**
 * „Abmelden“ im Konto-Menü. Ein echtes Formular (geht auch ohne Skript); kommt das Abmelden nicht
 * beim Server an, sagt es eine kurze Meldung, statt die Seite durch die Fehlerseite zu ersetzen.
 * `data-leaves-page`: Dieses Formular verlässt die Seite und beendet die Sitzung – der Composer auf
 * /neu fragt vorher nach, wenn er eine ungeteilte Aufnahme hält (compose-screen.tsx).
 */
export function LogoutForm() {
  const toast = useToast();
  const { pending, form } = useSubmitAction(logoutAction, (message) => toast(message, { tone: "error" }));
  return (
    <form {...form} data-leaves-page="">
      <MenuButton type="submit" icon="abmelden" aria-busy={pending || undefined}>
        Abmelden
      </MenuButton>
    </form>
  );
}
