"use client";

import { useActionState } from "react";

import { startEssayAction } from "@/app/_actions/essays";
import type { ButtonSize, ButtonVariant } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState } from "@/lib/form-state";

type StartEssayFormProps = { variant?: ButtonVariant; size?: ButtonSize; className?: string };

/**
 * „Neuen Essay beginnen“: legt einen leeren Entwurf an und öffnet den Editor. Erst dieser
 * Schritt erzeugt etwas – das bloße Öffnen einer Seite nie. Ohne JavaScript ist es ein
 * gewöhnliches Formular.
 */
export function StartEssayForm({ variant = "primary", size, className }: StartEssayFormProps) {
  const [state, action] = useActionState(startEssayAction, initialFormState);
  return (
    <form className={className ? `startessay ${className}` : "startessay"} action={action}>
      <SubmitButton variant={variant} size={size} icon="essay">
        Neuen Essay beginnen
      </SubmitButton>
      <p className="startessay__msg" role="status">
        {!state.ok && state.message ? state.message : null}
      </p>
    </form>
  );
}
