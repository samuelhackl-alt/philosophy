"use client";

import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { loadReplyTargetAction } from "@/app/_actions/compose";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, Sheet } from "@/components/ui/dialog";
import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { site } from "@/config/site";
import type { TopicRef } from "@/server/posts/types";

import type { ComposerHandle, SharedThinkle } from "./composer";
import { createDraftStore, DraftContext } from "./drafts";
import { COMPOSE_MODES, COMPOSE_PATH, type ComposeMode, type ComposeQuery, composeLinkQuery, isPlainClick, modeFromHint, type ReplyTarget, type TopicSuggestion } from "./logic";
import { ModeSwitch } from "./mode-switch";

/** Wer hier teilt – so viel, wie der Kopf des Blatts zeigt. */
export type ComposeViewer = { id: string; displayName: string; avatarVersion: number | null };

type OpenComposer = (wish?: Partial<ComposeQuery>) => void;

const ComposeContext = createContext<OpenComposer>(() => {});

/**
 * Den Composer von einem Bedienelement aus öffnen:
 *
 *   const openComposer = useComposer();
 *   openComposer({ mode: "audio", replyToId: post.id });
 *
 * Links brauchen das nicht: jeder Link auf `/neu…` öffnet bei Mitgliedern von selbst das Blatt.
 * Gäste bekommen die Einladung, sich anzumelden.
 */
export function useComposer(): OpenComposer {
  return useContext(ComposeContext);
}

/** Platzhalter in der Form des leeren Composers, solange sein Code oder das Gespräch lädt. */
function ComposerPlaceholder() {
  return (
    <div className="composer composer--sheet composer--loading" role="status">
      <span className="visually-hidden">Der Composer wird geladen</span>
      <div className="mode composer__body">
        <div className="blow">
          <Skeleton variant="circle" width={200} height={200} />
        </div>
      </div>
    </div>
  );
}

// Rekorder und Player gehören nicht auf jede Seite: der Composer wird erst geladen, wenn er
// gebraucht wird (und kurz nach dem Laden der Seite schon einmal vorgewärmt).
const loadComposer = () => import("./composer").then((module) => module.Composer);
const LazyComposer = dynamic(loadComposer, { ssr: false, loading: ComposerPlaceholder });

/**
 * Welche Form ein Klick innerhalb eines Links meint: das Element mit `data-compose-art` – oder,
 * in der Einladung des Denkraums (.prompt__modes), die Stelle des Zeichens: Text, Mikrofon, Kamera.
 */
function hintedMode(target: Element, anchor: HTMLAnchorElement): ComposeMode | null {
  const hinted = target.closest("[data-compose-art]");
  if (hinted && anchor.contains(hinted)) return modeFromHint(hinted.getAttribute("data-compose-art"));
  const icon = target.closest(".prompt__modes > *");
  if (!icon || !anchor.contains(icon) || !icon.parentElement) return null;
  return COMPOSE_MODES[Array.from(icon.parentElement.children).indexOf(icon)] ?? null;
}

type ReplyState = { state: "none" } | { state: "loading" } | { state: "ready"; target: ReplyTarget } | { state: "missing" } | { state: "failed" };
type Opening = { id: number; query: ComposeQuery; reply: ReplyState };

type ComposeProviderProps = {
  /** `null` bei Gästen: dann bleiben Links auf /neu einfach Links (und führen zur Anmeldung) */
  viewer: ComposeViewer | null;
  /** alle Themen der Plattform (nur für Mitglieder nötig) */
  topics: TopicRef[];
  /** zuletzt verwendete und gefolgte Themen des Mitglieds – die Vorschläge beim Öffnen */
  ownTopicIds: string[];
  children: ReactNode;
};

