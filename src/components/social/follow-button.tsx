"use client";

import { useCallback } from "react";

import { setFollowAction, setTopicFollowAction } from "@/app/_actions/social";
import { cx } from "@/components/ui/cx";

import { useToggle } from "./use-toggle";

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
  className?: string;
};

function readFollowing(result: { following: boolean }): boolean {
  return result.following;
}

/** „Folgen“ / „Du folgst“ für einen Kopf. Reagiert sofort; der Server bestätigt im Hintergrund. */
export function FollowButton({ userId, name, following, guest, onChange, className }: FollowButtonProps) {
  const send = useCallback((on: boolean) => setFollowAction(userId, on), [userId]);
  const onResult = useCallback((result: { following: boolean; followerCount: number }) => onChange?.(result.following, result.followerCount), [onChange]);
  const { on, toggle } = useToggle({ initial: following, send, read: readFollowing, onResult, guest, loginReason: "Um Köpfen zu folgen, brauchst du ein Konto." });
  return (
    <button type="button" className={cx("btn", "btn--follow", className)} aria-pressed={on} aria-label={on ? `Du folgst ${name}. Nicht mehr folgen` : `${name} folgen`} onClick={toggle}>
      {on ? "Du folgst" : "Folgen"}
    </button>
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
  className?: string;
};

/** „Folgen“ / „Du folgst“ für ein Thema. */
export function TopicFollowButton({ topicId, name, following, guest, onChange, className }: TopicFollowButtonProps) {
  const send = useCallback((on: boolean) => setTopicFollowAction(topicId, on), [topicId]);
  const onResult = useCallback((result: { following: boolean }) => onChange?.(result.following), [onChange]);
  const { on, toggle } = useToggle({ initial: following, send, read: readFollowing, onResult, guest, loginReason: "Um Themen zu folgen, brauchst du ein Konto." });
  return (
    <button type="button" className={cx("btn", "btn--follow", className)} aria-pressed={on} aria-label={on ? `Du folgst dem Thema ${name}. Nicht mehr folgen` : `Thema ${name} folgen`} onClick={toggle}>
      {on ? "Du folgst" : "Folgen"}
    </button>
  );
}
