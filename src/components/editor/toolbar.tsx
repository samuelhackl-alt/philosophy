"use client";

import { type Editor, useEditorState } from "@tiptap/react";
import { type KeyboardEvent, type MouseEvent, useRef, useState, useSyncExternalStore } from "react";

import { cx } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icon";

type ToolbarProps = {
  editor: Editor | null;
  onLink: () => void;
  onFootnote: () => void;
};

type Tool = {
  key: string;
  label: string;
  icon: IconName;
  /** Tastenkürzel für den Hinweis am Knopf; „Mod“ wird zu ⌘ oder Strg */
  keys?: string;
  small?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  run: () => void;
  /** Trennstrich vor diesem Knopf */
  gap?: boolean;
};

function isApple(): boolean {
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
}
const noSubscription = () => () => {};

function keysText(keys: string | undefined, apple: boolean): string {
  if (!keys) return "";
  return keys
    .split("-")
    .map((part) => (part === "Mod" ? (apple ? "⌘" : "Strg") : part === "Alt" ? (apple ? "⌥" : "Alt") : part === "Shift" ? (apple ? "⇧" : "Umschalt") : part.toUpperCase()))
    .join(apple ? "" : "+");
}

type ActiveState = {
  h2: boolean;
  h3: boolean;
  bold: boolean;
  italic: boolean;
  link: boolean;
  quote: boolean;
  bullets: boolean;
  numbers: boolean;
  code: boolean;
  codeBlock: boolean;
  footnote: boolean;
  canUndo: boolean;
  canRedo: boolean;
};

function readActive(instance: Editor): ActiveState {
  return {
    h2: instance.isActive("heading", { level: 2 }),
    h3: instance.isActive("heading", { level: 3 }),
    bold: instance.isActive("bold"),
    italic: instance.isActive("italic"),
    link: instance.isActive("link"),
    quote: instance.isActive("blockquote"),
    bullets: instance.isActive("bulletList"),
    numbers: instance.isActive("orderedList"),
    code: instance.isActive("code"),
    codeBlock: instance.isActive("codeBlock"),
    footnote: instance.isActive("footnote"),
    canUndo: instance.can().undo(),
    canRedo: instance.can().redo(),
  };
}

/**
 * Die Werkzeugleiste des Editors. Am Telefon rollt sie seitlich, statt umzubrechen. Mit der
 * Tastatur ist sie eine Station (Tab), darin bewegen die Pfeiltasten. Die Knöpfe nehmen dem
 * Text beim Antippen nicht den Fokus – das Bildschirm-Keyboard bleibt offen.
 * Solange der Editor noch lädt, stehen die Werkzeuge schon da, aber ohne Wirkung.
 */
export function Toolbar({ editor, onLink, onFootnote }: ToolbarProps) {
  return editor ? <LiveToolbar editor={editor} onLink={onLink} onFootnote={onFootnote} /> : <ToolbarView editor={null} active={null} onLink={onLink} onFootnote={onFootnote} />;
}

/** Liest mit, was an der Schreibmarke gilt (fett, Überschrift …) – nur diese Leiste rendert dann neu. */
function LiveToolbar({ editor, onLink, onFootnote }: ToolbarProps & { editor: Editor }) {
  const active = useEditorState({ editor, selector: ({ editor: instance }) => readActive(instance) });
  return <ToolbarView editor={editor} active={active} onLink={onLink} onFootnote={onFootnote} />;
}

