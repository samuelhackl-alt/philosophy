"use client";

import { NodeSelection } from "@tiptap/pm/state";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { discardEssayChangesAction, publishEssayAction, unpublishEssayAction } from "@/app/_actions/essays";
import { deletePostAction } from "@/app/_actions/posts";
import { forgetPost, restorePost } from "@/components/post/post-list-memory";
import { Button, LinkButton } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Menu, MenuButton, MenuLink, MenuSeparator } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { limits } from "@/config/site";
import { type EssayDoc, type EssayPublishIssue, essayStats } from "@/lib/essay";
import { formatDate, formatDateTime } from "@/lib/format";
import { countChars, excerpt } from "@/lib/text";
import type { EssayEditState } from "@/server/essays/types";
import type { PostView, TopicRef } from "@/server/posts/types";

import { FootnoteDialog, LinkDialog } from "./dialogs";
import { essayExtensions } from "./extensions";
import { hasUnsavedWork, publishChecklist, publishMode, publishWording, saveLabel, serializeEditorDoc, statsLine, tidyPastedHtml } from "./logic";
import { PublishSheet } from "./publish-sheet";
import { Toolbar } from "./toolbar";
import { type DraftSource, type SavedInfo, useAutosave } from "./use-autosave";

type EssayEditorProps = {
  initial: EssayEditState;
  topics: TopicRef[];
  /** seit wann der öffentliche Stand gilt (letzte Veröffentlichung); `null`, wenn es keinen gibt */
  publicSince: number | null;
  /** Kennung des Platzes in der oberen Leiste (`backTools` der Seite), in den die Knöpfe kommen */
  slotId: string;
};

type Meta = Pick<EssayEditState, "status" | "slug" | "publicHref" | "hasUnpublishedChanges">;
type DocInfo = { doc: EssayDoc; wordCount: number; readingMinutes: number };
type Confirm = "unpublish" | "discard" | "delete" | null;

const NETWORK = "Keine Verbindung zum Server. Prüf deine Verbindung und versuch es noch einmal.";
const noSubscription = () => () => {};

/** Was ein Beitrag in einem Satz heißt: Titel des Essays, Anfang der Thinkle oder die Art der Aufnahme. */
function postLabel(post: PostView): string {
  if (post.essay?.title) return `„${post.essay.title}“`;
  const text = excerpt(post.body, 90);
  if (text) return `„${text}“`;
  return post.kind === "audio" ? "eine Audio-Thinkle" : post.kind === "video" ? "eine Video-Thinkle" : "eine Thinkle";
}

/**
 * Der Essay-Editor: Titel, Untertitel, Text mit Werkzeugleiste, von selbst gespeichert.
 * Ein veröffentlichter Essay wird als Arbeitsfassung bearbeitet – öffentlich wird erst, was
 * ausdrücklich veröffentlicht wird.
 */
