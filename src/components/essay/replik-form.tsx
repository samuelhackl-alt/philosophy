"use client";

import { startEssayAction } from "@/app/_actions/essays";
import { Button } from "@/components/ui/button";
import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState } from "@/lib/form-state";
import { useFormAction } from "@/lib/use-form-action";

type ReplikFormProps = {
  /** der Essay, auf den geantwortet wird */
  postId: string;
  /** true für Gäste: der Knopf öffnet die Einladung zum Konto */
  guest?: boolean;
};

/**
 * „Replik schreiben“: legt einen Essay-Entwurf an, der auf diesen Essay antwortet, und öffnet
 * den Editor. Scheitert das, steht der Grund unter dem Knopf.
 */
export function ReplikForm({ postId, guest = false }: ReplikFormProps) {
  const { state, form } = useFormAction(startEssayAction, initialFormState);
  const askLogin = useLoginPrompt();

  if (guest) {
    return (
      <div className="replik">
        <Button variant="primary" icon="essay" onClick={() => askLogin("Um eine Replik zu schreiben, brauchst du ein Konto.")}>
          Replik schreiben
        </Button>
      </div>
    );
  }
  return (
    <form {...form} className="replik">
      <input type="hidden" name="replyToId" value={postId} />
      <SubmitButton icon="essay">Replik schreiben</SubmitButton>
      <p className="replik__msg" role="status" aria-live="polite">
        {!state.ok && state.message ? state.message : null}
      </p>
    </form>
  );
}
