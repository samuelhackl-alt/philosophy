"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { startEssayAction } from "@/app/_actions/essays";
import { createThinkleAction } from "@/app/_actions/posts";
import { postNoun, remainingChars } from "@/components/post/post-menu-rules";
import { Avatar } from "@/components/ui/avatar";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { loginHref } from "@/components/ui/login-prompt";
import { limits } from "@/config/site";
import { initialThinkleFormState } from "@/lib/action-result";
import { initialFormState } from "@/lib/form-state";
import { cleanText, countChars, hasVisibleText } from "@/lib/text";
import { useFormAction } from "@/lib/use-form-action";

type ReplyBarProps = {
  /** Beitrag, auf den geantwortet wird */
  postId: string;
  /** Name der Person, der geantwortet wird – für die Beschriftung des Feldes */
  toName: string;
  /** wer antwortet (für das Profilbild) */
  viewer: { id: string; displayName: string; avatarVersion: number | null };
  /** true, wenn der Beitrag ein Essay ist: dann heißt es „auf den Essay antworten“ */
  toEssay?: boolean;
};

/** Sucht den neuen Beitrag im Dokument; er erscheint, sobald der Server die Seite neu geliefert hat. */
export function whenPresent(id: string, timeoutMs: number): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const look = () => {
      const found = document.getElementById(id);
      if (found) resolve(found);
      else if (Date.now() - started > timeoutMs) resolve(null);
      else window.setTimeout(look, 120);
    };
    look();
  });
}

/** Rollt zu einem Beitrag und gibt ihm den Fokus (ohne Animation bei „weniger Bewegung“). */
export function revealPost(element: HTMLElement): void {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  element.focus({ preventScroll: true });
}

/**
 * Wer zum Antworten erst zur Anmeldung muss, findet seinen Text danach wieder: er reist in diesem
 * Tab mit (sessionStorage – nichts davon verlässt das Gerät) und gehört dem Konto, das ihn schrieb.
 */
const CARRY_KEY = "thinkle:antwort";

function carryReply(postId: string, userId: string, text: string): void {
  try {
    window.sessionStorage.setItem(CARRY_KEY, JSON.stringify({ postId, userId, text }));
  } catch {
    /* ohne Speicher (privater Modus, voll) geht es ohne den Text weiter */
  }
}

function takeCarriedReply(postId: string, userId: string): string {
  try {
    const raw = window.sessionStorage.getItem(CARRY_KEY);
    if (!raw) return "";
    const carried: unknown = JSON.parse(raw);
    if (!carried || typeof carried !== "object") return "";
    const { postId: forPost, userId: byUser, text } = carried as Record<string, unknown>;
    if (forPost !== postId || byUser !== userId || typeof text !== "string") return "";
    window.sessionStorage.removeItem(CARRY_KEY);
    return text;
  } catch {
    return "";
  }
}

/**
 * Die Antwortleiste: am iPhone unten angedockt (über dem sicheren Bereich), ab 700 px im Fluss
 * der Seite. Ein Textfeld, das mit dem Text wächst; daneben die anderen Wege zu antworten –
 * Audio, Video (beides öffnet den Composer) und „Replik schreiben“ (ein Essay als Antwort).
 * Nach dem Senden steht die neue Antwort im Gespräch, die Seite rollt zu ihr. Kommt das Senden
 * nicht beim Server an, bleibt der Text im Feld und eine Meldung sagt, was zu tun ist.
 */
