"use client";

import { unstable_rethrow } from "next/navigation";
import { type FormEvent, type RefObject, useActionState, useCallback, useEffect, useRef, useState, useTransition } from "react";
import { requestFormReset } from "react-dom";

import { submitFailureKind, submitFailureMessage, withSubmitFailure } from "./submit-failure";

/**
 * Formulare mit Server Action, die ein Funkloch überstehen.
 *
 * Hängt eine Server Action allein an `useActionState` (oder direkt am `<form>`), landet ein
 * gescheiterter Abruf in der Fehlergrenze: die ganze Seite wird ersetzt, Text und fertige Aufnahme
 * sind fort. Das trifft jeden, der kurz kein Netz hat – und nach jeder neuen Version alle, die
 * gerade schreiben (der Server kennt die Action offener Tabs dann nicht mehr, Antwort 409).
 *
 * Beide Hooks hier lassen das Formular deshalb, wie es vom Server kommt (die Action bleibt am
 * `<form>`: ohne JavaScript und vor der Hydration schickt der Browser es ganz gewöhnlich ab), und
 * übernehmen das Absenden, sobald die Skripte laufen: `onSubmit` hält den Browser an, ruft die
 * Action selbst auf und macht aus einem Fehlschlag eine ruhige Meldung am Formular. Felder,
 * Aufnahme und ein offenes Blatt bleiben stehen. Weiterleitungen (`redirect()` in der Action)
 * reichen sie an Next.js weiter.
 *
 *   const { state, form } = useFormAction(loginAction, initialFormState);
 *   <form {...form} className="form" noValidate> … <SubmitButton>Anmelden</SubmitButton></form>
 *
 * Wer vor dem Absenden selbst prüft, schreibt ein eigenes `onSubmit` und ruft am Ende `submit(event)`.
 * `<SubmitButton>` zeigt weiter von selbst, dass gesendet wird: React setzt den Status des
 * Formulars auch dann, wenn `onSubmit` den Browser anhält und einen Übergang beginnt.
 */

type Submittable = { ok: boolean; message?: string; errors?: Partial<Record<string, string>> };

type SubmitHandler = (event: FormEvent<HTMLFormElement>) => void;

export type FormAction<State> = {
  /** die letzte Antwort – vom Server oder, nach einem Fehlschlag, die Meldung dazu */
  state: State;
  /** true, solange gesendet wird */
  pending: boolean;
  /** true, wenn `state` von einem Absenden stammt, das den Server nicht erreicht hat (die Meldung ist dann unsere) */
  unsent: boolean;
  /** Gehört auf das `<form>`: `<form {...form}>` (Action für den Weg ohne Skript, `onSubmit`, `ref`). */
  form: { ref: RefObject<HTMLFormElement | null>; action: (formData: FormData) => void; onSubmit: SubmitHandler };
  /** Für ein eigenes `onSubmit`: sendet ab (und hält den Browser an). */
  submit: SubmitHandler;
  formRef: RefObject<HTMLFormElement | null>;
};

/** Felder, in die man schreibt – Passwörter zählen nicht als „dein Text“. */
const TEXT_INPUTS = new Set(["text", "email", "url", "search", "tel"]);

/** Steht im Formular etwas Geschriebenes? Dann darf die Meldung sagen, dass es stehen bleibt. */
function hasTypedText(form: HTMLFormElement): boolean {
  return Array.from(form.elements).some((element) => {
    if (element instanceof HTMLTextAreaElement) return element.value.trim() !== "";
    if (element instanceof HTMLInputElement) return TEXT_INPUTS.has(element.type) && !element.readOnly && !element.hidden && element.value.trim() !== "";
    return false;
  });
}

/**
 * Was der Browser abschicken würde: alle Felder und – wie beim gewöhnlichen Absenden – Name und
 * Wert des Knopfes, der gedrückt wurde. (Von Hand angehängt: `new FormData(form, submitter)`
 * kennt Safari erst seit 16.4.)
 */
function collect(event: FormEvent<HTMLFormElement>): FormData {
  const formData = new FormData(event.currentTarget);
  const submitter = (event.nativeEvent as SubmitEvent).submitter;
  if ((submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) && submitter.name !== "") formData.append(submitter.name, submitter.value);
  return formData;
}

