"use client";

import Link from "next/link";

import { loginAction } from "@/app/_actions/auth";
import { Input } from "@/components/ui/field";
import { FormMessage, Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { type FormState, initialFormState } from "@/lib/form-state";
import { useFormAction } from "@/lib/use-form-action";

import { withNext } from "./logic";
import { PasswordField } from "./password-field";

/**
 * Anmelden mit E-Mail-Adresse oder Benutzername. `next` ist das schon geprüfte Ziel danach;
 * `notice` ein Hinweis der Seite über dem Formular (z. B. warum man abgemeldet wurde).
 */
export function LoginForm({ next, notice }: { next: string; notice?: string }) {
  const { state, form } = useFormAction<FormState<"identifier" | "password">>(loginAction, initialFormState);
  return (
    <form {...form} className="form" noValidate>
      {notice ? <Notice>{notice}</Notice> : null}
      <FormMessage state={state} />
      <input type="hidden" name="weiter" value={next} />
      <Input
        label="E-Mail-Adresse oder Benutzername"
        name="identifier"
        type="text"
        // „username“ sagt Passwort-Managern, dass dies der Name zum Passwort ist.
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        inputMode="email"
        enterKeyHint="next"
        required
        maxLength={254}
        defaultValue={state.values?.identifier ?? ""}
        error={state.errors?.identifier}
      />
      <PasswordField label="Passwort" name="password" autoComplete="current-password" enterKeyHint="go" required maxLength={200} error={state.errors?.password} />
      <div className="form__actions">
        <SubmitButton wide>Anmelden</SubmitButton>
      </div>
      <p className="form__note account-links">
        <Link className="link" href="/passwort-vergessen">
          Passwort vergessen
        </Link>
        <span>
          Noch kein Konto?{" "}
          <Link className="link" href={withNext("/registrieren", next)}>
            Konto erstellen
          </Link>
        </span>
      </p>
    </form>
  );
}
