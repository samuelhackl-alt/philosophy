"use client";

import { type FormEvent, type KeyboardEvent, type RefObject, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/field";
import { cleanFootnoteText, ESSAY_LIMITS } from "@/lib/essay";

import { normalizeLinkInput } from "./logic";

/* ─────────────────────────────── Link ─────────────────────────────── */

type LinkDialogProps = {
  open: boolean;
  /** Adresse des Links, in dem die Schreibmarke steht – leer bei einem neuen Link */
  href: string;
  onClose: () => void;
  /** `href` ist geprüft; `typed` ist, was getippt wurde (wird zum Linktext, wenn nichts markiert ist) */
  onApply: (href: string, typed: string) => void;
  onRemove: () => void;
};

/** „Link“: die Adresse eingeben, ändern oder den Link entfernen. */
export function LinkDialog({ open, href, onClose, onApply, onRemove }: LinkDialogProps) {
  const formId = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  const editing = href.length > 0;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      initialFocus={fieldRef}
      title={editing ? "Link ändern" : "Link einfügen"}
      footer={
        <>
          {editing ? (
            <Button variant="quiet" onClick={onRemove}>
              Link entfernen
            </Button>
          ) : (
            <Button variant="quiet" onClick={onClose}>
              Abbrechen
            </Button>
          )}
          <Button variant="primary" type="submit" form={formId}>
            {editing ? "Übernehmen" : "Einfügen"}
          </Button>
        </>
      }
    >
      <LinkForm formId={formId} fieldRef={fieldRef} href={href} onApply={onApply} />
    </Dialog>
  );
}

function LinkForm({ formId, fieldRef, href, onApply }: { formId: string; fieldRef: RefObject<HTMLInputElement | null>; href: string; onApply: (href: string, typed: string) => void }) {
  const [value, setValue] = useState(href);
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = value.trim();
    const checked = normalizeLinkInput(typed);
    if (!checked) {
      setError(
        typed.length === 0
          ? "Gib die Adresse ein, auf die der Link führen soll."
          : "Das ist keine Adresse, die sich verlinken lässt. Möglich sind Adressen im Netz (https://…) und E-Mail-Adressen.",
      );
      return;
    }
    onApply(checked, typed);
  }

  return (
    <form id={formId} className="eddialog" onSubmit={submit} noValidate>
      <Input
        ref={fieldRef}
        label="Adresse"
        name="href"
        type="text"
        inputMode="url"
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        placeholder="https://"
        value={value}
        error={error}
        help="Eine Adresse im Netz oder eine E-Mail-Adresse."
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
      />
    </form>
  );
}

/* ─────────────────────────────── Fußnote ─────────────────────────────── */

type FootnoteDialogProps = {
  open: boolean;
  /** true: eine vorhandene Fußnote wird bearbeitet */
  editing: boolean;
  text: string;
  onClose: () => void;
  onApply: (text: string) => void;
  onRemove: () => void;
};

/** „Fußnote“: der Text der Anmerkung. Im Essay steht an dieser Stelle eine kleine Ziffer. */
export function FootnoteDialog({ open, editing, text, onClose, onApply, onRemove }: FootnoteDialogProps) {
  const formId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      initialFocus={fieldRef}
      title={editing ? "Fußnote bearbeiten" : "Fußnote einfügen"}
      footer={
        <>
          {editing ? (
            <Button variant="quiet" onClick={onRemove}>
              Fußnote entfernen
            </Button>
          ) : (
            <Button variant="quiet" onClick={onClose}>
              Abbrechen
            </Button>
          )}
          <Button variant="primary" type="submit" form={formId}>
            {editing ? "Übernehmen" : "Einfügen"}
          </Button>
        </>
      }
    >
      <FootnoteForm formId={formId} fieldRef={fieldRef} text={text} onApply={onApply} />
    </Dialog>
  );
}

function FootnoteForm({ formId, fieldRef, text, onApply }: { formId: string; fieldRef: RefObject<HTMLTextAreaElement | null>; text: string; onApply: (text: string) => void }) {
  const [value, setValue] = useState(text);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // Gezählt und übernommen wird, was der Server speichert: dieselbe Reinigung, dieselbe Zählung.
  const clean = cleanFootnoteText(value);
  const left = ESSAY_LIMITS.footnoteChars - clean.length;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (clean.length === 0) {
      setError("Schreib die Anmerkung, die zu dieser Stelle gehört.");
      return;
    }
    if (clean.length > ESSAY_LIMITS.footnoteChars) {
      setError(`Eine Fußnote hat höchstens ${ESSAY_LIMITS.footnoteChars} Zeichen. Kürze sie um ${clean.length - ESSAY_LIMITS.footnoteChars}.`);
      return;
    }
    onApply(clean);
  }

  // Eingabe allein macht eine neue Zeile; mit ⌘ oder Strg wird übernommen.
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  }

  return (
    <form ref={formRef} id={formId} className="eddialog" onSubmit={submit} noValidate>
      <Textarea
        ref={fieldRef}
        label="Text der Fußnote"
        name="footnote"
        rows={4}
        value={value}
        error={error}
        help={
          <>
            Steht am Ende des Essays; im Text erscheint eine kleine Ziffer.{" "}
            <span className={left < 0 ? "eddialog__over" : undefined}>
              <span className="num">{left}</span> Zeichen frei.
            </span>
          </>
        }
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
        onKeyDown={onKeyDown}
      />
    </form>
  );
}
