"use client";

import { useId, useState, type ReactNode } from "react";

import type { AdminResult } from "@/app/admin/actions";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Textarea } from "@/components/ui/field";
import type { IconName } from "@/components/ui/icon";
import { Notice } from "@/components/ui/notice";
import { useToast } from "@/components/ui/toast";

type ConfirmButtonProps = {
  /** Beschriftung des Knopfes auf der Seite */
  label: string;
  /** Zusatz nur für Screenreader, damit gleichnamige Knöpfe unterscheidbar sind („… von Helene Brandt“) */
  context?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  /** Überschrift der Rückfrage („Konto sperren?“) */
  title: string;
  /** Was der Schritt bewirkt – in ganzen Sätzen */
  children: ReactNode;
  /** Beschriftung des bestätigenden Knopfes; Standard: wie `label` */
  confirmLabel?: string;
  /** Der bestätigende Knopf in Warnfarbe (für Schritte mit Folgen für andere) */
  danger?: boolean;
  /** Zusätzliches Feld in der Rückfrage: Begründung (Text) oder ein Häkchen */
  reason?: { label: string; help?: string; placeholder?: string };
  option?: { label: string; help?: string };
  /** Die Server Action (mit `.bind` an ihr Ziel gebunden). */
  action: (input: { reason?: string; all?: boolean }) => Promise<AdminResult>;
  /** Ergebnis nicht als kurze Meldung zeigen, sondern der aufrufenden Komponente geben */
  onResult?: (result: AdminResult) => void;
};

const OFFLINE = "Das hat gerade nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.";

/**
 * Ein Knopf, der vor einem folgenreichen Schritt nachfragt. Die Rückfrage sagt, was passiert;
 * erst der Knopf darin ruft die Server Action. Geht etwas schief, steht der Grund in der
 * Rückfrage; gelingt es, schließt sie sich und eine kurze Meldung bestätigt den Schritt.
 */
export function ConfirmButton({ label, context, variant = "secondary", size = "s", icon, title, children, confirmLabel, danger = false, reason, option, action, onResult }: ConfirmButtonProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reasonText, setReasonText] = useState("");
  const [checked, setChecked] = useState(false);
  const formId = useId();
  const toast = useToast();

  function close() {
    if (busy) return;
    setOpen(false);
    setError(null);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    let result: AdminResult;
    try {
      result = await action({ reason: reason ? reasonText : undefined, all: option ? checked : undefined });
    } catch {
      result = { ok: false, error: OFFLINE };
    }
    setBusy(false);
    if (!result.ok && !onResult) {
      setError(result.error);
      return;
    }
    setOpen(false);
    setReasonText("");
    setChecked(false);
    if (onResult) onResult(result);
    else if (result.ok) toast(result.message, { tone: "success" });
  }

  return (
    <>
      <Button variant={variant} size={size} icon={icon} onClick={() => setOpen(true)}>
        {label}
        {context ? <span className="visually-hidden"> {context}</span> : null}
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title={title}
        footer={
          <>
            <Button variant="quiet" onClick={close}>
              Abbrechen
            </Button>
            <Button type="submit" form={formId} variant={danger ? "danger" : "primary"} busy={busy}>
              {confirmLabel ?? label}
            </Button>
          </>
        }
      >
        <form id={formId} className="modconfirm" onSubmit={submit}>
          <div className="modconfirm__text">{children}</div>
          {reason ? (
            <Textarea
              label={reason.label}
              help={reason.help}
              placeholder={reason.placeholder}
              optional
              rows={3}
              maxLength={300}
              value={reasonText}
              onChange={(event) => setReasonText(event.target.value)}
            />
          ) : null}
          {option ? (
            <Checkbox label={option.label} help={option.help} checked={checked} onChange={(event) => setChecked(event.target.checked)} />
          ) : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
        </form>
      </Dialog>
    </>
  );
}
