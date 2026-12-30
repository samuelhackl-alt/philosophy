import { useId, type ComponentProps, type ReactNode } from "react";

import { cx } from "./cx";
import { Icon } from "./icon";

type FieldText = {
  /** Beschriftung über dem Feld – immer vorhanden, auch wenn sie mit `hideLabel` unsichtbar ist */
  label: ReactNode;
  /** Hinweis unter dem Feld („Mindestens 10 Zeichen.“) */
  help?: ReactNode;
  /** Fehlermeldung zu diesem Feld (z. B. `state.errors?.email`); sagt, was zu tun ist */
  error?: string | null;
  /** zeigt „optional“ neben der Beschriftung */
  optional?: boolean;
  /** Beschriftung nur für Screenreader */
  hideLabel?: boolean;
  /** Klasse für die Hülle (.field) */
  fieldClassName?: string;
};

/** Welche Texte ein Feld beschreiben (für aria-describedby). */
function describedBy(id: string, help: ReactNode, error: string | null | undefined, extra?: string): string | undefined {
  const ids = [extra, help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

/**
 * Die Hülle eines Feldes: Beschriftung, Eingabe, Hinweis, Fehler. <Input>, <Textarea> und
 * <Select> bringen sie schon mit; direkt braucht man <Field> nur für eigene Eingaben.
 * Das Eingabeelement muss dann `id`, `aria-describedby` (`<id>-help`, `<id>-error`) und bei
 * einem Fehler `aria-invalid` selbst setzen.
 */
export function Field({ id, label, help, error, optional, hideLabel, fieldClassName, children }: FieldText & { id: string; children: ReactNode }) {
  return (
    <div className={cx("field", fieldClassName)}>
      <label className={cx("field__label", hideLabel && "visually-hidden")} htmlFor={id}>
        <span>{label}</span>
        {optional ? <span className="field__opt">optional</span> : null}
      </label>
      {children}
      {help ? (
        <p className="field__help" id={`${id}-help`}>
          {help}
        </p>
      ) : null}
      {error ? (
        <p className="field__error" id={`${id}-error`}>
          <Icon name="warnung" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}

type InputProps = FieldText & ComponentProps<"input">;

/** Einzeiliges Feld mit Beschriftung. Alle Angaben eines <input> sind erlaubt (type, name, autoComplete, ref …). */
export function Input({ label, help, error, optional, hideLabel, fieldClassName, id, className, ...rest }: InputProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <Field id={fieldId} label={label} help={help} error={error} optional={optional} hideLabel={hideLabel} fieldClassName={fieldClassName}>
      <input
        {...rest}
        id={fieldId}
        className={cx("input", className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, help, error, rest["aria-describedby"])}
      />
    </Field>
  );
}

type TextareaProps = FieldText & ComponentProps<"textarea">;

/** Mehrzeiliges Feld mit Beschriftung. */
export function Textarea({ label, help, error, optional, hideLabel, fieldClassName, id, className, rows = 4, ...rest }: TextareaProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <Field id={fieldId} label={label} help={help} error={error} optional={optional} hideLabel={hideLabel} fieldClassName={fieldClassName}>
      <textarea
        {...rest}
        id={fieldId}
        rows={rows}
        className={cx("textarea", className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, help, error, rest["aria-describedby"])}
      />
    </Field>
  );
}

type SelectProps = FieldText & ComponentProps<"select">;

/** Auswahlliste mit Beschriftung; die <option>-Elemente kommen als Kinder. */
export function Select({ label, help, error, optional, hideLabel, fieldClassName, id, className, children, ...rest }: SelectProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <Field id={fieldId} label={label} help={help} error={error} optional={optional} hideLabel={hideLabel} fieldClassName={fieldClassName}>
      <span className={cx("select", className)}>
        <select {...rest} id={fieldId} aria-invalid={error ? true : undefined} aria-describedby={describedBy(fieldId, help, error, rest["aria-describedby"])}>
          {children}
        </select>
      </span>
    </Field>
  );
}

type CheckboxProps = Omit<ComponentProps<"input">, "type"> & {
  /** Text neben dem Kästchen; darf Links enthalten */
  label: ReactNode;
  help?: ReactNode;
  error?: string | null;
  /** "radio" für eine Auswahl aus mehreren mit demselben `name` */
  type?: "checkbox" | "radio";
};

/**
 * Kästchen (oder Auswahlpunkt) mit Text. Die ganze Zeile ist die Tippfläche.
 * In einem Formular mit `useFormAction`: `defaultChecked` (aus `state.values`), nicht `checked` – nach jeder
 * Antwort des Servers nimmt das Formular deren Stand an, und ein gesteuertes Häkchen verlöre dabei den Haken.
 */
export function Checkbox({ label, help, error, type = "checkbox", id, className, ...rest }: CheckboxProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className={cx("field", className)}>
      <label className="check">
        <input {...rest} type={type} id={fieldId} aria-invalid={error ? true : undefined} aria-describedby={describedBy(fieldId, help, error, rest["aria-describedby"])} />
        <span className="check__text">
          {label}
          {help ? (
            <span className="check__help" id={`${fieldId}-help`}>
              {help}
            </span>
          ) : null}
        </span>
      </label>
      {error ? (
        <p className="field__error" id={`${fieldId}-error`}>
          <Icon name="warnung" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
