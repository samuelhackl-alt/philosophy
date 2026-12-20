"use client";

import { useActionState, useId, useState } from "react";

import { reportAction, type ReportField } from "@/app/_actions/reports";
import { Button, buttonClass, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { Checkbox, Textarea } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { MenuButton } from "@/components/ui/menu";
import { FormMessage, Notice } from "@/components/ui/notice";
import { limits, REPORT_REASONS, reportReasonLabels } from "@/config/site";
import type { FormState } from "@/lib/form-state";
import { countChars } from "@/lib/text";

export type ReportTarget = "post" | "user";

const LOGIN_REASON = "Um etwas zu melden, brauchst du ein Konto.";
const INITIAL: FormState<ReportField> = { ok: false };

type ReportDialogProps = {
  open: boolean;
  onClose: () => void;
  targetType: ReportTarget;
  targetId: string;
  /** Wen oder was die Meldung betrifft, z. B. „Thinkle von Helene Brandt“ – steht im Dialog */
  subject?: string;
};

/**
 * Der Dialog „Melden“: Grund wählen, bei Bedarf erläutern, absenden. Die Bestätigung erscheint
 * im selben Fenster. Der Inhalt lebt nur, solange der Dialog offen ist – beim nächsten Öffnen
 * ist das Formular wieder leer.
 */
export function ReportDialog({ open, onClose, targetType, targetId, subject }: ReportDialogProps) {
  const formId = useId();
  // Das Formular meldet seinen Stand nach oben, weil die Knöpfe im Fuß des Blatts stehen.
  const [status, setStatus] = useState<{ pending: boolean; done: boolean }>({ pending: false, done: false });
  const [seenOpen, setSeenOpen] = useState(open);
  if (seenOpen !== open) {
    setSeenOpen(open);
    if (open) setStatus({ pending: false, done: false });
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={targetType === "user" ? "Profil melden" : "Beitrag melden"}
      size="s"
      className="report"
      footer={
        status.done ? (
          <Button variant="primary" onClick={onClose}>
            Schließen
          </Button>
        ) : (
          <>
            <Button variant="quiet" onClick={onClose}>
              Abbrechen
            </Button>
            <Button type="submit" form={formId} variant="primary" busy={status.pending}>
              Meldung absenden
            </Button>
          </>
        )
      }
    >
      <ReportForm formId={formId} targetType={targetType} targetId={targetId} subject={subject} onStatus={setStatus} />
    </Sheet>
  );
}

type ReportFormProps = Pick<ReportDialogProps, "targetType" | "targetId" | "subject"> & {
  formId: string;
  onStatus: (status: { pending: boolean; done: boolean }) => void;
};

function ReportForm({ formId, targetType, targetId, subject, onStatus }: ReportFormProps) {
  const [state, formAction, pending] = useActionState(reportAction, INITIAL);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const groupId = useId();

  // Stand an den Dialog melden (Knöpfe im Fuß).
  const [reported, setReported] = useState({ pending: false, done: false });
  if (reported.pending !== pending || reported.done !== state.ok) {
    const next = { pending, done: state.ok };
    setReported(next);
    onStatus(next);
  }

  if (state.ok) {
    return (
      <div className="report__done" tabIndex={-1}>
        <Notice tone="success">{state.message}</Notice>
        <p className="sheet__text">
          Ein Mensch aus der Moderation sieht sich die Meldung an. Bis dahin bleibt {targetType === "user" ? "das Profil" : "der Beitrag"} sichtbar – eine Meldung allein blendet nichts aus.
        </p>
      </div>
    );
  }

  const needsDetails = reason === "sonstiges";
  const used = countChars(details);
  const reasonError = localError ?? state.errors?.reason ?? null;

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (pending) {
      event.preventDefault();
      return;
    }
    if (!reason) {
      event.preventDefault();
      setLocalError("Wähle einen Grund für die Meldung.");
      document.getElementById(`${groupId}-0`)?.focus();
    }
  }

  return (
    <form id={formId} className="form report__form" action={formAction} onSubmit={onSubmit} noValidate={false}>
      <input type="hidden" name="targetType" value={targetType} />
      <input type="hidden" name="targetId" value={targetId} />
      <p className="sheet__text">
        {subject ? <b className="report__subject">{subject}. </b> : null}
        Sag der Moderation, was nicht stimmt. Die gemeldete Person erfährt nicht, von wem die Meldung kommt.
      </p>
      <FormMessage state={state} />
      <fieldset className="report__reasons" aria-describedby={reasonError ? `${groupId}-error` : undefined}>
        <legend className="field__label">Grund</legend>
        {REPORT_REASONS.map((value, index) => (
          <Checkbox
            key={value}
            type="radio"
            id={`${groupId}-${index}`}
            name="reason"
            value={value}
            label={reportReasonLabels[value]}
            checked={reason === value}
            onChange={() => {
              setReason(value);
              setLocalError(null);
            }}
            required
          />
        ))}
        {reasonError ? (
          <p className="field__error" id={`${groupId}-error`} role="alert">
            <Icon name="warnung" />
            <span>{reasonError}</span>
          </p>
        ) : null}
      </fieldset>
      <Textarea
        label="Erläuterung"
        name="details"
        rows={3}
        value={details}
        onChange={(event) => setDetails(event.target.value)}
        maxLength={limits.reportDetailsChars}
        optional={!needsDetails}
        required={needsDetails}
        error={state.errors?.details ?? null}
        help={
          <>
            {needsDetails ? "Beschreib in ein, zwei Sätzen, worum es geht." : "Hilft der Moderation, den Fall schneller einzuordnen."}
            {used > limits.reportDetailsChars - 200 ? <span className="num"> Noch {limits.reportDetailsChars - used} Zeichen.</span> : null}
          </>
        }
      />
    </form>
  );
}