export function EssayEditor({ initial, topics, publicSince, slotId }: EssayEditorProps) {
  const router = useRouter();
  const toast = useToast();

  const [title, setTitle] = useState(initial.title);
  const [subtitle, setSubtitle] = useState(initial.subtitle);
  const [topicIds, setTopicIds] = useState(initial.topicIds);
  const [meta, setMeta] = useState<Meta>({ status: initial.status, slug: initial.slug, publicHref: initial.publicHref, hasUnpublishedChanges: initial.hasUnpublishedChanges });
  const [info, setInfo] = useState<DocInfo>({ doc: initial.doc, wordCount: initial.wordCount, readingMinutes: initial.readingMinutes });

  const [linkDialog, setLinkDialog] = useState<{ open: boolean; href: string }>({ open: false, href: "" });
  const [noteDialog, setNoteDialog] = useState<{ open: boolean; pos: number | null; text: string }>({ open: false, pos: null, text: "" });
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [serverIssues, setServerIssues] = useState<EssayPublishIssue[]>([]);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<EssayEditState | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [leave, setLeave] = useState<string | null>(null);

  const titleRef = useRef<HTMLTextAreaElement>(null);
  const subtitleRef = useRef<HTMLTextAreaElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const infoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Der Inhalt, wie er jetzt gilt – gelesen von Abläufen, die nicht auf ein neues Rendern warten.
  const live = useRef({ title: initial.title, subtitle: initial.subtitle, topicIds: initial.topicIds, doc: initial.doc, docJson: JSON.stringify(initial.doc) });

  /* ───────────── Speichern ───────────── */

  const getDraft = useCallback<DraftSource>(() => {
    const editor = editorRef.current;
    if (editor && !editor.isDestroyed) {
      const parsed = serializeEditorDoc(editor.getJSON());
      if (!parsed.ok) return { ok: false, message: parsed.error };
      live.current.doc = parsed.doc;
      live.current.docJson = parsed.json;
    }
    const { title: currentTitle, subtitle: currentSubtitle, docJson, topicIds: currentTopics } = live.current;
    return { ok: true, draft: { title: currentTitle, subtitle: currentSubtitle, docJson, topicIds: currentTopics } };
  }, []);

  const onSaved = useCallback((saved: SavedInfo) => {
    setMeta((previous) => (previous.hasUnpublishedChanges === saved.hasUnpublishedChanges ? previous : { ...previous, hasUnpublishedChanges: saved.hasUnpublishedChanges }));
  }, []);

  const onConflict = useCallback((current: EssayEditState) => {
    setConflict(current);
    setConflictOpen(true);
  }, []);

  const autosave = useAutosave({ postId: initial.id, initialRevision: initial.revision, initialSavedAt: initial.savedAt, getDraft, onSaved, onConflict });
  const { touch, flush, baseline, verify, resume, release, current: currentSave, revision: currentRevision } = autosave;
  const view = autosave.view;

  /** Wörter, Lesezeit und Prüfliste folgen dem Text mit kleiner Verzögerung – nicht bei jedem Tastendruck. */
  const refreshInfo = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return;
    const parsed = serializeEditorDoc(editor.getJSON());
    if (!parsed.ok) return;
    live.current.doc = parsed.doc;
    live.current.docJson = parsed.json;
    setInfo({ doc: parsed.doc, ...essayStats(parsed.doc) });
  }, []);

  const onTextChanged = useCallback(() => {
    touch();
    if (infoTimer.current !== null) clearTimeout(infoTimer.current);
    infoTimer.current = setTimeout(refreshInfo, 250);
  }, [refreshInfo, touch]);

  /* ───────────── Editor ───────────── */

  const openLink = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || editor.isActive("codeBlock")) return;
    const href = editor.getAttributes("link").href;
    setLinkDialog({ open: true, href: typeof href === "string" ? href : "" });
  }, []);

  const openFootnote = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || editor.isActive("codeBlock")) return;
    const { selection } = editor.state;
    if (selection instanceof NodeSelection && selection.node.type.name === "footnote") {
      setNoteDialog({ open: true, pos: selection.from, text: String(selection.node.attrs.text ?? "") });
    } else {
      setNoteDialog({ open: true, pos: null, text: "" });
    }
  }, []);

  const handlers = useRef<{ openLink: () => void; openFootnote: () => void; flush: typeof flush; onTextChanged: () => void; loadState: (state: EssayEditState) => void }>({
    openLink,
    openFootnote,
    flush,
    onTextChanged,
    loadState: () => {},
  });
  useEffect(() => {
    handlers.current = { openLink, openFootnote, flush, onTextChanged, loadState };
  });

  const extensions = useMemo(
    () =>
      essayExtensions(
        {
          onLink: () => handlers.current.openLink(),
          onFootnote: () => handlers.current.openFootnote(),
          onSave: () => void handlers.current.flush({ requested: true }),
        },
        "Schreib los. Ein Essay darf sich Zeit nehmen.",
      ),
    [],
  );

  const editor = useEditor({
    extensions,
    content: initial.doc,
    // Der Editor entsteht erst im Browser; TipTap fügt kein eigenes <style> ein (CSP) – die
    // Grundregeln stehen in src/styles/editor.css.
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    injectCSS: false,
    editorProps: {
      attributes: {
        class: "prose essay__text edtext__prose",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": "Text des Essays",
        spellcheck: "true",
      },
      // Eingefügtes behält nur, was das Dokument kennt; fremde Überschriften werden auf zwei Ebenen abgebildet.
      transformPastedHTML: tidyPastedHtml,
      scrollMargin: { top: 96, bottom: 132, left: 0, right: 0 },
      scrollThreshold: { top: 96, bottom: 132, left: 0, right: 0 },
      handleClickOn: (_view, _pos, node, nodePos) => {
        if (node.type.name !== "footnote") return false;
        setNoteDialog({ open: true, pos: nodePos, text: String(node.attrs.text ?? "") });
        return true;
      },
      handleKeyDown: (editorView, event) => {
        const { selection } = editorView.state;
        if (event.key === "Enter" && selection instanceof NodeSelection && selection.node.type.name === "footnote") {
          setNoteDialog({ open: true, pos: selection.from, text: String(selection.node.attrs.text ?? "") });
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor: created }) => {
      editorRef.current = created;
      // Was der Editor aus dem gespeicherten Dokument macht, gilt als gespeichert: so löst das
      // bloße Öffnen nie ein Speichern aus.
      const parsed = serializeEditorDoc(created.getJSON());
      if (parsed.ok) {
        live.current.doc = parsed.doc;
        live.current.docJson = parsed.json;
      }
      baseline({ title: live.current.title, subtitle: live.current.subtitle, docJson: live.current.docJson, topicIds: live.current.topicIds }, currentRevision(), initial.savedAt);
      // Zeigt der Browser beim Zurückgehen eine ältere Seite, steht hier ein alter Stand: nachfragen
      // und die neuere Fassung laden, bevor jemand auf dem alten weiterschreibt.
      verify({ title: initial.title, subtitle: initial.subtitle, docJson: JSON.stringify(initial.doc), topicIds: initial.topicIds }, (current) => handlers.current.loadState(current));
    },
    onUpdate: () => handlers.current.onTextChanged(),
    onBlur: () => void handlers.current.flush(),
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useEffect(
    () => () => {
      if (infoTimer.current !== null) clearTimeout(infoTimer.current);
    },
    [],
  );

  /* ───────────── Titel und Untertitel ───────────── */

  // Die Felder wachsen mit ihrem Text (ältere Safari kennen `field-sizing` noch nicht).
  useLayoutEffect(() => {
    const grow = () => {
      for (const field of [titleRef.current, subtitleRef.current]) {
        if (!field) continue;
        field.style.height = "auto";
        field.style.height = `${field.scrollHeight}px`;
      }
    };
    grow();
    window.addEventListener("resize", grow);
    return () => window.removeEventListener("resize", grow);
  }, [title, subtitle]);

  function changeTitle(value: string) {
    const clean = value.replace(/\s*\n\s*/g, " ");
    live.current.title = clean;
    setTitle(clean);
    touch();
  }

  function changeSubtitle(value: string) {
    const clean = value.replace(/\s*\n\s*/g, " ");
    live.current.subtitle = clean;
    setSubtitle(clean);
    touch();
  }

  function changeTopics(ids: string[]) {
    live.current.topicIds = ids;
    setTopicIds(ids);
    setServerIssues([]);
    setPublishError(null);
    touch();
  }

  // Eingabe im Titel führt weiter zum Untertitel, von dort in den Text.
  function onHeadKey(event: KeyboardEvent<HTMLTextAreaElement>, next: "subtitle" | "text") {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (next === "subtitle") {
      subtitleRef.current?.focus();
      return;
    }
    const instance = editorRef.current;
    if (!instance || instance.isDestroyed) return;
    // Sofort in den Text (der Befehl von TipTap wartet ein Bild ab – wer schnell tippt, schriebe sonst im Untertitel weiter).
    instance.view.focus();
    instance.commands.focus("start");
  }

  /* ───────────── Werkzeugleiste über dem Bildschirm-Keyboard ───────────── */

  useEffect(() => {
    const viewport = window.visualViewport;
    const bar = barRef.current;
    if (!viewport || !bar) return;
    const place = () => {
      // Am iPhone verkleinert das Keyboard nur den sichtbaren Ausschnitt; die Leiste rückt um die verdeckte Höhe hoch.
      const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      const open = covered > 80;
      bar.style.setProperty("--kb", open ? `${Math.round(covered)}px` : "0px");
      bar.toggleAttribute("data-keyboard", open);
    };
    place();
    viewport.addEventListener("resize", place);
    viewport.addEventListener("scroll", place);
    return () => {
      viewport.removeEventListener("resize", place);
      viewport.removeEventListener("scroll", place);
    };
  }, []);

  /* ───────────── Verlassen ───────────── */

  const leaving = useRef(false);

  // Ein Link innerhalb der App, solange etwas ungespeichert ist: erst speichern, dann gehen.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (leaving.current || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download") || anchor.closest(".ProseMirror")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return; // fremde Seiten: der Browser fragt selbst nach
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (!hasUnsavedWork(currentSave())) return;
      event.preventDefault();
      event.stopPropagation();
      const href = `${url.pathname}${url.search}${url.hash}`;
      void flush({ untilClean: true }).then((saved) => {
        if (saved) router.push(href);
        else setLeave(href);
      });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [currentSave, flush, router]);

  function leaveAnyway() {
    if (!leave) return;
    leaving.current = true;
    release();
    router.push(leave);
  }

  /* ───────────── Link und Fußnote ───────────── */

  function applyLink(href: string, typed: string) {
    const instance = editorRef.current;
    setLinkDialog({ open: false, href: "" });
    if (!instance) return;
    if (instance.state.selection.empty && !instance.isActive("link")) {
      // Nichts markiert: die Adresse selbst wird zum verlinkten Text.
      instance
        .chain()
        .focus()
        .insertContent({ type: "text", text: typed, marks: [{ type: "link", attrs: { href } }] })
        .run();
    } else {
      instance.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
  }

  function removeLink() {
    setLinkDialog({ open: false, href: "" });
    editorRef.current?.chain().focus().extendMarkRange("link").unsetLink().run();
  }

  function applyFootnote(text: string) {
    const instance = editorRef.current;
    const pos = noteDialog.pos;
    setNoteDialog({ open: false, pos: null, text: "" });
    if (!instance) return;
    if (pos === null) {
      // Die Ziffer steht hinter der markierten Stelle.
      const end = instance.state.selection.to;
      instance.chain().focus().setTextSelection(end).insertContent({ type: "footnote", attrs: { text } }).run();
    } else {
      instance
        .chain()
        .focus()
        .command(({ tr }) => {
          if (tr.doc.nodeAt(pos)?.type.name !== "footnote") return false;
          tr.setNodeAttribute(pos, "text", text);
          return true;
        })
        .run();
    }
  }

  function removeFootnote() {
    const instance = editorRef.current;
    const pos = noteDialog.pos;
    setNoteDialog({ open: false, pos: null, text: "" });
    if (!instance || pos === null || instance.state.doc.nodeAt(pos)?.type.name !== "footnote") return;
    instance
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + 1 })
      .run();
  }

  /* ───────────── Eine andere Fassung laden (Verwerfen, Konflikt) ───────────── */

  function loadState(state: EssayEditState) {
    live.current.title = state.title;
    live.current.subtitle = state.subtitle;
    live.current.topicIds = state.topicIds;
    live.current.doc = state.doc;
    live.current.docJson = JSON.stringify(state.doc);
    setTitle(state.title);
    setSubtitle(state.subtitle);
    setTopicIds(state.topicIds);
    setMeta({ status: state.status, slug: state.slug, publicHref: state.publicHref, hasUnpublishedChanges: state.hasUnpublishedChanges });

    const instance = editorRef.current;
    if (instance && !instance.isDestroyed) {
      instance.commands.setContent(state.doc, { emitUpdate: false });
      const parsed = serializeEditorDoc(instance.getJSON());
      if (parsed.ok) {
        live.current.doc = parsed.doc;
        live.current.docJson = parsed.json;
      }
    }
    setInfo({ doc: live.current.doc, ...essayStats(live.current.doc) });
    baseline({ title: state.title, subtitle: state.subtitle, docJson: live.current.docJson, topicIds: state.topicIds }, state.revision, state.savedAt);
    setConflict(null);
    setConflictOpen(false);
  }

  function retry() {
    if (view.kind === "error" && view.code === "conflict" && conflict) setConflictOpen(true);
    else void flush({ requested: true });
  }

  function keepMine() {
    if (!conflict) return;
    const base = conflict.revision;
    setConflict(null);
    setConflictOpen(false);
    void resume(base);
  }

  /* ───────────── Veröffentlichen ───────────── */

  const checklist = useMemo(
    () => publishChecklist({ title, subtitle, doc: info.doc, topicCount: topicIds.length }, serverIssues),
    [title, subtitle, info.doc, topicIds.length, serverIssues],
  );

  function openPublish() {
    if (infoTimer.current !== null) clearTimeout(infoTimer.current);
    refreshInfo();
    setPublishError(null);
    setServerIssues([]);
    setPublishOpen(true);
  }

  async function publish() {
    setPublishBusy(true);
    setPublishError(null);
    setServerIssues([]);
    const saved = await flush({ untilClean: true });
    if (!saved) {
      const state = currentSave();
      setPublishBusy(false);
      setPublishError(`Der Essay ließ sich nicht speichern und wurde deshalb nicht veröffentlicht. ${state.kind === "error" ? state.message : "Versuch es gleich noch einmal."}`);
      return;
    }
    let result: Awaited<ReturnType<typeof publishEssayAction>>;
    try {
      result = await publishEssayAction(initial.id, currentRevision());
    } catch {
      setPublishBusy(false);
      setPublishError(NETWORK);
      return;
    }
    if (result.ok) {
      // War der Essay in dieser Seite zurückgezogen worden, dürfen Listen ihn wieder zeigen.
      restorePost(initial.id);
      leaving.current = true;
      release();
      // Ein zurückgezogener Essay ist danach „wieder öffentlich“ – Änderungen an einem öffentlichen Text gab es nicht.
      toast(publishWording(result.firstPublication ? "first" : publishMode(meta)).done, { tone: "success" });
      router.push(result.href);
      return;
    }
    setPublishBusy(false);
    if ("issues" in result && result.issues.length > 0) {
      setServerIssues(result.issues);
      setPublishError("Noch nicht alles erfüllt. Die Liste zeigt, was fehlt.");
    } else {
      setPublishError(result.error);
    }
  }

  /* ───────────── Zurück in die Entwürfe, Verwerfen, Löschen ───────────── */

  function ask(what: Exclude<Confirm, null>) {
    setConfirmError(null);
    setConfirm(what);
  }

  async function runConfirmed() {
    if (!confirm || confirmBusy) return;
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      if (confirm === "unpublish") {
        const result = await unpublishEssayAction(initial.id);
        if (!result.ok) throw new Error(result.error);
        // Listen, die sich für „Zurück“ etwas gemerkt haben, zeigen den Essay nicht weiter als öffentlich.
        forgetPost(initial.id);
        setMeta((previous) => ({ ...previous, status: "draft", publicHref: null, hasUnpublishedChanges: false }));
        toast("Der Essay liegt wieder in den Entwürfen.", { tone: "success" });
      } else if (confirm === "discard") {
        // Erst zu Ende speichern, damit kein laufendes Speichern das Verwerfen überholt.
        await flush({ untilClean: true });
        const result = await discardEssayChangesAction(initial.id);
        if (!result.ok) throw new Error(result.error);
        loadState(result.state);
        toast("Die Änderungen sind verworfen. Hier steht wieder der öffentliche Text.");
      } else {
        const result = await deletePostAction(initial.id);
        if (!result.ok) throw new Error(result.error);
        forgetPost(initial.id);
        leaving.current = true;
        release();
        toast("Der Essay ist gelöscht.");
        router.push("/entwuerfe");
        return;
      }
      setConfirm(null);
    } catch (error) {
      // Meldungen des Servers sind schon für Menschen geschrieben; alles andere ist die Verbindung.
      setConfirmError(error instanceof Error && error.message && !/fetch|network|failed/i.test(error.message) ? error.message : NETWORK);
    } finally {
      setConfirmBusy(false);
    }
  }

  /* ───────────── Ansicht ───────────── */

  const slot = useSyncExternalStore(
    noSubscription,
    () => document.getElementById(slotId),
    () => null,
  );

  const isPublished = meta.status === "published";
  const isHidden = meta.status === "hidden";
  const changed = isPublished && (meta.hasUnpublishedChanges || view.kind !== "saved");
  const titleLength = countChars(title);
  const subtitleLength = countChars(subtitle);
  const error = view.kind === "error" ? view : null;

  const topTools = (
    <>
      {isHidden ? null : isPublished && !changed && meta.publicHref ? (
        <LinkButton href={meta.publicHref} size="s" iconEnd="pfeil">
          Ansehen
        </LinkButton>
      ) : (
        <Button variant="primary" size="s" onClick={openPublish}>
          {isPublished ? "Änderungen veröffentlichen" : "Veröffentlichen"}
        </Button>
      )}
      <Menu label="Mehr zu diesem Essay" trigger={<Icon name="mehr" />} triggerClassName="iconbtn">
        {isPublished && meta.publicHref && changed ? (
          <MenuLink href={meta.publicHref} icon="essay">
            Öffentlichen Stand ansehen
          </MenuLink>
        ) : null}
        {isPublished && meta.hasUnpublishedChanges ? (
          <MenuButton icon="rueckgaengig" onClick={() => ask("discard")}>
            Änderungen verwerfen
          </MenuButton>
        ) : null}
        {isPublished ? (
          <MenuButton icon="entwuerfe" onClick={() => ask("unpublish")}>
            Zurück in die Entwürfe
          </MenuButton>
        ) : null}
        <MenuLink href="/entwuerfe" icon="entwuerfe">
          Alle Entwürfe
        </MenuLink>
        <MenuSeparator />
        <MenuButton icon="loeschen" danger onClick={() => ask("delete")}>
          Löschen
        </MenuButton>
      </Menu>
    </>
  );

  const confirmCopy: Record<Exclude<Confirm, null>, { title: string; text: string; action: string; danger: boolean }> = {
    unpublish: {
      title: "Zurück in die Entwürfe?",
      text: "Der Essay ist dann nicht mehr öffentlich und nicht mehr zu finden. Text, Adresse und Datum bleiben erhalten – du kannst ihn später wieder veröffentlichen. Antworten bleiben stehen.",
      action: "Zurück in die Entwürfe",
      danger: false,
    },
    discard: {
      title: "Änderungen verwerfen?",
      text: "Deine Arbeitsfassung wird durch den öffentlichen Text ersetzt. Was du seit der letzten Veröffentlichung geändert hast, geht verloren.",
      action: "Änderungen verwerfen",
      danger: true,
    },
    delete: {
      title: "Essay löschen?",
      text: isPublished ? "Der Essay verschwindet für alle – samt Entwurf. Das lässt sich nicht rückgängig machen." : "Der Entwurf wird endgültig gelöscht. Das lässt sich nicht rückgängig machen.",
      action: "Löschen",
      danger: true,
    },
  };
  const asked = confirm ? confirmCopy[confirm] : null;

  return (
    <div className="editor">
      {slot ? createPortal(topTools, slot) : null}

      {/* Steht im Dokument vorn: am Mac klebt sie oben, am Telefon liegt sie über dem Keyboard. */}
      <div ref={barRef} className="edbar">
        {error ? (
          <div className="edbar__alert">
            <Icon name="warnung" size="s" />
            <p>{error.message}</p>
          </div>
        ) : null}
        <div className="edbar__row">
          <Toolbar editor={editor} onLink={openLink} onFootnote={openFootnote} />
          <div className="edbar__info">
            <span className="edstate" data-kind={view.kind} title={view.kind === "saved" ? `Zuletzt gespeichert: ${formatDateTime(view.savedAt)}` : undefined}>
              <span className="edstate__dot" aria-hidden="true" />
              <span>{saveLabel(view)}</span>
              {error ? (
                <button type="button" className="edstate__retry" onClick={retry}>
                  {error.code === "conflict" ? "Fassung wählen" : "Erneut versuchen"}
                </button>
              ) : null}
            </span>
            <span className="edstats">{statsLine(info.wordCount, info.readingMinutes)}</span>
          </div>
        </div>
      </div>

      <div className="edmeta">
        <p className="edmeta__line">
          <span className={cx("edmeta__state", isHidden && "edmeta__state--danger")}>{isHidden ? "Ausgeblendet" : isPublished ? "Veröffentlicht" : "Entwurf"}</span>
          {/* Der Umfang steht am Telefon in der Leiste über dem Keyboard, mit Maus und Tastatur hier. */}
          <span className="edmeta__stats">{statsLine(info.wordCount, info.readingMinutes)}</span>
        </p>
        {initial.replyTo ? (
          <span className="edmeta__ctx">
            <Icon name="antwort" size="xs" />
            <span>
              Replik auf <Link href={initial.replyTo.href}>{postLabel(initial.replyTo)}</Link> von {initial.replyTo.author.displayName}
            </span>
          </span>
        ) : initial.parentRemoved ? (
          <span className="edmeta__ctx">
            <Icon name="antwort" size="xs" />
            <span>Replik – der Beitrag, auf den sie antwortet, ist nicht mehr verfügbar.</span>
          </span>
        ) : null}
        {initial.origin ? (
          <span className="edmeta__ctx">
            <Icon name="text" size="xs" />
            <span>
              Ausgebaut aus einer Thinkle: <Link href={initial.origin.href}>{postLabel(initial.origin)}</Link>
            </span>
          </span>
        ) : null}
      </div>

      {isHidden ? (
        <div className="ednote ednote--danger">
          <Icon name="verborgen" />
          <div>
            <p>
              <strong>Die Moderation hat diesen Essay ausgeblendet.</strong> Er ist nicht öffentlich sichtbar.
              {initial.hiddenReason ? ` Grund: ${initial.hiddenReason}` : ""}
            </p>
            <p>Du kannst den Text weiter bearbeiten und löschen. Veröffentlichen lässt er sich nicht, solange die Ausblendung gilt.</p>
          </div>
        </div>
      ) : isPublished ? (
        <div className="ednote">
          <Icon name="sichtbar" />
          <div>
            <p>
              {publicSince ? `Öffentlich ist der Stand vom ${formatDate(publicSince)}. ` : "Dieser Essay ist öffentlich. "}
              {meta.hasUnpublishedChanges
                ? "Deine Änderungen hier sind noch nicht öffentlich."
                : "Was du hier änderst, bleibt eine Arbeitsfassung, bis du es veröffentlichst."}
            </p>
            {meta.hasUnpublishedChanges ? (
              <div className="ednote__actions">
                <Button variant="primary" size="s" onClick={openPublish}>
                  Änderungen veröffentlichen
                </Button>
                <Button size="s" onClick={() => ask("discard")}>
                  Änderungen verwerfen
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : meta.slug ? (
        <div className="ednote">
          <Icon name="info" />
          <div>
            <p>Dieser Essay war schon einmal veröffentlicht und liegt wieder in den Entwürfen. Wenn du ihn veröffentlichst, erscheint er unter seiner alten Adresse.</p>
          </div>
        </div>
      ) : null}

      <div className="edhead">
        <label className="visually-hidden" htmlFor="essay-title">
          Titel
        </label>
        <textarea
          ref={titleRef}
          id="essay-title"
          className="edtitle"
          rows={1}
          value={title}
          maxLength={limits.essayTitleChars}
          placeholder="Titel"
          enterKeyHint="next"
          autoComplete="off"
          aria-describedby={titleLength > limits.essayTitleChars * 0.8 ? "essay-title-count" : undefined}
          onChange={(event) => changeTitle(event.target.value)}
          onKeyDown={(event) => onHeadKey(event, "subtitle")}
          onBlur={() => void flush()}
        />
        {titleLength > limits.essayTitleChars * 0.8 ? (
          <p className="edhead__count" id="essay-title-count">
            <span className="num">{titleLength}</span> von <span className="num">{limits.essayTitleChars}</span> Zeichen
          </p>
        ) : null}
        <label className="visually-hidden" htmlFor="essay-subtitle">
          Untertitel (optional)
        </label>
        <textarea
          ref={subtitleRef}
          id="essay-subtitle"
          className="edsub"
          rows={1}
          value={subtitle}
          maxLength={limits.essaySubtitleChars}
          placeholder="Untertitel (optional)"
          enterKeyHint="next"
          autoComplete="off"
          aria-describedby={subtitleLength > limits.essaySubtitleChars * 0.8 ? "essay-subtitle-count" : undefined}
          onChange={(event) => changeSubtitle(event.target.value)}
          onKeyDown={(event) => onHeadKey(event, "text")}
          onBlur={() => void flush()}
        />
        {subtitleLength > limits.essaySubtitleChars * 0.8 ? (
          <p className="edhead__count" id="essay-subtitle-count">
            <span className="num">{subtitleLength}</span> von <span className="num">{limits.essaySubtitleChars}</span> Zeichen
          </p>
        ) : null}
      </div>

      <div className="edtext">
        {editor ? (
          <EditorContent editor={editor} />
        ) : (
          <div className="edtext__wait" aria-hidden="true">
            <Skeleton variant="line" width="92%" />
            <Skeleton variant="line" width="97%" />
            <Skeleton variant="line" width="61%" />
          </div>
        )}
      </div>

      <p className="visually-hidden" role="status" aria-live="polite">
        {autosave.announcement}
      </p>

      <LinkDialog open={linkDialog.open} href={linkDialog.href} onClose={() => setLinkDialog({ open: false, href: "" })} onApply={applyLink} onRemove={removeLink} />
      <FootnoteDialog
        open={noteDialog.open}
        editing={noteDialog.pos !== null}
        text={noteDialog.text}
        onClose={() => setNoteDialog({ open: false, pos: null, text: "" })}
        onApply={applyFootnote}
        onRemove={removeFootnote}
      />

      <PublishSheet
        open={publishOpen}
        onClose={() => (publishBusy ? undefined : setPublishOpen(false))}
        mode={publishMode(meta)}
        topics={topics}
        topicIds={topicIds}
        onTopicIds={changeTopics}
        checklist={checklist}
        busy={publishBusy}
        error={publishError}
        onPublish={() => void publish()}
      />

      <Dialog
        open={confirm !== null}
        onClose={() => (confirmBusy ? undefined : setConfirm(null))}
        title={asked?.title ?? ""}
        footer={
          <>
            <Button variant="quiet" onClick={() => (confirmBusy ? undefined : setConfirm(null))}>
              Abbrechen
            </Button>
            <Button variant={asked?.danger ? "danger" : "primary"} busy={confirmBusy} onClick={() => void runConfirmed()}>
              {asked?.action}
            </Button>
          </>
        }
      >
        <p className="sheet__text">{asked?.text}</p>
        {confirmError ? (
          <p className="eddialog__error" role="alert">
            {confirmError}
          </p>
        ) : null}
      </Dialog>

      <Dialog
        open={conflictOpen && conflict !== null}
        onClose={() => setConflictOpen(false)}
        title="An anderer Stelle geändert"
        size="m"
        footer={
          <>
            <Button onClick={() => (conflict ? loadState(conflict) : undefined)}>Andere Fassung laden</Button>
            <Button variant="primary" onClick={keepMine}>
              Diese Fassung behalten
            </Button>
          </>
        }
      >
        <p className="sheet__text">
          Dieser Essay wurde inzwischen in einem anderen Fenster oder auf einem anderen Gerät gespeichert
          {conflict ? ` (zuletzt am ${formatDateTime(conflict.savedAt)})` : ""}. Hier wurde nichts überschrieben.
        </p>
        <p className="sheet__text">
          Wenn du die andere Fassung lädst, geht verloren, was du hier seit dem letzten Speichern geschrieben hast. Wenn du diese Fassung behältst, ersetzt sie die andere.
        </p>
      </Dialog>

      <Dialog
        open={leave !== null}
        onClose={() => setLeave(null)}
        title="Noch nicht gespeichert"
        footer={
          <>
            <Button variant="quiet" onClick={leaveAnyway}>
              Trotzdem verlassen
            </Button>
            <Button variant="primary" onClick={() => setLeave(null)}>
              Hier bleiben
            </Button>
          </>
        }
      >
        <p className="sheet__text">{error ? error.message : "Deine letzten Änderungen sind noch nicht gespeichert."}</p>
        <p className="sheet__text">Wenn du die Seite jetzt verlässt, gehen sie verloren.</p>
      </Dialog>
    </div>
  );
}
