"use client";

import { type MouseEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { setBookmarkAction } from "@/app/_actions/posts";
import { PostList, useJumpToRestoredPosition } from "@/components/post/post-list";
import { recallPosts } from "@/components/post/post-list-memory";
import { knownToggle, rememberToggle, seenAt, toggleEpoch } from "@/components/social/toggle-memory";
import { buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action-result";
import { actionFailureMessage } from "@/lib/submit-failure";
import type { PostPage, PostView } from "@/server/posts/types";

type LibraryListProps = {
  /** Die erste Seite, vom Server geladen. */
  initial: PostPage;
  /** `loadLibraryPage` aus src/app/_actions/stream.ts */
  loadMore: (cursor: string) => Promise<ActionResult<PostPage>>;
  /** Inhalt für die leere Bibliothek */
  empty: ReactNode;
};

type Removed = { post: PostView; index: number };

/**
 * Die erste Seite ohne Beiträge, deren Lesezeichen in dieser geöffneten Seite gelöst wurde. Beim
 * Zurückgehen zeigt Next.js die erste Seite von damals – mit dem Beitrag, der inzwischen
 * herausgenommen ist. Das Gedächtnis der Umschalter weiß es besser, wenn seine Bestätigung jünger
 * ist als diese Daten (`knownToggle`); neu geladene Daten sind jünger und gelten unverändert.
 */
function withoutTakenOut(first: PostPage): PostPage {
  const posts = first.posts.filter((post) => knownToggle("bookmark", post.id, seenAt(post))?.on !== false);
  return posts.length === first.posts.length ? first : { posts, nextCursor: first.nextCursor };
}

/** Adresse der Liste – unter ihr merkt sich <PostList>, was nachgeladen wurde. */
const LIBRARY_HREF = "/bibliothek";

/**
 * Die Bibliothek als Liste. Sie benutzt <PostList> und ergänzt, was nur hier gilt: wer das
 * Lesezeichen eines Beitrags löst, nimmt ihn aus der Liste – mit „Rückgängig“, falls es ein
 * Versehen war.
 *
 * Dazu fängt die Liste den Tipp auf das Lesezeichen ab (der Knopf in `.post__tools` mit
 * `aria-pressed`, siehe <PostActions>), bevor die Karte ihn selbst behandelt (und bevor sein
 * Formular abgeschickt wird), und führt Buch
 * über alle geladenen Beiträge: <PostList> bekommt sie nach jeder Änderung als neue erste Seite.
 */
export function LibraryList({ initial, loadMore, empty }: LibraryListProps) {
  // Zurück in der Bibliothek (nach „Mehr laden“ und dem Öffnen eines Beitrags): die Liste ist so
  // lang wie zuvor – und das Buch über alle geladenen Beiträge beginnt mit demselben Stand.
  // Die erste Seite wird zuerst um Herausgenommenes bereinigt: Dann passt sie wieder zum Gemerkten,
  // und die lange Liste steht da – ohne den Beitrag, der nicht mehr in der Bibliothek ist.
  const [page, setPage] = useState<{ view: PostPage; from: PostPage; restored: boolean }>(() => {
    const first = withoutTakenOut(initial);
    const known = recallPosts(LIBRARY_HREF, first);
    return { view: known ?? first, from: initial, restored: known !== null };
  });
  const [removed, setRemoved] = useState<Removed | null>(null);
  const [undoing, setUndoing] = useState(false);
  // Entfernen und Zurückholen laufen nacheinander, nie durcheinander.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const known = useRef<PostPage>(page.view);
  const [restored] = useState(page.restored);
  useJumpToRestoredPosition(restored);
  const undoRef = useRef<HTMLButtonElement>(null);
  const focusUndo = useRef(false);
  const toast = useToast();
  const askLogin = useLoginPrompt();

  // Eine neue erste Seite vom Server ersetzt alles, auch das Angebot „Rückgängig“.
  if (page.from !== initial) {
    setPage({ view: withoutTakenOut(initial), from: initial, restored: false });
    setRemoved(null);
  }
  useEffect(() => {
    known.current = page.view;
  }, [page.view]);

  // Nach dem Entfernen liegt der Fokus auf „Rückgängig“ – die Karte, auf der er lag, gibt es nicht mehr.
  useEffect(() => {
    if (!focusUndo.current) return;
    focusUndo.current = false;
    undoRef.current?.focus({ preventScroll: true });
  });

  /** Lädt nach und merkt sich, was <PostList> dadurch zeigt. */
  const more = useCallback(
    async (cursor: string) => {
      const result = await loadMore(cursor);
      if (result.ok) {
        const seen = new Set(known.current.posts.map((post) => post.id));
        known.current = { posts: [...known.current.posts, ...result.posts.filter((post) => !seen.has(post.id))], nextCursor: result.nextCursor };
      }
      return result;
    },
    [loadMore],
  );

  function show(next: PostPage) {
    known.current = next;
    setPage((current) => ({ ...current, view: next }));
  }

  function fail(result: { error: string; needsLogin?: boolean }) {
    if (result.needsLogin) askLogin("Melde dich an, um deine Bibliothek zu sehen.");
    else toast(result.error, { tone: "error" });
  }

  /** Setzt einen Beitrag wieder an seine Stelle. */
  function restore(entry: Removed) {
    const current = known.current;
    if (!current.posts.some((post) => post.id === entry.post.id)) {
      const posts = [...current.posts];
      posts.splice(Math.min(entry.index, posts.length), 0, entry.post);
      show({ posts, nextCursor: current.nextCursor });
    }
    setRemoved((shown) => (shown?.post.id === entry.post.id ? null : shown));
  }

  function remove(post: PostView) {
    const before = known.current;
    const index = before.posts.findIndex((entry) => entry.id === post.id);
    if (index < 0) return;
    const entry: Removed = { post, index };
    // Sofort aus der Liste; lehnt der Server ab, kommt der Beitrag zurück.
    show({ posts: before.posts.filter((item) => item.id !== post.id), nextCursor: before.nextCursor });
    setRemoved(entry);
    focusUndo.current = true;
    queue.current = queue.current.then(async () => {
      try {
        const asked = toggleEpoch();
        const result = await setBookmarkAction(post.id, false);
        if (!result.ok) {
          restore(entry);
          fail(result);
        } else {
          // Auch die Karte desselben Beitrags auf einer gemerkten Seite weiß damit Bescheid.
          rememberToggle("bookmark", post.id, { on: result.bookmarked }, asked);
        }
      } catch (error) {
        restore(entry);
        toast(actionFailureMessage(error), { tone: "error" });
      }
    });
  }

  function undo() {
    if (!removed || undoing) return;
    const entry = removed;
    setUndoing(true);
    queue.current = queue.current.then(async () => {
      try {
        const asked = toggleEpoch();
        const result = await setBookmarkAction(entry.post.id, true);
        if (result.ok) {
          rememberToggle("bookmark", entry.post.id, { on: result.bookmarked }, asked);
          restore(entry);
          // Der Fokus geht zurück auf die Karte, die wieder da ist.
          requestAnimationFrame(() => document.getElementById(`beitrag-${entry.post.id}`)?.focus({ preventScroll: true }));
        } else {
          fail(result);
        }
      } catch (error) {
        toast(actionFailureMessage(error), { tone: "error" });
      } finally {
        setUndoing(false);
      }
    });
  }

  /** Der Tipp auf das Lesezeichen einer Karte gehört der Liste. */
  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest(".post__tools button[aria-pressed]");
    if (!button) return;
    const id = button.closest("article[id^='beitrag-']")?.id.slice("beitrag-".length);
    const post = id ? known.current.posts.find((entry) => entry.id === id) : undefined;
    if (!post) return;
    event.preventDefault();
    event.stopPropagation();
    remove(post);
  }

  return (
    <div className="bibliothek" onClickCapture={onClickCapture}>
      <div className="bibliothek__undo" role="status">
        {removed ? (
          <p className="undo">
            <span>Aus deiner Bibliothek entfernt.</span>
            <button ref={undoRef} type="button" className={buttonClass({ variant: "quiet", size: "s" })} aria-busy={undoing || undefined} aria-disabled={undoing || undefined} onClick={undo}>
              <Icon name="rueckgaengig" />
              Rückgängig
            </button>
          </p>
        ) : null}
      </div>
      <PostList initial={page.view} loadMore={more} pageHref={LIBRARY_HREF} label="Deine Bibliothek" empty={empty} />
    </div>
  );
}
