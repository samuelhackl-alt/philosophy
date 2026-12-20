"use client";

import { useId, useState } from "react";

import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";

import { type TopicBubbleItem, type TopicBubbleSize, glassClass, topicBubbleStyle } from "./topic-bubbles";

type TopicBubblePickerProps = {
  topics: TopicBubbleItem[];
  /** Name der versteckten Formularfelder; je gewähltem Thema eines mit der Kennung als Wert */
  name?: string;
  /** Vorauswahl (Kennungen), wenn die Auswahl nicht von außen geführt wird */
  defaultValue?: string[];
  /** von außen geführte Auswahl (Kennungen) – dann mit `onChange` */
  value?: string[];
  onChange?: (ids: string[]) => void;
  /** höchstens so viele Themen (z. B. `limits.topicsPerPost`); ohne Angabe beliebig viele */
  max?: number;
  size?: TopicBubbleSize;
  /** Wofür gewählt wird – wird vorgelesen */
  label?: string;
  className?: string;
};

/**
 * Themen aus Blasen wählen (Onboarding, Composer): jede Blase ist ein Umschalter. Für jedes
 * gewählte Thema liegt ein verstecktes Feld im Formular, sodass die Auswahl ohne weiteres
 * Zutun mitgeschickt wird (`formData.getAll(name)`).
 */
export function TopicBubblePicker({ topics, name = "topic", defaultValue = [], value, onChange, max, size = "m", label = "Themen wählen", className }: TopicBubblePickerProps) {
  const [inner, setInner] = useState<string[]>(defaultValue);
  const [hint, setHint] = useState("");
  const hintId = useId();
  const known = new Set(topics.map((topic) => topic.id));
  const selected = (value ?? inner).filter((id) => known.has(id));
  const maxActivity = Math.max(0, ...topics.map((topic) => topic.recentCount ?? 0));
  const full = max !== undefined && selected.length >= max;

  function toggle(topic: TopicBubbleItem) {
    const isOn = selected.includes(topic.id);
    if (!isOn && full) {
      setHint(`Höchstens ${max} Themen. Nimm zuerst eines heraus.`);
      return;
    }
    const next = isOn ? selected.filter((id) => id !== topic.id) : [...selected, topic.id];
    setHint(isOn ? `${topic.name} entfernt.` : `${topic.name} gewählt.`);
    if (value === undefined) setInner(next);
    onChange?.(next);
  }

  return (
    <div className={cx("themapick", className)}>
      <div className={cx("themabubbles", `themabubbles--${size}`)} role="group" aria-label={label} aria-describedby={max !== undefined ? hintId : undefined}>
        {topics.map((topic) => {
          const pressed = selected.includes(topic.id);
          return (
            <button
              key={topic.id}
              type="button"
              className={cx("themabubble", glassClass(size))}
              style={topicBubbleStyle(topic, maxActivity, size)}
              aria-pressed={pressed}
              aria-disabled={!pressed && full ? true : undefined}
              onClick={() => toggle(topic)}
            >
              <b>{topic.name}</b>
              <span className="themabubble__check" aria-hidden="true">
                <Icon name="check" size="xs" />
              </span>
            </button>
          );
        })}
      </div>
      {selected.map((id) => (
        <input key={id} type="hidden" name={name} value={id} />
      ))}
      {max !== undefined ? (
        <p className="themapick__count" id={hintId}>
          <span className="num">{selected.length}</span> von <span className="num">{max}</span> gewählt
        </p>
      ) : null}
      <p className="visually-hidden" role="status">
        {hint}
      </p>
    </div>
  );
}