type ReportButtonProps = {
  /** "post" für Beiträge, "user" für Profile */
  targetType: ReportTarget;
  /** Kennung des Beitrags oder des Mitglieds */
  targetId: string;
  /** true für Gäste: ein Tipp öffnet die Einladung zum Konto */
  guest?: boolean;
  /** Wen oder was die Meldung betrifft („Profil von Helene Brandt“) – steht im Dialog */
  subject?: string;
  /** "menu" = Eintrag in einem <Menu> · "button" = eigener Knopf (Standard) */
  as?: "button" | "menu";
  /** nur für as="button" */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Beschriftung; Standard „Melden“ */
  children?: React.ReactNode;
  className?: string;
};

/**
 * „Melden“ für einen Beitrag oder ein Profil: öffnet den Dialog mit den Gründen. Gäste
 * bekommen die Einladung zum Konto.
 *
 *   <ReportButton targetType="user" targetId={profile.id} subject={`Profil von ${profile.displayName}`} guest={!viewer} />
 *   <Menu …><ReportButton as="menu" targetType="post" targetId={post.id} /></Menu>
 */
export function ReportButton({ targetType, targetId, guest = false, subject, as = "button", variant = "quiet", size = "m", children = "Melden", className }: ReportButtonProps) {
  const [open, setOpen] = useState(false);
  const askLogin = useLoginPrompt();

  function start() {
    if (guest) askLogin(LOGIN_REASON);
    else setOpen(true);
  }

  return (
    <>
      {as === "menu" ? (
        <MenuButton icon="melden" onClick={start}>
          {children}
        </MenuButton>
      ) : (
        <button type="button" className={buttonClass({ variant, size }, className)} onClick={start}>
          <Icon name="melden" />
          {children}
        </button>
      )}
      <ReportDialog open={open} onClose={() => setOpen(false)} targetType={targetType} targetId={targetId} subject={subject} />
    </>
  );
}
