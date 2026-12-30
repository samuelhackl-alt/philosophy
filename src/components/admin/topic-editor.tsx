"use client";

import { useEffect, useId, useRef, useState } from "react";

import { saveTopicAction, type TopicField } from "@/app/admin/actions";
import { Button } from "@/components/ui/button";
import { vars } from "@/components/ui/cx";
import { Sheet } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/field";
import { FormMessage } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { useToast } from "@/components/ui/toast";
import { TopicDot } from "@/components/ui/topic";
import type { FormState } from "@/lib/form-state";
import { useFormAction } from "@/lib/use-form-action";

export type EditableTopic = { id: string; name: string; description: string; hue: number; position: number };

type TopicEditorProps = {
  /** Das Thema, das geändert wird; ohne Angabe entsteht ein neues. */
  topic?: EditableTopic;
  /** Grenzen aus src/server/moderation (dort werden sie geprüft) */
  nameMax: number;
  descriptionMax: number;
};

const initial: FormState<TopicField> = { ok: false };

function clampHue(value: number): number {
  return Number.isFinite(value) ? Math.min(359, Math.max(0, Math.round(value))) : 0;
}

/**
 * Knopf und Blatt zum Anlegen oder Bearbeiten eines Themas. Der Farbton lässt sich schieben
 * oder als Zahl eingeben; Punkt und Blase daneben zeigen sofort, wie das Thema aussehen wird.
 */
export function TopicEditor({ topic, nameMax, descriptionMax }: TopicEditorProps) {
  const [open, setOpen] = useState(false);
  // Jedes Öffnen beginnt mit einem frischen Formular (und ohne die Meldung vom letzten Mal).
  const [round, setRound] = useState(0);
  return (
    <>
      <Button
        variant={topic ? "secondary" : "primary"}
        size={topic ? "s" : "m"}
        icon={topic ? undefined : "plus"}
        onClick={() => {
          setRound((value) => value + 1);
          setOpen(true);
        }}
      >
        {topic ? "Bearbeiten" : "Thema anlegen"}
        {topic ? <span className="visually-hidden"> – Thema {topic.name}</span> : null}
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={topic ? "Thema bearbeiten" : "Thema anlegen"}>
        <TopicForm key={round} topic={topic} nameMax={nameMax} descriptionMax={descriptionMax} onDone={() => setOpen(false)} />
      </Sheet>
    </>
  );
}

function TopicForm({ topic, nameMax, descriptionMax, onDone }: TopicEditorProps & { onDone: () => void }) {
  const { state, form } = useFormAction(saveTopicAction, initial);
  const [name, setName] = useState(topic?.name ?? "");
  const [hue, setHue] = useState(topic?.hue ?? 210);
  const [hueText, setHueText] = useState(String(topic?.hue ?? 210));
  const hueId = useId();
  const toast = useToast();
  const handled = useRef<FormState<TopicField> | null>(null);

  useEffect(() => {
    if (!state.ok || handled.current === state) return;
    handled.current = state;
    if (state.message) toast(state.message, { tone: "success" });
    onDone();
  }, [state, toast, onDone]);

  const shownName = name.trim() || "Neues Thema";

  return (
    // noValidate: Die Regeln prüft der Server und meldet sie mit eigenen Sätzen am Feld – nicht die
    // Sprechblase des Browsers in dessen Sprache.
    <form {...form} className="form modtopicform" noValidate>
      <input type="hidden" name="id" value={topic?.id ?? ""} />
      <Input
        label="Name"
        name="name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={nameMax}
        required
        autoComplete="off"
        error={state.errors?.name}
        help={topic ? "Die Adresse des Themas bleibt, wie sie ist." : "Aus dem Namen entsteht die Adresse des Themas; sie bleibt danach stabil."}
      />
      <Textarea
        label="Beschreibung"
        name="description"
        defaultValue={state.values?.description ?? topic?.description ?? ""}
        maxLength={descriptionMax}
        rows={3}
        error={state.errors?.description}
        help={`Zwei ruhige Sätze, höchstens ${descriptionMax} Zeichen.`}
      />

      <div className="modhue">
        <Field id={hueId} label="Farbton" error={state.errors?.hue} help="0 bis 359 auf dem Farbkreis. Jedes Thema hat seinen eigenen Ton.">
          <div className="modhue__controls">
            <input
              id={hueId}
              className="modhue__range"
              type="range"
              min={0}
              max={359}
              step={1}
              value={hue}
              aria-describedby={`${hueId}-help`}
              aria-valuetext={`Farbton ${hue}`}
              onChange={(event) => {
                const next = clampHue(Number(event.target.value));
                setHue(next);
                setHueText(String(next));
              }}
            />
            <input
              className="input modhue__number"
              type="text"
              inputMode="numeric"
              pattern="[0-9]{1,3}"
              name="hue"
              aria-label="Farbton als Zahl"
              aria-invalid={state.errors?.hue ? true : undefined}
              // Das Feld bekommt bei einem Fehler den Fokus: Hinweis und Fehlertext aus <Field> gehören auch zu ihm.
              aria-describedby={state.errors?.hue ? `${hueId}-help ${hueId}-error` : `${hueId}-help`}
              value={hueText}
              onChange={(event) => {
                const text = event.target.value.replace(/\D/g, "").slice(0, 3);
                setHueText(text);
                if (text !== "") setHue(clampHue(Number(text)));
              }}
            />
          </div>
        </Field>
        <div className="modhue__preview" aria-hidden="true">
          <span className="modhue__mark" style={vars({ "--h": hue })}>
            <TopicDot hue={hue} />
            {shownName}
          </span>
          <span className="themabubble glass" style={vars({ "--d": "116px", "--h": hue, "--rot": (hue * 7) % 360 })}>
            <b>{shownName}</b>
          </span>
        </div>
      </div>

      <Input
        label="Position"
        name="position"
        type="text"
        inputMode="numeric"
        pattern="[0-9]{0,4}"
        defaultValue={state.values?.position ?? (topic ? String(topic.position) : "")}
        optional={!topic}
        error={state.errors?.position}
        help={topic ? "Die Reihenfolge in Listen: Kleinere Zahlen stehen weiter vorn." : "Leer lassen, um das Thema ans Ende zu stellen. Kleinere Zahlen stehen weiter vorn."}
      />

      {state.ok ? null : <FormMessage state={state} />}
      <div className="form__actions form__actions--end">
        <Button variant="quiet" onClick={onDone}>
          Abbrechen
        </Button>
        <SubmitButton>{topic ? "Speichern" : "Thema anlegen"}</SubmitButton>
      </div>
    </form>
  );
}
