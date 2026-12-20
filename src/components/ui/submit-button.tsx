"use client";

import type { ComponentProps, MouseEvent } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "./button";

type SubmitButtonProps = Omit<ComponentProps<typeof Button>, "type" | "busy"> & {
  /** zusätzlich beschäftigt anzeigen, z. B. während eines Uploads vor dem Absenden */
  busy?: boolean;
};

/**
 * Der Absende-Knopf eines Formulars mit Server Action. Solange die Action läuft, zeigt er den
 * Ring und schluckt weitere Klicks – ein Formular wird so nicht doppelt abgeschickt.
 * Muss innerhalb des <form> stehen. Standard: variant="primary".
 */
export function SubmitButton({ busy = false, variant = "primary", onClick, children, ...rest }: SubmitButtonProps) {
  const { pending } = useFormStatus();
  const working = pending || busy;
  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    if (working) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  }
  return (
    <Button type="submit" variant={variant} busy={working} onClick={handleClick} {...rest}>
      {children}
    </Button>
  );
}
