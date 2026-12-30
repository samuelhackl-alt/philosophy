"use client";

import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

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
import { useFormAction } from "@/lib/use-form-action";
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
 * im selben Fenster. Nach dem Schließen beginnt das Formular wieder leer: der Inhalt wird beim
 * Schließen ausgetauscht (nicht beim Öffnen – das Fenster soll nie schon geöffnet entstehen).
 */
export function ReportDialog(props: ReportDialogProps) {
  const [round, setRound] = useState(0);
  const [seenOpen, setSeenOpen] = useState(props.open);
  if (seenOpen !== props.open) {
    setSeenOpen(props.open);
    if (!props.open) setRound((value) => value + 1);
  }
  return <ReportSheet key={round} {...props} />;
}

function ReportSheet({ open, onClose, targetType, targetId, subject }: ReportDialogProps) {
  const { state, pending, form, submit } = useFormAction(reportAction, INITIAL);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [reasonMissing, setReasonMissing] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const formId = useId();
  const groupId = useId();
  const detailsId = useId();

  const needsDetails = reason === "sonstiges";
  const used = countChars(details);
  const reasonError = reasonMissing ?? state.errors?.reason ?? null;
  const what = targetType === "user" ? "das Profil" : "der Beitrag";

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (pending) {
      event.preventDefault();
      return;
    }
    if (!reason) {
      event.preventDefault();
      setReasonMissing("Wähle einen Grund für die Meldung.");
      document.getElementById(`${groupId}-0`)?.focus();
      return;
    }
    if (needsDetails && details.trim() === "") {
      event.preventDefault();
      setDetailsError("Beschreib kurz, worum es geht – bei „Etwas anderes“ braucht die Moderation deine Erläuterung.");
      document.getElementById(detailsId)?.focus();
      return;
    }
    submit(event);
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={targetType === "user" ? "Profil melden" : "Beitrag melden"}
      size="s"
      className="report"
      footer={
        state.ok ? (
          // bekommt den Fokus, sobald die Bestätigung erscheint
          <Button variant="primary" onClick={onClose} autoFocus>
            Fertig
          </Button>
        ) : (
          <>
            <Button variant="quiet" onClick={onClose}>
              Abbrechen
            </Button>
            <Button type="submit" form={formId} variant="primary" busy={pending}>
              Meldung absenden
            </Button>
          </>
        )
      }
    >
      {state.ok ? (
        <div className="report__done">
          <Notice tone="success">{state.message}</Notice>
          <p className="sheet__text">Ein Mensch aus der Moderation sieht sich die Meldung an. Bis dahin bleibt {what} sichtbar – eine Meldung allein blendet nichts aus.</p>
        </div>
      ) : (
        <form {...form} id={formId} className="form report__form" onSubmit={onSubmit} noValidate>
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
                // Nicht `checked`: Nach einer Ablehnung des Servers nimmt das Formular den Stand der Antwort an
                // (`state.values`); ein gesteuerter Auswahlpunkt wäre danach leer, obwohl `reason` ihn noch kennt.
                defaultChecked={(state.values?.reason ?? "") === value}
                onChange={() => {
                  setReason(value);
                  setReasonMissing(null);
                  setDetailsError(null);
                }}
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
            id={detailsId}
            label="Erläuterung"
            name="details"
            rows={3}
            value={details}
            onChange={(event) => {
              setDetails(event.target.value);
              setDetailsError(null);
            }}
            maxLength={limits.reportDetailsChars}
            optional={!needsDetails}
            aria-required={needsDetails || undefined}
            error={detailsError ?? state.errors?.details ?? null}
            help={
              <>
                {needsDetails ? "Beschreib in ein, zwei Sätzen, worum es geht." : "Hilft der Moderation, den Fall schneller einzuordnen."}
                {used > limits.reportDetailsChars - 200 ? <span className="num"> Noch {limits.reportDetailsChars - used} Zeichen.</span> : null}
              </>
            }
          />
        </form>
      )}
    </Sheet>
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
 *
 * Als Menüeintrag hängt der Dialog außerhalb des Menüs am Dokument: ein geschlossenes <details>
 * zeigt seinen Inhalt nicht, also auch kein Fenster darin. Nach dem Schließen geht der Fokus
 * zurück zum Auslöser des Menüs.
 */
export function ReportButton({ targetType, targetId, guest = false, subject, as = "button", variant = "quiet", size = "m", children = "Melden", className }: ReportButtonProps) {
  const [open, setOpen] = useState(false);
  // Erst nach dem ersten Klick einhängen: vorher gibt es (auf dem Server) kein Dokument für das Portal.
  const [used, setUsed] = useState(false);
  const menuTrigger = useRef<HTMLElement | null>(null);
  const askLogin = useLoginPrompt();

  function start(event: React.MouseEvent<HTMLElement>) {
    if (as === "menu") menuTrigger.current = event.currentTarget.closest("details")?.querySelector("summary") ?? null;
    if (guest) {
      askLogin(LOGIN_REASON);
      return;
    }
    setUsed(true);
    setOpen(true);
  }

  function close() {
    setOpen(false);
    if (as !== "menu") return;
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body && active.offsetParent !== null) return;
      menuTrigger.current?.focus();
    });
  }

  const dialog = <ReportDialog open={open} onClose={close} targetType={targetType} targetId={targetId} subject={subject} />;

  if (as === "menu") {
    return (
      <>
        <MenuButton icon="melden" onClick={start}>
          {children}
        </MenuButton>
        {used ? createPortal(dialog, document.body) : null}
      </>
    );
  }

  return (
    <>
      <button type="button" className={buttonClass({ variant, size }, className)} onClick={start}>
        <Icon name="melden" />
        {children}
      </button>
      {dialog}
    </>
  );
}
