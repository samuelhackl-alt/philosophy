"use client";

import { usePathname, useSearchParams } from "next/navigation";
import type { FormEvent, ReactNode } from "react";

type ToggleFormProps = {
  /**
   * Die Action für den Weg ohne Skript, z. B. `resonanceFormAction`: Sie liest `id`, `on` und
   * `weiter`, schaltet um und schickt den Browser zurück auf die Seite (`runToggleForm`).
   */
  action: (formData: FormData) => Promise<void>;
  /** Kennung dessen, was umgeschaltet wird (Beitrag, Konto, Thema) */
  id: string;
  /** der Stand, der nach dem Absenden gelten soll – das Gegenteil dessen, was der Knopf gerade zeigt */
  wanted: boolean;
  /** Anker der Stelle, an der die Seite danach wieder steht, z. B. `beitrag-<id>` */
  anchor?: string;
  /** Mit Skript: `toggle` aus `useToggle` – schaltet sofort um, das Formular wird nicht abgeschickt. */
  onToggle: () => void;
  /** genau ein Knopf mit `type="submit"` */
  children: ReactNode;
};

/**
 * Das Formular um einen Umschalter (Resonanz, Bibliothek, Folgen). Ohne Skript – und bevor die
 * Skripte der Seite laufen – schickt der Browser es ganz gewöhnlich ab: Die Action schaltet um und
 * leitet zurück auf dieselbe Seite, an dieselbe Stelle; Gäste landen bei der Anmeldung. Mit Skript
 * hält `onSubmit` den Browser an, und `useToggle` übernimmt wie bisher (sofort umschalten, im
 * Hintergrund bestätigen, bei einem Fehlschlag zurückspringen und sagen, warum).
 *
 * Das Formular selbst nimmt keinen Platz ein (`.schalter`: `display: contents`) – der Knopf steht
 * im Raster seiner Umgebung, als wäre es nicht da. Es darf in keinem anderen Formular stecken.
 */
export function ToggleForm({ action, id, wanted, anchor, onToggle, children }: ToggleFormProps) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const back = `${pathname}${search ? `?${search}` : ""}${anchor ? `#${anchor}` : ""}`;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onToggle();
  }

  return (
    <form action={action} className="schalter" onSubmit={onSubmit}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="on" value={wanted ? "1" : "0"} />
      <input type="hidden" name="weiter" value={back} />
      {children}
    </form>
  );
}
