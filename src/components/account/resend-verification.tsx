"use client";

import { useState, useTransition } from "react";

import { type MailFormState, resendVerificationAction } from "@/app/_actions/auth";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/notice";

import { DevLink } from "./dev-link";

/** „Erneut senden“ für den Bestätigungslink, mit angesagter Antwort darunter. */
export function ResendVerification({ size = "s" }: { size?: "s" | "m" }) {
  const [state, setState] = useState<MailFormState | null>(null);
  const [pending, startTransition] = useTransition();

  function resend() {
    if (pending) return;
    startTransition(async () => {
      try {
        setState(await resendVerificationAction());
      } catch {
        setState({ ok: false, message: "Das hat nicht geklappt. Prüfe deine Verbindung und versuch es noch einmal." });
      }
    });
  }

  return (
    <div className="resend">
      <Button size={size} busy={pending} onClick={resend}>
        Erneut senden
      </Button>
      <div className="resend__result" aria-live="polite">
        <FormMessage state={state} />
        <DevLink href={state?.devLink} label="E-Mail-Adresse bestätigen" />
      </div>
    </div>
  );
}
