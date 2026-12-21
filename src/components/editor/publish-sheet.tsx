"use client";

import { TopicBubblePicker } from "@/components/bubbles/topic-bubble-picker";
import type { TopicBubbleItem } from "@/components/bubbles/topic-bubbles";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Sheet } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/notice";
import { limits } from "@/config/site";

import { type ChecklistItem, checklistReady } from "./logic";

type PublishSheetProps = {
  open: boolean;
  onClose: () => void;
  /** first = erste Veröffentlichung · changes = Änderungen an einem veröffentlichten Essay */
  mode: "first" | "changes";
  topics: TopicBubbleItem[];
  topicIds: string[];
  onTopicIds: (ids: string[]) => void;
  checklist: ChecklistItem[];
  busy: boolean;
  error: string | null;
  onPublish: () => void;
};

/**
 * „Veröffentlichen“: Themen wählen, die Regeln als Liste zum Abhaken, dann der Schritt selbst.
 * Die Liste folgt dem Text, während das Blatt offen ist (dieselben Regeln prüft der Server).
 */
export function PublishSheet({ open, onClose, mode, topics, topicIds, onTopicIds, checklist, busy, error, onPublish }: PublishSheetProps) {
  const ready = checklistReady(checklist);
  const openCount = checklist.filter((item) => !item.done).length;
  const action = mode === "first" ? "Veröffentlichen" : "Änderungen veröffentlichen";

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={mode === "first" ? "Essay veröffentlichen" : "Änderungen veröffentlichen"}
      size="l"
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" busy={busy} aria-disabled={!ready || busy || undefined} aria-describedby="publish-state" onClick={() => (ready && !busy ? onPublish() : undefined)}>
            {action}
          </Button>
        </>
      }
    >
      <section className="edpub__part" aria-labelledby="publish-check">
        <h3 className="sectionlabel" id="publish-check">
          Vor dem Veröffentlichen
        </h3>
        <ul className="edcheck">
          {checklist.map((item) => (
            <li key={item.key} className={cx("edcheck__item", item.done && "edcheck__item--done")}>
              <span className="edcheck__mark" aria-hidden="true">
                {item.done ? <Icon name="check" size="xs" /> : null}
              </span>
              <span>
                <span className="visually-hidden">{item.done ? "Erfüllt: " : "Offen: "}</span>
                {item.done ? item.label : item.message}
              </span>
            </li>
          ))}
        </ul>
        <p className="edpub__state" id="publish-state" role="status">
          {ready
            ? mode === "first"
              ? "Alles bereit. Nach dem Veröffentlichen können alle deinen Essay lesen; du kannst ihn weiter bearbeiten."
              : "Alles bereit. Der öffentliche Text wird durch diese Fassung ersetzt; Adresse und Datum bleiben."
            : openCount === 1
              ? "Ein Punkt ist noch offen."
              : `${openCount} Punkte sind noch offen.`}
        </p>
      </section>

      <section className="edpub__part" aria-labelledby="publish-topics">
        <h3 className="sectionlabel" id="publish-topics">
          Themen
        </h3>
        <p className="edpub__text">
          Wähle ein bis {limits.topicsPerPost} Themen, unter denen dein Essay zu finden ist.
        </p>
        <TopicBubblePicker topics={topics} value={topicIds} onChange={onTopicIds} max={limits.topicsPerPost} size="s" label="Themen des Essays" />
      </section>

      {error ? <Notice tone="error">{error}</Notice> : null}
    </Sheet>
  );
}
