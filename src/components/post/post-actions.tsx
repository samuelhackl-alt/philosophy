"use client";

import Link from "next/link";
import { useCallback, useMemo } from "react";

import { bookmarkFormAction, resonanceFormAction, setBookmarkAction, setResonanceAction } from "@/app/_actions/posts";
import { orbSize } from "@/components/bubbles/layout";
import { ToggleForm } from "@/components/social/toggle-form";
import { useKnownToggle, useToggle } from "@/components/social/use-toggle";
import { IconButton } from "@/components/ui/button";
import { cx, vars } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { useToast } from "@/components/ui/toast";
import { formatNumber, plural } from "@/lib/format";
import { excerpt } from "@/lib/text";
import type { PostView } from "@/server/posts/types";

import { resonanceName } from "./post-menu-rules";

type PostActionsProps = {
  post: PostView;
  /** true für Gäste: Resonanz und Bibliothek öffnen gleich die Einladung zum Konto */
  guest?: boolean;
  /**
   * "row" = die Zeile unter einer Karte (Standard) · "grid" = vier beschriftete Flächen unter dem
   * Beitrag auf seiner eigenen Seite; „Antworten“ springt dort zum Gespräch auf derselben Seite.
   */
  layout?: "row" | "grid";
  /**
   * Anker der Stelle, an der die Seite ohne Skript nach Resonanz und Bibliothek wieder steht.
   * Standard: der Beitrag selbst (`beitrag-<id>`); unter einem langen Essay der Fuß des Textes.
   */
  anchor?: string;
  className?: string;
};

function readResonated(result: { resonated: boolean }): boolean {
  return result.resonated;
}
function readBookmarked(result: { bookmarked: boolean }): boolean {
  return result.bookmarked;
}
function readCount(result: { count: number }): number {
  return result.count;
}

/**
 * Die Zeile unter einem Beitrag: Resonanz (die Zahl wohnt in einer kleinen Glasblase, die
 * wächst), Antworten, Bibliothek, Teilen. Alles reagiert sofort; der Server bestätigt im
 * Hintergrund. Resonanz und Bibliothek sind Formulare (<ToggleForm>): ohne Skript schickt der
 * Browser sie ab, und die Seite kommt an derselben Stelle zurück.
 *
 * Womit die Umschalter beginnen, sagt `useKnownToggle`: der Stand aus `post` – oder, nach „Zurück“
 * auf eine gemerkte Seite, was der Server inzwischen bestätigt hat.
 */
