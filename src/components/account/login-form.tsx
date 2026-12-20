"use client";

import Link from "next/link";
import { useActionState } from "react";

import { loginAction } from "@/app/_actions/auth";
import { Input } from "@/components/ui/field";
import { FormMessage } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { type FormState, initialFormState } from "@/lib/form-state";

import { withNext } from "./logic";
import { PasswordField } from "./password-field";

/** Anmelden mit E-Mail-Adresse oder Benutzername. `next` ist das schon geprüfte Ziel danach. */
export function LoginForm({ next }: { next: string }) {
  const [state, action] = useActionState<FormState<"identifier" | "password">, FormData>(loginAction, initialFormState);
  return (
    <form action={action} className="form" noValidate>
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