export function ReplyBar({ postId, toName, viewer, toEssay = false }: ReplyBarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { state, pending, form, submit } = useFormAction(createThinkleAction, initialThinkleFormState);
  const { state: essayState, pending: essayPending, form: essayForm } = useFormAction(startEssayAction, initialFormState);
  // Ohne Skript kommt die Seite nach einer Ablehnung neu vom Server: der abgeschickte Text steht dann in
  // der Antwort (`values`) und damit wieder im Feld.
  const [text, setText] = useState(state.values?.body ?? "");
  const [announcement, setAnnouncement] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const formId = useId();
  const essayFormId = useId();
  const counterId = useId();
  const messageId = useId();

  // Zählen wie der Server: erst säubern. Nur unsichtbare Zeichen gelten als leer.
  const clean = cleanText(text);
  const used = countChars(clean);
  const remaining = remainingChars(used, limits.thinkleChars);
  const empty = !hasVisibleText(clean);

  // Das Feld kommt vom Server: Wer bei langsamer Verbindung schon tippt, bevor die Skripte geladen
  // sind, behält seinen Text – sonst schriebe der nächste Durchlauf den leeren Stand ins Feld zurück.
  // Kommt jemand gerade von der Anmeldung zurück, steht hier wieder, was vorher geschrieben war.
  useLayoutEffect(() => {
    const typed = (fieldRef.current?.value ?? "") || takeCarriedReply(postId, viewer.id);
    if (typed !== "") setText((known) => (known === "" ? typed : known));
  }, [postId, viewer.id]);

  // Das Feld wächst mit dem Text (bis zur Höchsthöhe aus dem Stylesheet, dann rollt es).
  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight + 2}px`;
  }, [text]);

  // Nach dem Teilen: Feld leeren, Seite neu laden lassen, zur neuen Antwort rollen, ansagen.
  const [handled, setHandled] = useState(state);
  if (handled !== state) {
    setHandled(state);
    if (state.ok) {
      setText("");
      setLocalError(null);
    }
  }
  useEffect(() => {
    if (!state.ok || !state.postId) return;
    let cancelled = false;
    const id = `beitrag-${state.postId}`;
    void (async () => {
      // Die Server Action liefert die neue Seite meist gleich mit; sonst hilft das Neuladen nach.
      let element = await whenPresent(id, 600);
      if (!element && !cancelled) {
        router.refresh();
        element = await whenPresent(id, 6000);
      }
      if (cancelled) return;
      if (element) {
        revealPost(element);
        setAnnouncement("Deine Antwort steht im Gespräch.");
      } else {
        setAnnouncement("Deine Antwort ist geteilt. Lade die Seite neu, um sie zu sehen.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [state, router]);

  // Bildschirm-Keyboard (iOS): die angedockte Leiste rückt über die verdeckte Fläche.
  useEffect(() => {
    const viewport = window.visualViewport;
    const bar = barRef.current;
    if (!viewport || !bar) return;
    const update = () => {
      const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      bar.style.setProperty("--kb", covered > 80 ? `${Math.round(covered)}px` : "0px");
    };
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (pending) {
      event.preventDefault();
      return;
    }
    if (empty) {
      event.preventDefault();
      setLocalError("Schreib erst ein paar Worte – eine leere Antwort lässt sich nicht teilen.");
      fieldRef.current?.focus();
      return;
    }
    if (remaining.over) {
      event.preventDefault();
      setLocalError(`Deine Antwort ist ${-remaining.left} Zeichen zu lang. Kürze sie oder schreib eine Replik – dort ist Platz.`);
      fieldRef.current?.focus();
      return;
    }
    setLocalError(null);
    setAnnouncement("");
    submit(event);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Cmd/Strg + Eingabe sendet; die Eingabetaste allein macht eine neue Zeile.
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  const error = localError ?? (!state.ok && state.message ? state.message : null) ?? (!essayState.ok && essayState.message ? essayState.message : null);
  const target = toEssay ? postNoun({ kind: "essay", isReply: false, agentRole: null }).dative : null;
  // Die Sitzung ist weg (abgelaufen, woanders abgemeldet): der Weg zur Anmeldung steht gleich dabei.
  const needsLogin = !localError && !state.ok && Boolean(state.needsLogin);

  return (
    <div ref={barRef} className={cx("replybar", !empty && "replybar--typing")} id="antworten-feld">
      {error ? (
        <p className={cx("replybar__msg", needsLogin && "replybar__msg--login")} id={messageId} role="alert">
          <Icon name="warnung" />
          <span>
            {error}
            {needsLogin ? (
              <>
                {" "}
                <Link className="link" href={loginHref(`${pathname}#antworten-feld`)} onClick={() => carryReply(postId, viewer.id, text)} prefetch={false}>
                  Anmelden
                </Link>
              </>
            ) : null}
          </span>
        </p>
      ) : null}
      <form {...form} id={formId} className="replybar__form" onSubmit={onSubmit} aria-label={`Auf ${target ?? toName} antworten`}>
        <input type="hidden" name="kind" value="text" />
        <input type="hidden" name="replyToId" value={postId} />
        {/* Das Konto, für das die Leiste gezeichnet wurde: Der Server teilt nicht unter einem anderen (zweiter Tab, anderes Konto). */}
        <input type="hidden" name="viewerId" value={viewer.id} />
        <Avatar name={viewer.displayName} userId={viewer.id} avatarVersion={viewer.avatarVersion} size={32} />
        <textarea
          ref={fieldRef}
          className="replybar__input"
          name="body"
          rows={1}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (localError) setLocalError(null);
          }}
          onKeyDown={onKeyDown}
          placeholder="Antworten …"
          aria-label={`Antwort an ${toName} als Text schreiben`}
          aria-describedby={cx(remaining.show && counterId, error && messageId) || undefined}
          aria-invalid={remaining.over || undefined}
          autoComplete="off"
          enterKeyHint="enter"
        />
        {remaining.show ? (
          <span className={cx("replybar__count", "num", remaining.over && "replybar__count--over")} id={counterId}>
            <span aria-hidden="true">{remaining.left}</span>
            <span className="visually-hidden">{remaining.over ? `${-remaining.left} Zeichen zu viel` : `noch ${remaining.left} Zeichen`}</span>
          </span>
        ) : null}
        <button type="submit" className="replybar__send" aria-label="Antwort teilen" aria-busy={pending || undefined} aria-disabled={pending || undefined} title="Antwort teilen (Strg oder ⌘ + Enter)">
          <Icon name="pfeil" />
        </button>
        <span className="replybar__alt">
          <Link className="replybar__way" href={`/neu?antwort=${encodeURIComponent(postId)}&art=audio`} aria-label="Mit Audio antworten" prefetch={false}>
            <Icon name="mic" />
            <span>Audio</span>
          </Link>
          <Link className="replybar__way" href={`/neu?antwort=${encodeURIComponent(postId)}&art=video`} aria-label="Mit Video antworten" prefetch={false}>
            <Icon name="video" />
            <span>Video</span>
          </Link>
          {/* gehört zum zweiten Formular unten: beginnt einen Essay als Antwort */}
          <button type="submit" form={essayFormId} className="replybar__way" aria-label="Replik schreiben: mit einem Essay antworten" aria-busy={essayPending || undefined} title="Mit einem Essay antworten">
            <Icon name="essay" />
            <span>Replik schreiben</span>
          </button>
        </span>
      </form>
      <form {...essayForm} id={essayFormId} hidden>
        <input type="hidden" name="replyToId" value={postId} />
      </form>
      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
