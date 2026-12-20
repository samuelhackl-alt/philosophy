"use client";

import { useId, useState, type ComponentProps, type ReactNode } from "react";

import { cx } from "@/components/ui/cx";
import { Field } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";

type PasswordFieldProps = Omit<ComponentProps<"input">, "type"> & {
  label: ReactNode;
  help?: ReactNode;
  error?: string | null;
  /** "current-password" beim Anmelden und Bestätigen, "new-password" beim Festlegen */
  autoComplete: "current-password" | "new-password";
};

/**
 * Passwortfeld mit „Anzeigen / Verbergen“. Der Umschalter ist ein eigener Knopf im Feld
 * (44 px Tippfläche); der Text des Felds bleibt beim Umschalten erhalten.
 */
export function PasswordField({ label, help, error, id, className, ...rest }: PasswordFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const [visible, setVisible] = useState(false);
  const described = [help ? `${fieldId}-help` : null, error ? `${fieldId}-error` : null].filter(Boolean).join(" ");
  return (
    <Field id={fieldId} label={label} help={help} error={error}>
      <div className="pwfield">
        <input
          {...rest}
          id={fieldId}
          type={visible ? "text" : "password"}
          className={cx("input", className)}
          // Kein Großschreiben, keine Korrektur – auch wenn das Passwort gerade sichtbar ist.
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={described || undefined}
        />
        <button type="button" className="pwfield__toggle" aria-pressed={visible} aria-controls={fieldId} onClick={() => setVisible((now) => !now)}>
          <Icon name={visible ? "verborgen" : "sichtbar"} />
          <span className="visually-hidden">Passwort anzeigen</span>
        </button>
      </div>
    </Field>
  );
}
