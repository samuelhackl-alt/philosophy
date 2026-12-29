"use client";

import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { type ComponentType, createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { loadReplyTargetAction } from "@/app/_actions/compose";
import { forgetAllPosts } from "@/components/post/post-list-memory";
import { forgetAllToggles } from "@/components/social/toggle-memory";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import type { TopicRef } from "@/server/posts/types";

import type { ComposerHandle, ComposerProps, SharedThinkle } from "./composer";
import { DiscardQuestion } from "./discard-question";
import { createDraftStore, DraftContext } from "./drafts";
import { COMPOSE_MODES, COMPOSE_PATH, type ComposeMode, type ComposeQuery, composeLinkQuery, isPlainClick, modeFromHint, type ReplyTarget, type TopicSuggestion } from "./logic";
import { ModeSwitch } from "./mode-switch";
import { createSheetHistory, type HistoryPort } from "./sheet-history";

/** Der Verlauf des Browsers, wie ihn das Blatt braucht (und die Seite /neu). Ohne Adresse bleibt der neue Eintrag auf derselben Seite. */
export const browserHistory: HistoryPort = {
  length: () => window.history.length,
  state: () => window.history.state as unknown,
  href: () => window.location.href,
  push: (state) => window.history.pushState(state, ""),
  back: () => window.history.back(),
  forward: () => window.history.forward(),
};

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
//
// Ist sein Code da, steht er in `loadedComposer` – gefüllt vom Vorwärmen wie vom ersten Laden –, und
// das Blatt zeichnet ihn beim Öffnen direkt. Über next/dynamic allein erschiene beim ersten Öffnen
// zuerst der Platzhalter, auch wenn der Code längst geladen ist: Der Fokus ins Textfeld käme dann
// einen Takt nach dem Tipp, der das Blatt öffnet – und Safari am iPhone zeigt für einen Fokus
// außerhalb einer Berührung keine Tastatur. `LazyComposer` bleibt für die Zeit, in der wirklich
// geladen wird.
let loadedComposer: ComponentType<ComposerProps> | null = null;
const loadComposer = () =>
  import("./composer").then((module) => {
    loadedComposer = module.Composer;
    return module.Composer;
  });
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
type Opening = {
  id: number;
  query: ComposeQuery;
  reply: ReplyState;
  /**
   * Der Composer, wenn sein Code beim Öffnen schon geladen war; sonst `null`, dann lädt
   * `LazyComposer` ihn nach. Die Wahl gilt, solange das Blatt offen ist – ein Wechsel mittendrin
   * baute den Composer samt Aufnahme neu auf.
   */
  ready: ComponentType<ComposerProps> | null;
};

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
 *
 * Das offene Blatt hat einen eigenen Eintrag im Verlauf des Browsers (sheet-history.ts): „Zurück“
 * – am iPhone das Wischen vom Rand – schließt das Blatt wie X und Escape und fragt bei einer
 * Aufnahme genauso „Verwerfen?“, statt die Seite darunter zu wechseln.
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
  const [drafts, setDrafts] = useState(createDraftStore);
  const [sheetHistory] = useState(() => createSheetHistory(browserHistory));
  const viewerId = viewer?.id ?? null;
  const signedIn = viewer !== null;
  const isOpen = opening !== null;

  const close = useCallback(() => {
    setOpening(null);
    setQuestion(null);
    setRecording(false);
  }, []);

  // Wechselt die Seite unter dem Blatt (z. B. über die Suche), geht es zu; Geschriebenes bleibt gemerkt.
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    if (opening) close();
  }

  // Wechselt das Konto (abmelden, als jemand anderes anmelden – ohne dass die Seite neu lädt),
  // beginnt das Gemerkte leer: Angefangenes gehört dem Menschen, der es geschrieben hat.
  const [seenViewer, setSeenViewer] = useState(viewerId);
  if (seenViewer !== viewerId) {
    setSeenViewer(viewerId);
    setDrafts(createDraftStore());
    // Auch die gemerkten Listen: ihre Karten zeigen Resonanz und Bibliothek der vorigen Person –
    // und was die Umschalter sich gemerkt haben (Resonanz, Bibliothek, Folgen).
    forgetAllPosts();
    forgetAllToggles();
    if (opening) close();
  }

  // Der eigene Verlaufseintrag: da, solange das Blatt offen ist. Beim Schließen wird er wieder
  // herausgenommen – nur wenn er noch oben liegt (siehe sheet-history.ts).
  useEffect(() => {
    if (!isOpen) return;
    sheetHistory.claim();
    return () => sheetHistory.release();
  }, [isOpen, sheetHistory]);
  useEffect(() => () => sheetHistory.dispose(), [sheetHistory]);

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
      setOpening({ id, query, reply: query.replyToId ? { state: "loading" } : { state: "none" }, ready: loadedComposer });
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

  // Die Form wechselt nicht, solange eine Aufnahme läuft. Der Umschalter erfährt davon erst einen
  // Durchlauf nach dem Start (`recording`); ein Wechsel genau dazwischen nähme dem Rekorder die
  // Aufnahme weg oder ließe sie verborgen weiterlaufen. Darum fragt der Wechsel selbst die Rekorder.
  const changeMode = useCallback((next: ComposeMode) => {
    if (!handle.current?.capturing()) setMode(next);
  }, []);

  const requestClose = useCallback(() => {
    // „Teilen“ ist unterwegs: Das Blatt bleibt, wie es ist, und fragt nichts. Es schließt gleich von
    // selbst (geteilt) oder zeigt die Meldung des Servers. Früher kam hier „Verwerfen?“ – und wer
    // verwarf, hatte trotzdem veröffentlicht.
    if (handle.current?.sharing()) return;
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

  // „Zurück“ im Browser trifft den Eintrag des Blatts: dieselbe Entscheidung wie bei X und Escape.
  // Ohne Inhalt oder nur mit Text geht das Blatt zu (Text bleibt gemerkt); mit einer Aufnahme
  // bleibt es offen, kehrt auf seinen Eintrag zurück und fragt „Verwerfen?“. Ist „Teilen“ gerade
  // unterwegs, kehrt es ebenfalls zurück – ohne Frage.
  useEffect(() => {
    if (!signedIn) return;
    const onPopState = () => {
      const pop = sheetHistory.popped();
      if (pop === "own" || pop === "other") return;
      if (pop === "left" && handle.current?.sharing()) {
        sheetHistory.restore();
        return;
      }
      if (pop === "left" && handle.current?.content() === "recording") {
        sheetHistory.restore();
        setQuestion("recording");
        return;
      }
      closeFromQuestion();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [signedIn, sheetHistory, closeFromQuestion]);

  const onShared = useCallback(
    (shared: SharedThinkle) => {
      // Strom und Blasenfeld zeigen die neue Thinkle – neu geladen wird aber erst, wenn der Eintrag
      // des Blatts aus dem Verlauf ist und der Router dieses „Zurück“ verarbeitet hat (darum der
      // Aufschub): ein Schritt im Verlauf bricht ein laufendes Neuladen ab.
      sheetHistory.release(() => window.setTimeout(() => router.refresh(), 0));
      close();
      toast("Geteilt", { tone: "success", action: { label: "Ansehen", href: shared.href } });
    },
    [sheetHistory, close, toast, router],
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
      const ComposerView = opening.ready ?? LazyComposer;
      body = (
        <ComposerView
          key={opening.id}
          variant="sheet"
          viewerId={viewerId ?? ""}
          mode={mode}
          topics={topics}
          suggestion={suggestion}
          replyTo={replyTo}
          replyMissing={reply.state === "missing"}
          presetTopicId={replyTo || !query.topicSlug ? null : (topics.find((topic) => topic.slug === query.topicSlug)?.id ?? null)}
          handle={handle}
          onRecordingChange={setRecording}
          holdShare={question !== null}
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
              open={isOpen}
              onClose={requestClose}
              title={wantsReply ? "Antworten" : "Thinkle erstellen"}
              tall
              bare
              className="sheet--compose"
              headCenter={<ModeSwitch mode={mode} onChange={changeMode} locked={recording} />}
              headEnd={<Avatar className="sheet__me" name={viewer.displayName} userId={viewer.id} avatarVersion={viewer.avatarVersion} size={28} label={`Du teilst als ${viewer.displayName}`} />}
            >
              {body}
            </Sheet>
            <DiscardQuestion about={question} onDiscard={discard} onStay={() => setQuestion(null)} onLater={closeFromQuestion} />
          </>
        ) : null}
      </DraftContext.Provider>
    </ComposeContext.Provider>
  );
}
