"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { checkUsernameAction, registerAction, suggestUsernameAction } from "@/app/_actions/auth";
import { cx } from "@/components/ui/cx";
import { Checkbox, Field, Input } from "@/components/ui/field";
import { FormMessage } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { limits } from "@/config/site";
import { type FormState, initialFormState } from "@/lib/form-state";
import { useFormAction } from "@/lib/use-form-action";

import { tidyUsername, withNext } from "./logic";
import { PasswordField } from "./password-field";

type RegisterField = "displayName" | "username" | "email" | "password" | "consent";
type Availability = { state: "idle" | "checking" | "free" | "taken"; message: string };

const DEBOUNCE_MS = 350;
const IDLE: Availability = { state: "idle", message: "" };

/**
 * Konto erstellen. Der Benutzername wird aus dem Anzeigenamen vorgeschlagen, bis man ihn selbst
 * ändert; ob er frei ist, wird beim Tippen (mit kurzer Pause) geprüft und höflich angesagt.
 */
export function RegisterForm({ next }: { next: string }) {
  const { state, form } = useFormAction<FormState<RegisterField>>(registerAction, initialFormState);
  // Ohne JavaScript kommt die Seite nach einem Fehler neu vom Server: die Namen stehen dann in der
  // Antwort der Action und füllen die Felder wieder (das Passwort nie).
  const [displayName, setDisplayName] = useState(state.values?.displayName ?? "");
  const [username, setUsername] = useState(state.values?.username ?? "");
  const [availability, setAvailability] = useState<Availability>(IDLE);
  /** Hat das Mitglied den Benutzernamen selbst angefasst? Dann schlagen wir nichts mehr vor. */
  const edited = useRef(Boolean(state.values?.username));
  /** Die Antwort, deren Fehler am Benutzernamen durch Weitertippen überholt ist. */
  const [outdated, setOutdated] = useState<FormState<RegisterField> | null>(null);
  /** Laufende Nummer der Anfragen: nur die jüngste Antwort zählt. */
  const request = useRef(0);

  // Vorschlag aus dem Anzeigenamen (bringt gleich einen freien Namen mit).
  useEffect(() => {
    if (edited.current) return;
    const name = displayName.trim();
    if (name.length < 2) return;
    const id = ++request.current;
    const timer = setTimeout(async () => {
      const suggestion = await suggestUsernameAction(name).catch(() => "");
      if (id !== request.current || edited.current || suggestion === "") return;
      setUsername(suggestion);
      setAvailability({ state: "free", message: "Dieser Benutzername ist frei." });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [displayName]);

  function onUsernameChange(value: string) {
    edited.current = true;
    // Der Fehler des Servers galt dem alten Namen; ab jetzt spricht wieder die Prüfung beim Tippen.
    setOutdated(state);
    const tidy = tidyUsername(value);
    setUsername(tidy);
    const id = ++request.current;
    if (tidy === "") {
      setAvailability(IDLE);
      return;
    }
    setAvailability({ state: "checking", message: "" });
    setTimeout(async () => {
      if (id !== request.current) return;
      const result = await checkUsernameAction(tidy).catch(() => null);
      if (id !== request.current) return;
      if (!result || result.message === "") setAvailability(IDLE);
      else setAvailability({ state: result.available ? "free" : "taken", message: result.message });
    }, DEBOUNCE_MS);
  }

  // Zum Benutzernamen spricht immer nur einer: der Fehler des Servers – oder, sobald weitergetippt
  // wird, die Prüfung beim Tippen. Sonst stünde derselbe Satz zweimal da und würde doppelt vorgelesen.
  const usernameError = outdated === state ? undefined : state.errors?.username;
  const statusId = "register-username-status";
  const statusText = usernameError ? "" : availability.state === "checking" ? "Wird geprüft …" : availability.message;

  return (
    <form {...form} className="form" noValidate>
      <FormMessage state={state} />
      <Input
        label="Anzeigename"
        name="displayName"
        autoComplete="name"
        autoCapitalize="words"
        enterKeyHint="next"
        required
        maxLength={limits.displayNameChars}
        value={displayName}
        onChange={(event) => setDisplayName(event.target.value)}
        help="So erscheinst du über deinen Gedanken, zum Beispiel mit Vor- und Nachname."
        error={state.errors?.displayName}
      />
      <Field id="register-username" label="Benutzername" help={`${limits.usernameMin} bis ${limits.usernameMax} Zeichen: Kleinbuchstaben, Ziffern und Unterstrich.`} error={usernameError}>
        <div className="userfield">
          <span className="userfield__at" aria-hidden="true">
            @
          </span>
          <input
            id="register-username"
            className="input"
            name="username"
            // Bewusst nicht „username“: der Name zum Passwort ist beim Erstellen die E-Mail-Adresse.
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            required
            maxLength={limits.usernameMax}
            value={username}
            onChange={(event) => onUsernameChange(event.target.value)}
            aria-invalid={usernameError ? true : undefined}
            aria-describedby={cx(statusId, "register-username-help", usernameError && "register-username-error")}
          />
        </div>
        {/* Bleibt immer im Dokument, damit die Änderung vorgelesen wird. */}
        <p id={statusId} className={cx("userfield__status", `userfield__status--${availability.state}`)} role="status" aria-live="polite">
          {statusText}
        </p>
      </Field>
      <Input
        label="E-Mail-Adresse"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="next"
        required
        maxLength={254}
        defaultValue={state.values?.email ?? ""}
        help="Nur für die Anmeldung und für Nachrichten zu deinem Konto. Sie wird nicht angezeigt."
        error={state.errors?.email}
      />
      <PasswordField
        label="Passwort"
        name="password"
        autoComplete="new-password"
        enterKeyHint="done"
        required
        minLength={limits.passwordMin}
        maxLength={limits.passwordMax}
        help={`Mindestens ${limits.passwordMin} Zeichen. Nicht dein Name, nicht deine E-Mail-Adresse und nichts, das leicht zu erraten ist.`}
        error={state.errors?.password}
      />
      {/* Falle für automatische Programme: für Menschen unsichtbar, nicht per Tastatur erreichbar, wird nicht vorgelesen. */}
      <div className="hp" aria-hidden="true">
        <label htmlFor="register-homepage">Homepage (bitte leer lassen)</label>
        <input id="register-homepage" type="text" name="homepage" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>
      {/* Ohne eigenen Zustand: Nach jeder Antwort nimmt das Formular deren Stand an – das Häkchen steht dann in
          `state.values` (auch ohne Skript). Ein von React gesteuertes Häkchen ginge dabei verloren. */}
      <Checkbox
        name="consent"
        required
        defaultChecked={state.values?.consent === "on"}
        label="Ich bin mit den Richtlinien und der Datenschutzerklärung einverstanden."
        error={state.errors?.consent}
      />
      {/* Die beiden Texte zum Nachlesen stehen in einer eigenen Zeile: so schaltet der ganze Satz das
          Kästchen, und jeder Link ist am Telefon 44 px hoch (im Satz wären es 20 px). */}
      <p className="form__note consent-links">
        <Link className="link" href="/richtlinien" target="_blank" rel="noopener">
          Richtlinien
        </Link>
        <Link className="link" href="/datenschutz" target="_blank" rel="noopener">
          Datenschutzerklärung
        </Link>
      </p>
      <div className="form__actions">
        <SubmitButton wide>Konto erstellen</SubmitButton>
      </div>
      <p className="form__note account-links">
        <span>
          Schon dabei?{" "}
          <Link className="link" href={withNext("/anmelden", next)}>
            Anmelden
          </Link>
        </span>
      </p>
    </form>
  );
}
