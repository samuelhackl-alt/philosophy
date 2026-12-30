"use client";

import { useEffect, useRef, useState, useTransition } from "react";

import { changePasswordAction, deleteAccountAction, revokeOtherSessionsAction, revokeSessionAction } from "@/app/_actions/settings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormMessage, Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { limits } from "@/config/site";
import type { ActionResult } from "@/lib/action-result";
import { type FormState, initialFormState } from "@/lib/form-state";
import { actionFailureMessage } from "@/lib/submit-failure";
import { useFormAction } from "@/lib/use-form-action";

import { PasswordField } from "./password-field";

/** Passwort ändern. Nach dem Speichern sind beide Felder wieder leer. */
export function ChangePasswordForm({ username }: { username: string }) {
  const { state, form } = useFormAction<FormState<"current" | "password">>(changePasswordAction, initialFormState);
  return (
    <form {...form} className="form" noValidate>
      {/* Für Passwort-Manager: zu welchem Konto das neue Passwort gehört. */}
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      <PasswordField label="Aktuelles Passwort" name="current" autoComplete="current-password" required maxLength={limits.passwordMax} error={state.errors?.current} />
      <PasswordField
        label="Neues Passwort"
        name="password"
        autoComplete="new-password"
        required
        minLength={limits.passwordMin}
        maxLength={limits.passwordMax}
        help={`Mindestens ${limits.passwordMin} Zeichen und nichts, das leicht zu erraten ist. Alle anderen Geräte werden danach abgemeldet.`}
        error={state.errors?.password}
      />
      <div className="form__actions">
        <SubmitButton variant="secondary">Passwort ändern</SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export type SessionItem = {
  id: string;
  /** „Safari auf iPhone“ */
  device: string;
  /** fertige Texte vom Server, damit Server und Browser dasselbe zeigen */
  lastUsed: string;
  lastUsedIso: string;
  lastUsedExact: string;
  since: string;
  current: boolean;
};

const FAILED = "Das hat nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.";

/** Die Geräte, auf denen das Mitglied angemeldet ist; jedes lässt sich einzeln abmelden. */
export function SessionList({ sessions }: { sessions: SessionItem[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [, startTransition] = useTransition();
  const others = sessions.filter((session) => !session.current).length;

  function run(key: string, task: () => Promise<ActionResult>, done: string) {
    if (busy) return;
    setBusy(key);
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await task();
        setMessage(result.ok ? { tone: "success", text: done } : { tone: "error", text: result.error });
      } catch (error) {
        setMessage({ tone: "error", text: actionFailureMessage(error, FAILED) });
      } finally {
        setBusy(null);
      }
    });
  }

  return (
    <div className="sessions">
      <ul className="sessions__list">
        {sessions.map((session) => (
          <li key={session.id} className="sessions__item">
            <div className="sessions__text">
              <p className="sessions__device">
                {session.device}
                {session.current ? <Badge>Dieses Gerät</Badge> : null}
              </p>
              <p className="sessions__meta">
                Zuletzt benutzt{" "}
                <time dateTime={session.lastUsedIso} title={session.lastUsedExact}>
                  {session.lastUsed}
                </time>{" "}
                · angemeldet seit {session.since}
              </p>
            </div>
            {session.current ? null : (
              <Button
                size="s"
                busy={busy === session.id}
                aria-label={`${session.device} abmelden, zuletzt benutzt ${session.lastUsed}`}
                onClick={() => run(session.id, () => revokeSessionAction(session.id), `${session.device} ist abgemeldet.`)}
              >
                Abmelden
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others > 0 ? (
        <div className="form__actions">
          <Button busy={busy === "alle"} onClick={() => run("alle", revokeOtherSessionsAction, "Alle anderen Geräte sind abgemeldet.")}>
            Alle anderen Geräte abmelden
          </Button>
        </div>
      ) : (
        <p className="form__note">Du bist nur auf diesem Gerät angemeldet.</p>
      )}
      <div aria-live="polite">{message ? <Notice tone={message.tone}>{message.text}</Notice> : null}</div>
    </div>
  );
}

/** Konto löschen: erst die Rückfrage im Dialog, dort das Passwort, dann endgültig. */
export function DeleteAccount({ username }: { username: string }) {
  const [open, setOpen] = useState(false);
  const { state, form } = useFormAction<FormState<"password">>(deleteAccountAction, initialFormState);
  const password = useRef<HTMLInputElement>(null);

  // Nach einem falschen Passwort zurück ins Feld.
  useEffect(() => {
    if (open && state.errors?.password) password.current?.focus();
  }, [open, state]);

  return (
    <>
      <Button onClick={() => setOpen(true)}>Konto löschen …</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Konto endgültig löschen?" initialFocus={password}>
        <form {...form} className="form" noValidate>
          <p className="form__note">Das lässt sich nicht rückgängig machen. Gib zur Bestätigung dein Passwort ein.</p>
          <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
          <PasswordField ref={password} label="Passwort" name="password" autoComplete="current-password" required maxLength={limits.passwordMax} error={state.errors?.password} />
          <FormMessage state={state} />
          <div className="form__actions form__actions--end">
            <Button variant="quiet" onClick={() => setOpen(false)}>
              Abbrechen
            </Button>
            <SubmitButton variant="danger">Konto endgültig löschen</SubmitButton>
          </div>
        </form>
      </Dialog>
    </>
  );
}
