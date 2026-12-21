"use client";

import { createContext, useContext } from "react";

import type { TopicChoice } from "./logic";

/** Was vom Angefangenen bleibt, wenn der Composer zugeht: Text – keine Aufnahmen. */
export type ComposeDraft = {
  text: string;
  caption: string;
  /** nur, wenn das Mitglied die Themen selbst gewählt hat */
  topics: TopicChoice | null;
};

/**
 * Angefangenes je Zusammenhang (`draftKey`): lebt im Arbeitsspeicher, solange die Plattform im
 * Browser geöffnet ist – nichts wird gespeichert, nach dem Neuladen ist es fort.
 */
export type DraftStore = {
  read(key: string): ComposeDraft | null;
  write(key: string, draft: ComposeDraft): void;
  clear(key: string): void;
};

export function createDraftStore(): DraftStore {
  const drafts = new Map<string, ComposeDraft>();
  return {
    read: (key) => drafts.get(key) ?? null,
    write: (key, draft) => {
      const empty = draft.text.trim() === "" && draft.caption.trim() === "" && !draft.topics;
      if (empty) drafts.delete(key);
      else drafts.set(key, draft);
    },
    clear: (key) => {
      drafts.delete(key);
    },
  };
}

/** Ohne <ComposeProvider> (Gäste) merkt sich niemand etwas. */
const NO_STORE: DraftStore = { read: () => null, write: () => {}, clear: () => {} };

export const DraftContext = createContext<DraftStore>(NO_STORE);

export function useDrafts(): DraftStore {
  return useContext(DraftContext);
}