/**
 * Setzt den Fokus auf das erste beanstandete Feld, sobald eine Antwort mit Feldfehlern eintrifft.
 * Ein Screenreader liest dann Beschriftung und Fehler (über `aria-describedby`), und am Telefon
 * rollt das Feld ins Bild. Steckt in `useFormAction`; einzeln nur für Formulare ohne diesen Hook.
 */
export function useFocusFirstError(state: { errors?: Partial<Record<string, string>> } | null | undefined, formRef: RefObject<HTMLFormElement | null>): void {
  useEffect(() => {
    if (!state?.errors || !Object.values(state.errors).some(Boolean)) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state, formRef]);
}

/**
 * Für Formulare, deren Action einen Zustand zurückgibt (`FormState`, `ThinkleFormState`): Ersatz
 * für `useActionState(action, initial)`. `action` ist die Server Action selbst, nie eine Hülle
 * darum – nur so trägt das Formular vom Server die Felder, mit denen es ohne Skript funktioniert.
 */
export function useFormAction<State extends Submittable>(action: (previous: State, formData: FormData) => Promise<State>, initial: State): FormAction<State> {
  // Der Weg ohne Skript: Nach einem gewöhnlichen Absenden rendert der Server die Seite mit der Antwort.
  const [serverState, formAction, serverPending] = useActionState(action as (previous: Awaited<State>, formData: FormData) => Promise<State>, initial as Awaited<State>);
  // Der Weg mit Skript: die Antwort auf das letzte eigene Absenden. Sie ist jünger und hat Vorrang.
  const [own, setOwn] = useState<{ state: State; unsent: boolean } | null>(null);
  const [submitting, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const busy = useRef(false);

  const state = own ? own.state : (serverState as State);
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  }, [state]);

  const submit = useCallback<SubmitHandler>(
    (event) => {
      event.preventDefault();
      // Schon unterwegs: ein Formular wird nicht doppelt abgeschickt.
      if (busy.current) return;
      const form = event.currentTarget;
      const formData = collect(event);
      busy.current = true;
      startTransition(async () => {
        try {
          const next = await action(latest.current, formData);
          startTransition(() => {
            setOwn({ state: next, unsent: false });
            // Wie React es nach einer Formular-Action selbst tut: Felder ohne eigenen Zustand nehmen
            // den Stand der Antwort an (`defaultValue` aus `state.values`), Passwortfelder leeren sich.
            requestFormReset(form);
          });
        } catch (error) {
          // Eine Weiterleitung meldet Next.js als abgelehntes Versprechen – sie gehört Next.js.
          unstable_rethrow(error);
          // Alles andere: nichts ist angekommen, nichts wird angefasst. Nur die Meldung ist neu.
          setOwn({ state: withSubmitFailure(latest.current, error, hasTypedText(form)), unsent: true });
        } finally {
          busy.current = false;
        }
      });
    },
    [action],
  );

  useFocusFirstError(state, formRef);

  return { state, pending: submitting || serverPending, unsent: own?.unsent ?? false, form: { ref: formRef, action: formAction, onSubmit: submit }, submit, formRef };
}

export type SubmitAction = {
  /** true, solange gesendet wird */
  pending: boolean;
  /** Meldung nach einem Fehlschlag, sonst `null` */
  failure: string | null;
  /** Gehört auf das `<form>`: `<form {...form}>`. */
  form: { action: (formData: FormData) => Promise<void>; onSubmit: SubmitHandler };
};

/**
 * Für Formulare, die direkt an einer Action ohne Rückgabe hängen (Abmelden, Darstellung,
 * „Auswahl speichern“): dasselbe Abfangen. `onFailure` bekommt die Meldung, z. B. für einen Toast,
 * wenn am Formular selbst kein Platz dafür ist.
 */
export function useSubmitAction(action: (formData: FormData) => Promise<void>, onFailure?: (message: string) => void): SubmitAction {
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const busy = useRef(false);

  const submit = useCallback<SubmitHandler>(
    (event) => {
      event.preventDefault();
      if (busy.current) return;
      const form = event.currentTarget;
      const formData = collect(event);
      busy.current = true;
      startTransition(async () => {
        try {
          await action(formData);
          setFailure(null);
        } catch (error) {
          unstable_rethrow(error);
          const message = submitFailureMessage(submitFailureKind(error), hasTypedText(form));
          setFailure(message);
          onFailure?.(message);
        } finally {
          busy.current = false;
        }
      });
    },
    [action, onFailure],
  );

  return { pending, failure, form: { action, onSubmit: submit } };
}