/**
 * Steht einmal im Rahmen der App. Öffnet den Composer als Blatt (am iPhone von unten, ab 700 px
 * als Dialog), sobald ein Mitglied einen Link auf `/neu…` einfach anklickt: das „+“ der
 * Tab-Leiste, „Neue Thinkle“, die Einladung im Denkraum, „Mit Audio antworten“. Die Adresse des
 * Links sagt, was gemeint ist (`art`, `antwort`, `thema`). Mit Zusatztaste, für Gäste und ohne
 * JavaScript bleibt der Link ein Link.
 */
export function ComposeProvider({ viewer, topics, ownTopicIds, children }: ComposeProviderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const askLogin = useLoginPrompt();

  const [opening, setOpening] = useState<Opening | null>(null);
  const [mode, setMode] = useState<ComposeMode>("text");
  const [recording, setRecording] = useState(false);
  const [question, setQuestion] = useState<"text" | "recording" | null>(null);
  const handle = useRef<ComposerHandle>(null);
  const counter = useRef(0);
  const [drafts] = useState(createDraftStore);
  const signedIn = viewer !== null;

  const close = useCallback(() => {
    setOpening(null);
    setQuestion(null);
    setRecording(false);
  }, []);

  // Wechselt die Seite (Zurück-Taste), geht das Blatt zu; Geschriebenes bleibt gemerkt.
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    if (opening) close();
  }

  const loadReply = useCallback((id: number, postId: string) => {
    const settle = (reply: ReplyState) => setOpening((current) => (current && current.id === id ? { ...current, reply } : current));
    loadReplyTargetAction(postId)
      .then((target) => settle(target ? { state: "ready", target } : { state: "missing" }))
      .catch(() => settle({ state: "failed" }));
  }, []);

  const open = useCallback(
    (wish: Partial<ComposeQuery> = {}, opener?: HTMLElement | null) => {
      if (!signedIn) {
        askLogin("Um eine Thinkle zu teilen, brauchst du ein Konto.");
        return;
      }
      const query: ComposeQuery = { mode: wish.mode ?? "text", replyToId: wish.replyToId ?? null, topicSlug: wish.topicSlug ?? null };
      // Safari gibt angeklickten Links keinen Fokus – so findet er nach dem Schließen zurück.
      opener?.focus({ preventScroll: true });
      const id = ++counter.current;
      setMode(query.mode);
      setRecording(false);
      setQuestion(null);
      setOpening({ id, query, reply: query.replyToId ? { state: "loading" } : { state: "none" } });
      if (query.replyToId) loadReply(id, query.replyToId);
    },
    [signedIn, askLogin, loadReply],
  );
  const openFromOutside = useCallback<OpenComposer>((wish) => open(wish), [open]);

  // Ein Ohr für alle Links auf /neu – vor next/link, das den Klick sonst als Seitenwechsel nimmt.
  useEffect(() => {
    if (!signedIn) return;
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const anchor = event.target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (!isPlainClick(event, { target: anchor.target, download: anchor.hasAttribute("download") })) return;
      const query = composeLinkQuery(anchor.href, window.location.href);
      // Auf /neu selbst ist der Composer schon die Seite: dort wechselt der Link nur ihre Form.
      if (!query || window.location.pathname === COMPOSE_PATH) return;
      event.preventDefault();
      open({ ...query, mode: hintedMode(event.target, anchor) ?? query.mode }, anchor);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [signedIn, open]);

  // Vorwärmen, sobald der Browser Luft hat: dann öffnet das Blatt ohne Wartezeit.
  useEffect(() => {
    if (!signedIn) return;
    const timer = window.setTimeout(() => void loadComposer().catch(() => {}), 2500);
    return () => window.clearTimeout(timer);
  }, [signedIn]);

  const requestClose = useCallback(() => {
    const content = handle.current?.content() ?? "none";
    if (content === "none") close();
    else setQuestion(content);
  }, [close]);

  // Aus der Rückfrage heraus schließen: erst sie, dann das Blatt. Gingen beide im selben Zug zu,
  // läge die Rückfrage noch über der Seite, wenn das Blatt den Fokus zurückgeben will – und er
  // ginge verloren.
  const closeFromQuestion = useCallback(() => {
    flushSync(() => setQuestion(null));
    close();
  }, [close]);

  const discard = useCallback(() => {
    handle.current?.discard();
    closeFromQuestion();
  }, [closeFromQuestion]);

  const onShared = useCallback(
    (shared: SharedThinkle) => {
      close();
      toast("Geteilt", { tone: "success", action: { label: "Ansehen", href: shared.href } });
      // Strom und Blasenfeld zeigen die neue Thinkle.
      router.refresh();
    },
    [close, toast, router],
  );

  const suggestion = useMemo<TopicSuggestion>(() => ({ matched: [], own: ownTopicIds }), [ownTopicIds]);
  const wantsReply = Boolean(opening?.query.replyToId) && opening?.reply.state !== "missing";

  let body: ReactNode = null;
  if (opening) {
    const { reply, query } = opening;
    if (reply.state === "loading") {
      body = <ComposerPlaceholder />;
    } else if (reply.state === "failed") {
      body = (
        <div className="composer composer--sheet composer--failed">
          <Notice tone="error">Das Gespräch ließ sich gerade nicht laden. Prüf deine Verbindung und versuch es noch einmal.</Notice>
          <Button
            variant="secondary"
            icon="neu"
            onClick={() => {
              if (!query.replyToId) return;
              setOpening({ ...opening, reply: { state: "loading" } });
              loadReply(opening.id, query.replyToId);
            }}
          >
            Noch einmal versuchen
          </Button>
        </div>
      );
    } else {
      const replyTo = reply.state === "ready" ? reply.target : null;
      body = (
        <LazyComposer
          key={opening.id}
          variant="sheet"
          mode={mode}
          topics={topics}
          suggestion={suggestion}
          replyTo={replyTo}
          replyMissing={reply.state === "missing"}
          presetTopicId={replyTo || !query.topicSlug ? null : (topics.find((topic) => topic.slug === query.topicSlug)?.id ?? null)}
          handle={handle}
          onRecordingChange={setRecording}
          onShared={onShared}
          autoFocus
        />
      );
    }
  }

  return (
    <ComposeContext.Provider value={openFromOutside}>
      <DraftContext.Provider value={drafts}>
        {children}
        {viewer ? (
          <>
            <Sheet
              open={opening !== null}
              onClose={requestClose}
              title={wantsReply ? "Antworten" : "Thinkle erstellen"}
              tall
              bare
              className="sheet--compose"
              headCenter={<ModeSwitch mode={mode} onChange={setMode} locked={recording} />}
              headEnd={<Avatar className="sheet__me" name={viewer.displayName} userId={viewer.id} avatarVersion={viewer.avatarVersion} size={28} label={`Du teilst als ${viewer.displayName}`} />}
            >
              {body}
            </Sheet>
            <Dialog
              open={question !== null}
              onClose={() => setQuestion(null)}
              title="Verwerfen?"
              footer={
                <>
                  <Button variant="danger" onClick={discard}>
                    Verwerfen
                  </Button>
                  {question === "recording" ? (
                    <Button variant="secondary" onClick={() => setQuestion(null)}>
                      Zurück zur Aufnahme
                    </Button>
                  ) : (
                    <Button variant="primary" onClick={closeFromQuestion}>
                      Später weiterschreiben
                    </Button>
                  )}
                </>
              }
            >
              <p className="sheet__text">
                {question === "recording"
                  ? "Deine Aufnahme ist noch nicht geteilt. Sie lässt sich nicht aufbewahren: Wenn du jetzt schließt, wird sie gelöscht."
                  : `Dein Text ist noch nicht geteilt. Du kannst ihn verwerfen oder später weiterschreiben – er bleibt hier, solange du ${site.name} geöffnet lässt.`}
              </p>
            </Dialog>
          </>
        ) : null}
      </DraftContext.Provider>
    </ComposeContext.Provider>
  );
}
