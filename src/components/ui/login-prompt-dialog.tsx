"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { createContext, Suspense, useCallback, useContext, useState, type ReactNode } from "react";

import { LinkButton } from "./button";
import { Dialog } from "./dialog";
import { loginHref } from "./login-prompt";

type AskLogin = (reason?: string) => void;

const LoginPromptContext = createContext<AskLogin>(() => {});

/**
 * Für Bedienelemente, die ein Konto brauchen:
 *
 *   const askLogin = useLoginPrompt();
 *   const result = await setResonanceAction(id, true);
 *   if (!result.ok && result.needsLogin) askLogin("Um Resonanz zu geben, brauchst du ein Konto.");
 *
 * Öffnet einen kleinen Dialog mit „Konto erstellen“ und „Anmelden“; nach der Anmeldung geht
 * es zurück auf die Seite, auf der man war.
 */
export function useLoginPrompt(): AskLogin {
  return useContext(LoginPromptContext);
}

const DEFAULT_REASON = "Dafür brauchst du ein Konto.";

/** Die Links brauchen die aktuelle Adresse – der Suchteil ist erst im Browser bekannt. */
function PromptActions() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const next = search ? `${pathname}?${search}` : pathname;
  return (
    <>
      <LinkButton href={loginHref(next)} variant="secondary">
        Anmelden
      </LinkButton>
      <LinkButton href="/registrieren" variant="primary">
        Konto erstellen
      </LinkButton>
    </>
  );
}

/** Stellt `useLoginPrompt()` bereit. Steht einmal im Root-Layout. */
export function LoginPromptProvider({ children }: { children: ReactNode }) {
  const [reason, setReason] = useState<string | null>(null);
  const ask = useCallback<AskLogin>((text) => setReason(text ?? DEFAULT_REASON), []);
  const close = useCallback(() => setReason(null), []);
  return (
    <LoginPromptContext.Provider value={ask}>
      {children}
      <Dialog
        open={reason !== null}
        onClose={close}
        title="Denk mit."
        footer={
          <Suspense fallback={null}>
            <PromptActions />
          </Suspense>
        }
      >
        <p className="sheet__text">{reason} Es ist kostenlos und in einer Minute erstellt.</p>
      </Dialog>
    </LoginPromptContext.Provider>
  );
}
