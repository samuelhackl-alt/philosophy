"use client";

import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { Notice } from "@/components/ui/notice";
import type { ActionResult } from "@/lib/action-result";
import { plural } from "@/lib/format";
import type { PostPage } from "@/server/posts/types";

import { PostCard } from "./post-card";
import { recallPosts, rememberPosts } from "./post-list-memory";

type PostListProps = {
  /** Die erste Seite, vom Server geladen. */
  initial: PostPage;
  /**
   * Lädt die nächste Seite: eine Server Action, der nur noch der Cursor fehlt, z. B.
   * `loadStreamPage.bind(null, "neu")` aus src/app/_actions/stream.ts. Ohne Angabe gibt es
   * kein „Mehr laden“.
   */
  loadMore?: (cursor: string) => Promise<ActionResult<PostPage>>;
  /**
   * Adresse dieser Liste, z. B. `/?tab=neu`. Damit ist „Mehr laden“ auch ohne Skript ein Link:
   * er hängt den Cursor als `vor=<cursor>` an, und die Seite zeigt dann ab dort. Ohne Angabe
   * ist „Mehr laden“ ein Knopf.
   */
  pageHref?: string;
  /** true für Gäste: Resonanz und Bibliothek öffnen die Einladung zum Konto */
  guest?: boolean;
  /** Was die Liste zeigt („Strom“, „Beiträge zum Thema Zeit“) – wird vorgelesen */
  label?: string;
  /** Inhalt für die leere Liste (z. B. <EmptyState>) */
  empty?: ReactNode;
  className?: string;
};

const OFFLINE = "Mehr ließ sich gerade nicht laden. Prüf deine Verbindung und versuch es noch einmal.";

/**
 * Zurück an der alten Stelle einer wiederhergestellten Liste: der Browser stellt die Position
 * gleich nach dem ersten Zeichnen wieder her. Über eine lange Liste soll er dorthin springen,
 * nicht sekundenlang gleiten (base.css lässt Sprünge sonst gleiten) – wie Next.js es bei jedem
 * Seitenwechsel hält. `restored`: die Liste begann mit Gemerktem (post-list-memory.ts).
 */
export function useJumpToRestoredPosition(restored: boolean): void {
  useLayoutEffect(() => {
    if (!restored) return;
    const root = document.documentElement;
    root.style.scrollBehavior = "auto";
    const release = () => root.style.removeProperty("scroll-behavior");
    const timer = window.setTimeout(release, 500);
    return () => {
      window.clearTimeout(timer);
      release();
    };
  }, [restored]);
}

/**
 * Beiträge untereinander, mit „Mehr laden“: die nächste Seite kommt über eine Server Action
 * und wird angehängt – ohne Doppelte, ohne dass die Seite springt. Dieselbe Liste dient dem
 * Denkraum, Themenseiten, Profilen und der Bibliothek; nur der Lader ist ein anderer.
 *
 * Nachgeladenes bleibt gemerkt (post-list-memory.ts): wer einen Beitrag öffnet und zurückgeht,
 * findet die Liste so lang wie zuvor und landet wieder an seiner Stelle.
 */
export function PostList({ initial, loadMore, pageHref, guest = false, label = "Strom", empty, className }: PostListProps) {
  const memoryKey = pageHref ?? label;
  const [state, setState] = useState(() => {
    // Zurück auf der Seite: beginnt die erste Seite wie zuvor, stehen die nachgeladenen Karten
    // schon beim ersten Zeichnen wieder da.
    const known = recallPosts(memoryKey, initial);
    return { posts: known?.posts ?? initial.posts, cursor: known ? known.nextCursor : initial.nextCursor, from: initial, restored: known !== null };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const focusNext = useRef<string | null>(null);
  const loading = useRef(false);
  const askLogin = useLoginPrompt();

  // Eine neue erste Seite vom Server (anderer Reiter, neu geladen) ersetzt alles Nachgeladene.
  if (state.from !== initial) {
    setState({ posts: initial.posts, cursor: initial.nextCursor, from: initial, restored: false });
    setError(null);
    setStatus("");
  }

  useJumpToRestoredPosition(state.restored);

  // Was die Liste zeigt, bleibt für die Rückkehr gemerkt – auch die frische erste Seite: sie
  // überschreibt, was zu einer früheren gehörte.
  useEffect(() => {
    rememberPosts(memoryKey, state.posts, state.cursor);
  }, [memoryKey, state.posts, state.cursor]);

  // Gibt es nach dem Nachladen keinen Knopf mehr, geht der Fokus zum ersten neuen Beitrag.
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(`beitrag-${focusNext.current}`)?.focus({ preventScroll: true });
    focusNext.current = null;
  });

  async function more(event: MouseEvent<HTMLElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const cursor = state.cursor;
    const base = state.from;
    if (!cursor || !loadMore || loading.current) return;
    loading.current = true;
    setBusy(true);
    setError(null);
    try {
      const page = await loadMore(cursor);
      if (!page.ok) {
        if (page.needsLogin) askLogin(page.error);
        else setError(page.error);
        return;
      }
      // Währenddessen kann nichts anderes angehängt worden sein (immer nur ein Nachladen zugleich).
      const seen = new Set(state.posts.map((post) => post.id));
      const fresh = page.posts.filter((post) => !seen.has(post.id));
      setState((current) =>
        // Inzwischen eine andere Liste (Reiter gewechselt)? Dann gehört die Antwort nicht hierher.
        current.from !== base ? current : { ...current, posts: [...current.posts, ...fresh], cursor: page.nextCursor },
      );
      setStatus(fresh.length > 0 ? `${plural(fresh.length, "weiterer Beitrag", "weitere Beiträge")} geladen.` : "Das war alles.");
      if (!page.nextCursor && fresh[0]) focusNext.current = fresh[0].id;
    } catch {
      setError(OFFLINE);
    } finally {
      loading.current = false;
      setBusy(false);
    }
  }

  if (state.posts.length === 0) return <>{empty ?? null}</>;

  const hasMore = Boolean(state.cursor && loadMore);
  const moreClass = buttonClass({ variant: "secondary" });

  return (
    <>
      <section className={cx("stream", className)} aria-label={label}>
        {state.posts.map((post) => (
          <PostCard key={post.id} post={post} guest={guest} />
        ))}
      </section>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {hasMore ? (
        <div className="loadmore">
          {pageHref ? (
            <a className={moreClass} href={`${pageHref}${pageHref.includes("?") ? "&" : "?"}vor=${encodeURIComponent(state.cursor ?? "")}`} aria-busy={busy || undefined} onClick={more}>
              Mehr laden
            </a>
          ) : (
            <button type="button" className={moreClass} aria-busy={busy || undefined} onClick={more}>
              Mehr laden
            </button>
          )}
        </div>
      ) : null}
      <p className="visually-hidden" role="status">
        {status}
      </p>
    </>
  );
}
