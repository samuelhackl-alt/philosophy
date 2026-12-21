"use client";

import Link from "next/link";
import { useCallback, useState } from "react";

import { setBookmarkAction, setResonanceAction } from "@/app/_actions/posts";
import { orbSize } from "@/components/bubbles/layout";
import { useToggle } from "@/components/social/use-toggle";
import { IconButton } from "@/components/ui/button";
import { cx, vars } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { useToast } from "@/components/ui/toast";
import { formatNumber, plural } from "@/lib/format";
import { excerpt } from "@/lib/text";
import type { PostView } from "@/server/posts/types";

type PostActionsProps = {
  post: PostView;
  /** true für Gäste: Resonanz und Bibliothek öffnen gleich die Einladung zum Konto */
  guest?: boolean;
  /**
   * "row" = die Zeile unter einer Karte (Standard) · "grid" = vier beschriftete Flächen unter dem
   * Beitrag auf seiner eigenen Seite; „Antworten“ springt dort zum Gespräch auf derselben Seite.
   */
  layout?: "row" | "grid";
  className?: string;
};

function readResonated(result: { resonated: boolean }): boolean {
  return result.resonated;
}
function readBookmarked(result: { bookmarked: boolean }): boolean {
  return result.bookmarked;
}

/**
 * Die Zeile unter einem Beitrag: Resonanz (die Zahl wohnt in einer kleinen Glasblase, die
 * wächst), Antworten, Bibliothek, Teilen. Alles reagiert sofort; der Server bestätigt im
 * Hintergrund.
 */
export function PostActions({ post, guest = false, layout = "row", className }: PostActionsProps) {
  const toast = useToast();
  // Zahl ohne die eigene Resonanz – die eigene kommt je nach Stand des Umschalters dazu.
  const [others, setOthers] = useState({ count: post.resonanceCount - (post.viewer.resonated ? 1 : 0), from: post.resonanceCount });
  if (others.from !== post.resonanceCount) setOthers({ count: post.resonanceCount - (post.viewer.resonated ? 1 : 0), from: post.resonanceCount });

  const sendResonance = useCallback((on: boolean) => setResonanceAction(post.id, on), [post.id]);
  const onResonance = useCallback((result: { resonated: boolean; count: number }) => {
    setOthers((current) => ({ ...current, count: Math.max(0, result.count - (result.resonated ? 1 : 0)) }));
  }, []);
  const resonance = useToggle({
    initial: post.viewer.resonated,
    send: sendResonance,
    read: readResonated,
    onResult: onResonance,
    guest,
    loginReason: "Um Resonanz zu geben, brauchst du ein Konto.",
  });

  const sendBookmark = useCallback((on: boolean) => setBookmarkAction(post.id, on), [post.id]);
  const bookmark = useToggle({
    initial: post.viewer.bookmarked,
    send: sendBookmark,
    read: readBookmarked,
    guest,
    loginReason: "Um Beiträge in deiner Bibliothek zu sammeln, brauchst du ein Konto.",
  });

  const count = others.count + (resonance.on ? 1 : 0);
  const orb = vars({ "--d": `${orbSize(others.count) + (resonance.on ? 4 : 0)}px` });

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
          <button
            type="button"
            className="action reso"
            aria-pressed={resonance.on}
            aria-label={resonance.on ? `Resonanz zurücknehmen. Jetzt ${formatNumber(count)}.` : `Resonanz geben. Bisher ${formatNumber(count)}.`}
            onClick={resonance.toggle}
          >
            {orbNumber}
            <span>Resonanz</span>
          </button>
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
        <button type="button" className="action" aria-pressed={bookmark.on} onClick={bookmark.toggle}>
          <span className="action__glyph">
            <Icon name="bibliothek" />
          </span>
          <span>{bookmark.on ? "In deiner Bibliothek" : "In die Bibliothek"}</span>
        </button>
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
        <button
          type="button"
          className="reso"
          aria-pressed={resonance.on}
          aria-label={resonance.on ? `Resonanz zurücknehmen. Jetzt ${formatNumber(count)}.` : `Resonanz geben. Bisher ${formatNumber(count)}.`}
          onClick={resonance.toggle}
        >
          <span className="reso__orb glass glass--s" style={orb}>
            <span className="num">{formatNumber(count)}</span>
          </span>
          Resonanz
        </button>
      )}
      <Link className="replies" href={`${post.href}#antworten`}>
        <Icon name="antwort" />
        <span className="num">{post.replyCount > 0 ? plural(post.replyCount, "Antwort", "Antworten") : "Antworten"}</span>
      </Link>
      <span className="post__tools">
        <IconButton icon="bibliothek" label={bookmark.on ? "Aus der Bibliothek entfernen" : "In die Bibliothek"} pressed={bookmark.on} onClick={bookmark.toggle} />
        <IconButton icon="teilen" label="Teilen" onClick={() => void share()} />
      </span>
    </footer>
  );
}
