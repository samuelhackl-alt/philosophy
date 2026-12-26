"use client";

import Link from "next/link";

import { type MailFormState, requestPasswordResetAction, resetPasswordAction, verifyEmailAction } from "@/app/_actions/auth";
import { LinkButton } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { FormMessage, Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { limits } from "@/config/site";
import { type FormState, initialFormState } from "@/lib/form-state";
import { useFormAction } from "@/lib/use-form-action";

import { DevLink } from "./dev-link";
import { PasswordField } from "./password-field";

/** Passwort vergessen: die Antwort ist immer dieselbe, egal ob es das Konto gibt. */
export function ForgotPasswordForm() {
  const { state, form } = useFormAction<MailFormState<"email">>(requestPasswordResetAction, initialFormState);
  if (state.ok) {
    return (
      <div className="form">
        <FormMessage state={state} />
        <DevLink href={state.devLink} label="Neues Passwort festlegen" />
        <p className="form__note">Nichts angekommen? Sieh im Spam-Ordner nach oder prüfe, ob du dich mit einer anderen Adresse angemeldet hast.</p>
        <div className="form__actions">
          <LinkButton href="/anmelden">Zur Anmeldung</LinkButton>
        </div>
      </div>
    );
  }
  return (
    <form {...form} className="form" noValidate>
      <FormMessage state={state} />
      <Input
        label="E-Mail-Adresse"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="send"
        required
        maxLength={254}
        defaultValue={state.values?.email ?? ""}
        error={state.errors?.email}
      />
      <div className="form__actions">
        <SubmitButton wide>Link schicken</SubmitButton>
      </div>
      <p className="form__note account-links">
        <Link className="link" href="/anmelden">
          Zurück zur Anmeldung
        </Link>
      </p>
    </form>
  );
}

/** Neues Passwort festlegen. Ist der Link ungültig oder abgelaufen, führt der Weg zu einem neuen. */
export function ResetPasswordForm({ token }: { token: string }) {
  const { state, form } = useFormAction<FormState<"password" | "token">>(resetPasswordAction, initialFormState);
  // Mit diesem Link geht es nicht weiter (ungültig, abgelaufen, schon benutzt): die Action meldet das am Feld `token`.
  const linkFailed = !state.ok && Boolean(state.errors?.token);
  if (linkFailed) {
    return (
      <div className="form">
        <FormMessage state={state} />
        <div className="form__actions">
          <LinkButton href="/passwort-vergessen" variant="primary">
            Neuen Link anfordern
          </LinkButton>
          <LinkButton href="/anmelden" variant="quiet">
            Zur Anmeldung
          </LinkButton>
        </div>
      </div>
    );
  }
  return (
    <form {...form} className="form" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="token" value={token} />
      <PasswordField
        label="Neues Passwort"
        name="password"
        autoComplete="new-password"
        enterKeyHint="done"
        required
        minLength={limits.passwordMin}
        maxLength={limits.passwordMax}
        help={`Mindestens ${limits.passwordMin} Zeichen und nichts, das leicht zu erraten ist.`}
        error={state.errors?.password}
      />
      <div className="form__actions">
        <SubmitButton wide>Passwort speichern und anmelden</SubmitButton>
      </div>
      <p className="form__note">Danach bist du angemeldet. Alle anderen Geräte werden abgemeldet.</p>
    </form>
  );
}

/** Was fehlt, damit sich die Adresse bestätigen lässt: anmelden oder das Konto wechseln. */
export type VerifyAccountHint = "login" | "switch";

/**
 * E-Mail-Adresse bestätigen – erst nach einem Klick auf den Knopf. Programme, die E-Mails auf
 * Schadlinks prüfen, öffnen jeden Link; so verbrauchen sie den Link nicht.
 *
 * Bestätigen kann nur, wer mit dem Konto angemeldet ist, zu dem der Link gehört. `hint` sagt
 * schon beim Öffnen, was dafür fehlt; die Action prüft es beim Absenden noch einmal. Der Link
 * bleibt dabei gültig.
 */
export function VerifyEmailForm({ token, signedIn, hint }: { token: string; signedIn: boolean; hint?: VerifyAccountHint }) {
  const { state, form, unsent } = useFormAction<FormState<"account">>(verifyEmailAction, initialFormState);
  if (state.ok) {
    return (
      <div className="form">
        <FormMessage state={state} />
        <div className="form__actions">
          <LinkButton href="/" variant="primary">
            Zum Denkraum
          </LinkButton>
        </div>
      </div>
    );
  }
  const account = state.errors?.account === "login" || state.errors?.account === "switch" ? state.errors.account : hint;
  if (account === "login") {
    return (
      <div className="form">
        <Notice>Zum Bestätigen musst du mit dem Konto angemeldet sein, zu dem diese Adresse gehört. Melde dich an – danach kommst du hierher zurück.</Notice>
        <div className="form__actions">
          <LinkButton href={`/anmelden?weiter=${encodeURIComponent(`/email-bestaetigen/${token}`)}`} variant="primary">
            Anmelden
          </LinkButton>
        </div>
      </div>
    );
  }
  if (account === "switch") {
    return (
      <div className="form">
        <Notice>
          Du bist gerade mit einem anderen Konto angemeldet als dem, zu dem diese Adresse gehört. Melde dich ab und mit dem richtigen Konto an; öffne dann den Link aus der
          E-Mail noch einmal.
        </Notice>
        <div className="form__actions">
          <LinkButton href="/" variant="quiet">
            Zum Denkraum
          </LinkButton>
        </div>
      </div>
    );
  }
  // Eine Meldung des Servers heißt hier: mit diesem Link geht es nicht weiter. Kam das Absenden gar
  // nicht an, bleibt der Knopf stehen – der Link ist dann so gültig wie zuvor.
  if (state.message && !unsent) {
    return (
      <div className="form">
        <Notice tone="error">Dieser Link ist abgelaufen oder wurde schon benutzt.</Notice>
        <p className="form__note">
          {signedIn
            ? "In den Einstellungen kannst du dir einen neuen Link schicken lassen."
            : "Melde dich an – in den Einstellungen kannst du dir dann einen neuen Link schicken lassen."}
        </p>
        <div className="form__actions">
          <LinkButton href={signedIn ? "/einstellungen#konto" : "/anmelden?weiter=%2Feinstellungen%23konto"} variant="primary">
            {signedIn ? "Zu den Einstellungen" : "Anmelden"}
          </LinkButton>
        </div>
      </div>
    );
  }
  return (
    <form {...form} className="form">
      <FormMessage state={state} />
      <input type="hidden" name="token" value={token} />
      <div className="form__actions">
        <SubmitButton wide>E-Mail-Adresse bestätigen</SubmitButton>
      </div>
    </form>
  );
}
