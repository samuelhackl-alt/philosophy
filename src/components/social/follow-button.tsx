"use client";

import { useCallback, useMemo } from "react";

import { followFormAction, setFollowAction, setTopicFollowAction, topicFollowFormAction } from "@/app/_actions/social";
import { cx } from "@/components/ui/cx";

import { ToggleForm } from "./toggle-form";
import { useKnownToggle, useToggle } from "./use-toggle";

type FollowButtonProps = {
  /** Kennung des Mitglieds, dem gefolgt wird */
  userId: string;
  /** Name für die Beschriftung („Helene Brandt folgen“) */
  name: string;
  /** Stand vom Server: folgt die schauende Person schon? */
  following: boolean;
  /** true für Gäste: ein Tipp öffnet die Einladung zum Konto */
  guest?: boolean;
  /** Wird nach jeder bestätigten Änderung gerufen, z. B. um die Zahl der Folgenden zu zeigen. */
  onChange?: (following: boolean, followerCount: number) => void;
  /** Anker der Stelle, an der die Seite ohne Skript nach dem Umschalten wieder steht (z. B. `kopf-<id>`) */
  anchor?: string;
  /**
   * Das Datenobjekt, mit dem `following` vom Server kam (z. B. das Profil) – an seinem Alter misst
   * sich, ob ein inzwischen bestätigter Stand gilt (`useKnownToggle`). Aus einem Baustein, der im
   * Browser läuft, immer angeben; kommt der Knopf direkt aus einer Server Component, genügen seine
   * eigenen Angaben.
   */
  source?: object;
  className?: string;
};

function readFollowing(result: { following: boolean }): boolean {
  return result.following;
}
function readFollowerCount(result: { followerCount: number }): number {
  return result.followerCount;
}

/**
 * „Folgen“ / „Du folgst“ für einen Kopf. Reagiert sofort; der Server bestätigt im Hintergrund.
 * Ein Formular (<ToggleForm>): ohne Skript schickt der Browser es ab, und die Seite kommt zurück.
 */
export function FollowButton(props: FollowButtonProps) {
  const { userId, name, following, guest, onChange, anchor, source, className } = props;
  const known = useKnownToggle("follow", userId, source ?? props, { on: following }, guest);
  const send = useCallback((on: boolean) => setFollowAction(userId, on), [userId]);
  const onResult = useCallback((result: { following: boolean; followerCount: number }) => onChange?.(result.following, result.followerCount), [onChange]);
  const memory = useMemo(() => ({ kind: "follow" as const, id: userId, count: readFollowerCount }), [userId]);
  const { on, toggle } = useToggle({ initial: known.on, send, read: readFollowing, onResult, memory, guest, loginReason: "Um Köpfen zu folgen, brauchst du ein Konto." });
  return (
    <ToggleForm action={followFormAction} id={userId} wanted={!on} anchor={anchor} onToggle={toggle}>
      <button type="submit" className={cx("btn", "btn--follow", className)} aria-pressed={on} aria-label={on ? `Du folgst ${name}. Nicht mehr folgen` : `${name} folgen`}>
        {on ? "Du folgst" : "Folgen"}
      </button>
    </ToggleForm>
  );
}

type TopicFollowButtonProps = {
  /** Kennung des Themas */
  topicId: string;
  /** Name für die Beschriftung („Thema Zeit folgen“) */
  name: string;
  following: boolean;
  guest?: boolean;
  onChange?: (following: boolean) => void;
  /** Anker der Stelle, an der die Seite ohne Skript nach dem Umschalten wieder steht (z. B. `thema-<slug>`) */
  anchor?: string;
  /** Das Datenobjekt, mit dem `following` vom Server kam (das Thema) – siehe <FollowButton>. */
  source?: object;
  className?: string;
};

/** „Folgen“ / „Du folgst“ für ein Thema – wie <FollowButton> ein Formular, das auch ohne Skript geht. */
export function TopicFollowButton(props: TopicFollowButtonProps) {
  const { topicId, name, following, guest, onChange, anchor, source, className } = props;
  const known = useKnownToggle("topic", topicId, source ?? props, { on: following }, guest);
  const send = useCallback((on: boolean) => setTopicFollowAction(topicId, on), [topicId]);
  const onResult = useCallback((result: { following: boolean }) => onChange?.(result.following), [onChange]);
  const memory = useMemo(() => ({ kind: "topic" as const, id: topicId }), [topicId]);
  const { on, toggle } = useToggle({ initial: known.on, send, read: readFollowing, onResult, memory, guest, loginReason: "Um Themen zu folgen, brauchst du ein Konto." });
  return (
    <ToggleForm action={topicFollowFormAction} id={topicId} wanted={!on} anchor={anchor} onToggle={toggle}>
      <button type="submit" className={cx("btn", "btn--follow", className)} aria-pressed={on} aria-label={on ? `Du folgst dem Thema ${name}. Nicht mehr folgen` : `Thema ${name} folgen`}>
        {on ? "Du folgst" : "Folgen"}
      </button>
    </ToggleForm>
  );
}