export function PostActions({ post, guest = false, layout = "row", anchor, className }: PostActionsProps) {
  const toast = useToast();
  const back = anchor ?? `beitrag-${post.id}`;

  const knownResonance = useKnownToggle("resonance", post.id, post, { on: post.viewer.resonated, count: post.resonanceCount }, guest);
  const sendResonance = useCallback((on: boolean) => setResonanceAction(post.id, on), [post.id]);
  const resonanceMemory = useMemo(() => ({ kind: "resonance" as const, id: post.id, count: readCount }), [post.id]);
  const resonance = useToggle({
    initial: knownResonance.on,
    send: sendResonance,
    read: readResonated,
    memory: resonanceMemory,
    guest,
    loginReason: "Um Resonanz zu geben, brauchst du ein Konto.",
  });

  const knownBookmark = useKnownToggle("bookmark", post.id, post, { on: post.viewer.bookmarked }, guest);
  const sendBookmark = useCallback((on: boolean) => setBookmarkAction(post.id, on), [post.id]);
  const bookmarkMemory = useMemo(() => ({ kind: "bookmark" as const, id: post.id }), [post.id]);
  const bookmark = useToggle({
    initial: knownBookmark.on,
    send: sendBookmark,
    read: readBookmarked,
    memory: bookmarkMemory,
    guest,
    loginReason: "Um Beiträge in deiner Bibliothek zu sammeln, brauchst du ein Konto.",
  });

  // Zahl ohne die eigene Resonanz, so wie der Server sie zuletzt nannte – die eigene kommt je nach
  // Stand des Umschalters dazu.
  const others = Math.max(0, (knownResonance.count ?? post.resonanceCount) - (knownResonance.on ? 1 : 0));
  const count = others + (resonance.on ? 1 : 0);
  const orb = vars({ "--d": `${orbSize(others) + (resonance.on ? 4 : 0)}px` });

  async function share() {
    const url = new URL(post.href, window.location.origin).toString();
    const title = post.essay?.title || excerpt(post.body, 80) || `Beitrag von ${post.author.displayName}`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
      } catch (error) {
        // Abbrechen ist kein Fehler; alles andere führt zum Kopieren.
        if (error instanceof DOMException && error.name === "AbortError") return;
        await copy(url);
      }
      return;
    }
    await copy(url);
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast("Der Link liegt in deiner Zwischenablage.", { tone: "success" });
    } catch {
      toast("Der Link ließ sich nicht kopieren. Du findest ihn in der Adresszeile des Beitrags.", { tone: "error", action: { label: "Zum Beitrag", href: post.href } });
    }
  }

  if (layout === "grid") {
    // Hier hat die Blase eine feste Größe (44 px, aus dem Stylesheet): sie steht in einer Reihe mit drei Icons.
    const orbNumber = (
      <span className="reso__orb glass glass--s">
        <span className="num">{formatNumber(count)}</span>
      </span>
    );
    return (
      <div className={cx("actions", className)}>
        {post.viewer.isAuthor ? (
          <span className="action reso reso--own">
            {orbNumber}
            <span>Resonanz</span>
          </span>
        ) : (
          <ToggleForm action={resonanceFormAction} id={post.id} wanted={!resonance.on} anchor={back} onToggle={resonance.toggle}>
            <button type="submit" className="action reso" aria-pressed={resonance.on} aria-label={resonanceName(resonance.on, count)}>
              {orbNumber} <span>Resonanz</span>
            </button>
          </ToggleForm>
        )}
        <a className="action" href="#antworten">
          <span className="action__glyph">
            <Icon name="antwort" />
          </span>
          <span>
            {post.replyCount > 0 ? (
              <>
                <b className="num">{formatNumber(post.replyCount)}</b> {post.replyCount === 1 ? "Antwort" : "Antworten"}
              </>
            ) : (
              "Antworten"
            )}
          </span>
        </a>
        <ToggleForm action={bookmarkFormAction} id={post.id} wanted={!bookmark.on} anchor={back} onToggle={bookmark.toggle}>
          <button type="submit" className="action" aria-pressed={bookmark.on}>
            <span className="action__glyph">
              <Icon name="bibliothek" />
            </span>
            <span>{bookmark.on ? "In deiner Bibliothek" : "In die Bibliothek"}</span>
          </button>
        </ToggleForm>
        <button type="button" className="action" onClick={() => void share()}>
          <span className="action__glyph">
            <Icon name="teilen" />
          </span>
          <span>Teilen</span>
        </button>
      </div>
    );
  }

  return (
    <footer className={cx("post__foot", className)}>
      {post.viewer.isAuthor ? (
        // Eigenen Beiträgen gibt man keine Resonanz – die Zahl steht trotzdem da.
        <span className="reso reso--own">
          <span className="reso__orb glass glass--s" style={orb}>
            <span className="num">{formatNumber(count)}</span>
          </span>
          Resonanz
        </span>
      ) : (
        <ToggleForm action={resonanceFormAction} id={post.id} wanted={!resonance.on} anchor={back} onToggle={resonance.toggle}>
          <button type="submit" className="reso" aria-pressed={resonance.on} aria-label={resonanceName(resonance.on, count)}>
            <span className="reso__orb glass glass--s" style={orb}>
              <span className="num">{formatNumber(count)}</span>
            </span>{" "}
            Resonanz
          </button>
        </ToggleForm>
      )}
      <Link className="replies" href={`${post.href}#antworten`}>
        <Icon name="antwort" />
        <span className="num">{post.replyCount > 0 ? plural(post.replyCount, "Antwort", "Antworten") : "Antworten"}</span>
      </Link>
      <div className="post__tools">
        <ToggleForm action={bookmarkFormAction} id={post.id} wanted={!bookmark.on} anchor={back} onToggle={bookmark.toggle}>
          <IconButton type="submit" icon="bibliothek" label={bookmark.on ? "Aus der Bibliothek entfernen" : "In die Bibliothek"} pressed={bookmark.on} />
        </ToggleForm>
        <IconButton icon="teilen" label="Teilen" onClick={() => void share()} />
      </div>
    </footer>
  );
}
