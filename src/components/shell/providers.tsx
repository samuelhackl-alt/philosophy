"use client";

import type { ReactNode } from "react";

import { CommandPaletteProvider } from "@/components/search/command-palette";
import { LoginPromptProvider } from "@/components/ui/login-prompt-dialog";
import { ToastProvider } from "@/components/ui/toast";
import type { ThemeChoice } from "@/lib/theme";

import { PresenceProvider } from "./presence";
import { ThemeProvider } from "./theme";

type AppProvidersProps = {
  /** gewählte Darstellung aus dem Cookie */
  theme: ThemeChoice;
  signedIn: boolean;
  /** ungelesene Mitteilungen beim Rendern */
  unread: number;
  children: ReactNode;
};

/**
 * Was jede Seite im Browser zur Verfügung hat: Darstellung (`useTheme`), Meldungen
 * (`useToast`), die Einladung für Gäste (`useLoginPrompt`), die Anwesenheit
 * (`<OnlineCount>`, `<HereCount>`, `useUnreadCount`) und die Schnellsuche (⌘K, `useCommandPalette`).
 */
export function AppProviders({ theme, signedIn, unread, children }: AppProvidersProps) {
  return (
    <ThemeProvider initial={theme}>
      <PresenceProvider signedIn={signedIn} initialUnread={unread}>
        <ToastProvider>
          <LoginPromptProvider>
            <CommandPaletteProvider signedIn={signedIn}>{children}</CommandPaletteProvider>
          </LoginPromptProvider>
        </ToastProvider>
      </PresenceProvider>
    </ThemeProvider>
  );
}