function ToolbarView({ editor, active, onLink, onFootnote }: ToolbarProps & { active: ActiveState | null }) {
  const barRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  // Auf dem Server ist das Gerät unbekannt; erst im Browser stehen die passenden Kürzel da.
  const apple = useSyncExternalStore(noSubscription, isApple, () => false);

  const ready = editor !== null && active !== null;
  const chain = () => editor!.chain().focus();
  const inCode = Boolean(active?.codeBlock);

  /** „Code“: eine Auswahl im Satz wird zu Code im Satz, sonst wird der Absatz zum Code-Block. */
  function toggleCode() {
    if (!editor) return;
    if (editor.isActive("codeBlock")) chain().toggleCodeBlock().run();
    else if (editor.isActive("code") || !editor.state.selection.empty) chain().toggleCode().run();
    else chain().toggleCodeBlock().run();
  }

  const tools: Tool[] = [
    { key: "h2", label: "Überschrift", icon: "ueberschrift", keys: "Mod-Alt-2", pressed: active?.h2, run: () => chain().toggleHeading({ level: 2 }).run() },
    { key: "h3", label: "Zwischenüberschrift", icon: "ueberschrift", small: true, keys: "Mod-Alt-3", pressed: active?.h3, run: () => chain().toggleHeading({ level: 3 }).run() },
    { key: "bold", label: "Fett", icon: "fett", keys: "Mod-B", pressed: active?.bold, disabled: inCode, gap: true, run: () => chain().toggleBold().run() },
    { key: "italic", label: "Kursiv", icon: "kursiv", keys: "Mod-I", pressed: active?.italic, disabled: inCode, run: () => chain().toggleItalic().run() },
    { key: "link", label: "Link", icon: "link", keys: "Mod-K", pressed: active?.link, disabled: inCode, run: onLink },
    { key: "quote", label: "Zitat", icon: "zitat", keys: "Mod-Shift-B", pressed: active?.quote, gap: true, run: () => chain().toggleBlockquote().run() },
    { key: "bullets", label: "Liste", icon: "liste", keys: "Mod-Shift-8", pressed: active?.bullets, run: () => chain().toggleBulletList().run() },
    { key: "numbers", label: "Nummerierte Liste", icon: "nummern", keys: "Mod-Shift-7", pressed: active?.numbers, run: () => chain().toggleOrderedList().run() },
    { key: "rule", label: "Trennlinie", icon: "trenner", disabled: inCode, run: () => chain().setHorizontalRule().run() },
    { key: "code", label: "Code", icon: "code", keys: "Mod-E", pressed: Boolean(active?.code || active?.codeBlock), run: toggleCode },
    { key: "footnote", label: active?.footnote ? "Fußnote bearbeiten" : "Fußnote", icon: "fussnote", keys: "Mod-Alt-F", pressed: active?.footnote, disabled: inCode, run: onFootnote },
    { key: "undo", label: "Rückgängig", icon: "rueckgaengig", keys: "Mod-Z", disabled: !active?.canUndo, gap: true, run: () => chain().undo().run() },
    { key: "redo", label: "Wiederholen", icon: "wiederholen", keys: "Mod-Shift-Z", disabled: !active?.canRedo, run: () => chain().redo().run() },
  ];

  function focusTool(index: number) {
    const buttons = barRef.current?.querySelectorAll<HTMLButtonElement>("button");
    if (!buttons || buttons.length === 0) return;
    const next = (index + buttons.length) % buttons.length;
    setCurrent(next);
    buttons[next]?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowRight") focusTool(current + 1);
    else if (event.key === "ArrowLeft") focusTool(current - 1);
    else if (event.key === "Home") focusTool(0);
    else if (event.key === "End") focusTool(tools.length - 1);
    else if (event.key === "Escape") editor?.commands.focus();
    else return;
    event.preventDefault();
  }

  // Der Text behält Fokus und Auswahl, wenn ein Werkzeug mit Maus oder Finger gewählt wird.
  function keepFocus(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
  }

  return (
    <div ref={barRef} className="edtools" role="toolbar" aria-label="Text formatieren" aria-orientation="horizontal" onKeyDown={onKeyDown}>
      {tools.map((tool, index) => {
        const off = !ready || Boolean(tool.disabled);
        const hint = keysText(tool.keys, apple);
        return (
          <button
            key={tool.key}
            type="button"
            className={cx("edtool", tool.gap && "edtool--gap")}
            aria-label={tool.label}
            aria-pressed={tool.pressed === undefined ? undefined : Boolean(tool.pressed)}
            aria-disabled={off || undefined}
            aria-keyshortcuts={tool.keys ? tool.keys.replace("Mod", apple ? "Meta" : "Control").replaceAll("-", "+") : undefined}
            title={hint ? `${tool.label} (${hint})` : tool.label}
            tabIndex={index === current ? 0 : -1}
            onMouseDown={keepFocus}
            onFocus={() => setCurrent(index)}
            onClick={() => {
              if (!off) tool.run();
            }}
          >
            <Icon name={tool.icon} size={tool.small ? "s" : undefined} />
          </button>
        );
      })}
    </div>
  );
}
