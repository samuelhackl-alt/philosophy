"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef, useState } from "react";

import { Rings } from "@/components/post/rings";
import { cx, vars } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { hashString } from "@/components/ui/seed";
import { waveValues } from "@/components/ui/waveform";
import { resamplePeaks } from "@/lib/media/peaks";

import { type BubbleItem, bubbleName } from "./item";
import {
  type BubbleFit,
  type BubbleFonts,
  type FieldNode,
  type Measure,
  DRIFT,
  bubbleBase,
  createNodes,
  fieldCapacity,
  fitBubble,
  pack,
  resonanceRange,
  step,
} from "./layout";

type BubbleFieldProps = {
  /** Die Beiträge in der Reihenfolge des Stroms (siehe `toBubbleItems`). */
  items: BubbleItem[];
  /** Die leere Blase „Dein Gedanke?“ – führt zum Erstellen. Ohne Angabe gibt es sie nicht. */
  invite?: { href: string } | null;
  /** Was das Feld zeigt – wird vorgelesen */
  label?: string;
  className?: string;
};

type Entry = { key: string; item: BubbleItem | null };

/** Stand nach dem Packen: welche Blasen Platz haben und wie ihr Text gesetzt ist. */
type FieldView = { ready: "enter" | "still"; fits: Array<BubbleFit | null> };

/** Kleinster Maßstab, in dem Text in einer Blase noch gut lesbar ist. */
const MIN_SCALE = 0.8;

/** Textbreiten über eine unsichtbare Zeichenfläche, mit Gedächtnis. */
function createMeasure(): Measure {
  const context = document.createElement("canvas").getContext("2d");
  const cache = new Map<string, number>();
  return (text, font) => {
    const key = `${font}|${text}`;
    let width = cache.get(key);
    if (width === undefined) {
      if (context) {
        context.font = font;
        width = context.measureText(text).width;
      } else {
        width = text.length * 6.5;
      }
      cache.set(key, width);
    }
    return width;
  };
}

/** Wartet, bis die Schriften da sind (höchstens 2,5 s) – erst dann stimmen die Textbreiten. */
function fontsLoaded(fonts: BubbleFonts): Promise<unknown> {
  if (!document.fonts?.load) return Promise.resolve();
  const sample = "Größe ı";
  const loading = Promise.all([document.fonts.load(`400 13px ${fonts.thought}`, sample), document.fonts.load(`500 13px ${fonts.ui}`, sample), document.fonts.load(`600 13px ${fonts.ui}`, sample)]);
  const timeout = new Promise((resolve) => window.setTimeout(resolve, 2500));
  return Promise.race([loading, timeout]).catch(() => undefined);
}

/**
 * Das Blasenfeld: Thinkles als Seifenblasen, dicht gepackt und sanft in Bewegung. Größe =
 * Resonanz, Farbton = erstes Thema. Jede Blase ist ein Link zum Beitrag; man kann sie mit dem
 * Finger oder der Maus anstupsen und ziehen, die anderen machen Platz.
 *
 * Die Höhe des Felds steht im Stylesheet (.bubblefield) und ist damit schon auf dem Server
 * reserviert. Bewegt wird nur, solange das Feld zu sehen ist; bei „weniger Bewegung“ steht es
 * still. Ohne Skript und für Screenreader ist es eine Liste von Links.
 */
export function BubbleField({ items, invite = null, label = "Thinkles als Blasen", className }: BubbleFieldProps) {
  const fieldRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [view, setView] = useState<FieldView | null>(null);

  const entries: Entry[] = items.map((item) => ({ key: item.id, item }));
  if (invite) entries.push({ key: "einladung", item: null });

  // Ändert sich die Auswahl (anderer Reiter, neue Resonanz), wird neu gepackt.
  const signature = `${items.map((item) => `${item.id}:${item.resonance}`).join(",")}|${invite ? "1" : "0"}`;
  const itemsRef = useRef(items);
  const hasInviteRef = useRef(Boolean(invite));
  useEffect(() => {
    itemsRef.current = items;
    hasInviteRef.current = Boolean(invite);
  });

  useEffect(() => {
    const field = fieldRef.current;
    const list = listRef.current;
    if (!field || !list) return;

    const source = itemsRef.current;
    const hasInvite = hasInviteRef.current;
    const total = source.length + (hasInvite ? 1 : 0);
    if (total === 0) return;

    const range = resonanceRange(source.map((item) => item.resonance));
    const bases = source.map((item) => bubbleBase(item.resonance, item.kind, range));
    if (hasInvite) bases.push(bubbleBase(0, "invite", range));

    const rootStyle = getComputedStyle(document.documentElement);
    const fonts: BubbleFonts = {
      thought: rootStyle.getPropertyValue("--font-thought").trim() || "serif",
      ui: rootStyle.getPropertyValue("--font-ui").trim() || "sans-serif",
    };
    const measure = createMeasure();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const isStill = () => reduce.matches || document.documentElement.classList.contains("is-still");

    const elements = Array.from(list.querySelectorAll<HTMLElement>(".bubble"));
    let size = { width: 0, height: 0 };
    /** Rechengrößen der sichtbaren Blasen und ihr Platz in `entries` */
    let nodes: FieldNode[] = [];
    let shown: number[] = [];
    let ready = false;
    let fontsReady = false;
    let visible = true;
    let frame = 0;
    let disposed = false;
    let resizeTimer = 0;
    let suppressTimer = 0;
    let suppress: Element | null = null;
    let drag: { node: FieldNode; element: HTMLElement; id: number; ox: number; oy: number; sx: number; sy: number; moved: boolean; tx: number; ty: number } | null = null;
    const started = performance.now();

    /** Die ersten Blasen des Stroms; die Einladung ist immer dabei. */
    function choose(count: number): number[] {
      const posts = Math.min(source.length, hasInvite ? count - 1 : count);
      const picked = Array.from({ length: Math.max(0, posts) }, (_, index) => index);
      if (hasInvite) picked.push(source.length);
      return picked;
    }

    function render(): void {
      for (let index = 0; index < nodes.length; index++) {
        const node = nodes[index]!;
        const element = elements[shown[index]!];
        if (element) element.style.transform = `translate3d(${(node.x - node.r).toFixed(2)}px,${(node.y - node.r).toFixed(2)}px,0)`;
      }
    }

    /** Misst das Feld, packt die Blasen und setzt ihren Text. false: das Feld ist gerade nicht zu sehen. */
    function layout(): boolean {
      const width = field!.clientWidth;
      const height = field!.clientHeight;
      if (!width || !height) return false;
      size = { width, height };

      let count = Math.min(total, fieldCapacity(width, height));
      for (;;) {
        shown = choose(count);
        nodes = createNodes(
          shown.map((index) => bases[index]!),
          "drift",
        );
        const result = pack(nodes, size);
        if ((result.ok && result.scale >= MIN_SCALE) || count <= 3) break;
        count--;
      }

      const fits: Array<BubbleFit | null> = new Array<BubbleFit | null>(total).fill(null);
      shown.forEach((entryIndex, index) => {
        const node = nodes[index]!;
        const element = elements[entryIndex];
        if (element) element.style.setProperty("--d", `${node.r * 2}px`);
        const item = source[entryIndex];
        if (item) {
          fits[entryIndex] = fitBubble(
            node.r,
            { who: item.who, text: item.text, media: item.mediaLabel ? { wave: item.kind === "audio", label: item.mediaLabel } : null },
            fonts,
            measure,
          );
        }
      });
      render();
      const visibleSet = new Set(shown);
      // Die Einladung hat keinen gesetzten Text; sie zählt als „hat Platz“, sobald sie gewählt ist.
      setView((previous) => ({
        ready: previous?.ready ?? (isStill() ? "still" : "enter"),
        fits: fits.map((fit, index) => (visibleSet.has(index) ? (fit ?? EMPTY_FIT) : null)),
      }));
      return true;
    }

    function tick(now: number): void {
      frame = 0;
      if (disposed) return;
      const still = isStill();
      const moving = step(nodes, size, now - started, drag && drag.moved ? { node: drag.node, x: drag.tx, y: drag.ty } : null, still ? 0 : DRIFT);
      render();
      if (visible && !document.hidden && (!still || drag || moving > 0.05)) frame = requestAnimationFrame(tick);
    }
    function start(): void {
      if (!frame && ready && !disposed && visible && !document.hidden) frame = requestAnimationFrame(tick);
    }

    /* Zeiger: eine Blase ziehen, die anderen machen Platz; ein Tipp folgt weiter dem Link. */
    function onPointerDown(event: PointerEvent): void {
      if (event.button > 0 || !ready) return;
      const element = (event.target as Element | null)?.closest<HTMLElement>(".bubble");
      if (!element) return;
      const index = shown.findIndex((entryIndex) => elements[entryIndex] === element);
      const node = nodes[index];
      if (!node) return;
      const box = field!.getBoundingClientRect();
      drag = { node, element, id: event.pointerId, ox: event.clientX - box.left - node.x, oy: event.clientY - box.top - node.y, sx: event.clientX, sy: event.clientY, moved: false, tx: node.x, ty: node.y };
    }
    function onPointerMove(event: PointerEvent): void {
      if (!drag || event.pointerId !== drag.id) return;
      if (!drag.moved && Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) > 7) {
        drag.moved = true;
        drag.element.classList.add("is-held");
        try {
          drag.element.setPointerCapture(drag.id);
        } catch {
          // Der Zeiger ist schon wieder los – dann eben ohne Festhalten.
        }
      }
      if (drag.moved) {
        const box = field!.getBoundingClientRect();
        drag.tx = event.clientX - box.left - drag.ox;
        drag.ty = event.clientY - box.top - drag.oy;
        if (event.cancelable && event.pointerType === "mouse") event.preventDefault();
        start();
      }
    }
    function onRelease(event: PointerEvent): void {
      if (!drag || event.pointerId !== drag.id) return;
      drag.element.classList.remove("is-held");
      if (drag.moved) {
        // Nach dem Ziehen folgt kein Sprung zum Beitrag.
        suppress = drag.element;
        window.clearTimeout(suppressTimer);
        suppressTimer = window.setTimeout(() => {
          suppress = null;
        }, 400);
      }
      drag = null;
      start();
    }
    function onClickCapture(event: MouseEvent): void {
      const element = (event.target as Element | null)?.closest(".bubble");
      if (element && element === suppress) {
        event.preventDefault();
        event.stopPropagation();
        suppress = null;
      }
    }
    function onDragStart(event: DragEvent): void {
      event.preventDefault();
    }
    function onVisibility(): void {
      if (!document.hidden) start();
    }
    function onMotionChange(): void {
      start();
    }

    list.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onRelease);
    window.addEventListener("pointercancel", onRelease);
    list.addEventListener("click", onClickCapture, true);
    list.addEventListener("dragstart", onDragStart);
    document.addEventListener("visibilitychange", onVisibility);
    reduce.addEventListener?.("change", onMotionChange);

    let intersection: IntersectionObserver | null = null;
    if ("IntersectionObserver" in window) {
      intersection = new IntersectionObserver(
        (records) => {
          visible = records[records.length - 1]?.isIntersecting ?? true;
          if (visible) start();
        },
        { rootMargin: "80px" },
      );
      intersection.observe(field);
    }

    let resize: ResizeObserver | null = null;
    let lastWidth = 0;
    let lastHeight = 0;
    function relayout(): void {
      if (disposed) return;
      if (layout()) {
        ready = true;
        lastWidth = size.width;
        lastHeight = size.height;
        start();
      }
    }
    if ("ResizeObserver" in window) {
      resize = new ResizeObserver(() => {
        if (!fontsReady) return;
        const width = field.clientWidth;
        const height = field.clientHeight;
        // Kleine Sprünge der Höhe kommen von der ein- und ausfahrenden Leiste in Safari.
        if (Math.abs(width - lastWidth) < 2 && Math.abs(height - lastHeight) < 24) return;
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(relayout, ready ? 120 : 0);
      });
      resize.observe(field);
    }

    void fontsLoaded(fonts).then(() => {
      if (disposed) return;
      fontsReady = true;
      relayout();
    });

    return () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(resizeTimer);
      window.clearTimeout(suppressTimer);
      intersection?.disconnect();
      resize?.disconnect();
      list.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onRelease);
      window.removeEventListener("pointercancel", onRelease);
      list.removeEventListener("click", onClickCapture, true);
      list.removeEventListener("dragstart", onDragStart);
      document.removeEventListener("visibilitychange", onVisibility);
      reduce.removeEventListener?.("change", onMotionChange);
    };
  }, [signature]);

  if (entries.length === 0) return null;

  return (
    <div className={cx("bubblefield", className)} ref={fieldRef} data-ready={view?.ready}>
      <ul className="bubblefield__list" ref={listRef} aria-label={label}>
        {entries.map((entry, index) => {
          const fit = view ? (view.fits[index] ?? null) : null;
          const hidden = view !== null && fit === null;
          return (
            <li key={entry.key} className="bubblefield__item" hidden={hidden}>
              {entry.item ? <Bubble item={entry.item} index={index} fit={fit} /> : <InviteBubble href={invite?.href ?? "/neu"} index={index} fitted={fit !== null} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Platzhalter für Blasen ohne gesetzten Text (die Einladung). */
const EMPTY_FIT: BubbleFit = {
  textSize: 12,
  lineHeight: 14.5,
  who: "",
  whoSize: 12,
  whoLineHeight: 15,
  whoGap: 2,
  mediaHeight: 0,
  mediaGap: 0,
  mediaSize: 12,
  mediaLabel: false,
  bars: 11,
  lines: [],
  hyphenated: [],
  joined: [],
  cut: false,
};

function Bubble({ item, index, fit }: { item: BubbleItem; index: number; fit: BubbleFit | null }) {
  const bars = fit?.bars ?? 11;
  // Was in der Blase steht, entscheidet das Feld nach ihrer Größe: Name ganz, gekürzt oder gar nicht,
  // Dauer mit oder ohne Zahl. Vor dem Setzen (und ohne Skript) steht alles da.
  const who = fit ? fit.who : item.who;
  const showMediaLabel = fit ? fit.mediaLabel : true;
  const style = vars({ "--i": index, "--rot": hashString(item.id) % 360, ...(item.hue === null ? {} : { "--h": item.hue }) });
  return (
    <Link
      className={cx("bubble", `bubble--${item.kind}`, item.poster && "bubble--poster")}
      href={item.href}
      style={style}
      aria-label={bubbleName(item, fit)}
      draggable={false}
      data-kind={item.kind}
      data-fit={fit ? "" : undefined}
    >
      <span className="bubble__glass glass">
        {item.poster ? (
          <span className="bubble__poster" aria-hidden="true">
            {/* Das Standbild kommt vom eigenen Server (/media/<id>/poster) und ist schon verkleinert. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={item.poster} alt="" loading="lazy" decoding="async" draggable={false} />
          </span>
        ) : null}
        {item.kind === "essay" ? <Rings seed={item.id} width={140} height={140} k={22} cx={0.8} cy={0.14} anchor="xMidYMid" className="bubble__rings" /> : null}
        <span className="bubble__in" aria-hidden="true">
          {/* Die Leerzeichen zwischen den Teilen sieht man nicht (Flex). Sie trennen die Wörter für alles,
              was den sichtbaren Text mit dem Namen der Blase vergleicht (Sprachsteuerung, Prüfwerkzeuge). */}
          {who ? (
            <span className="bubble__who" style={fit ? { fontSize: fit.whoSize, lineHeight: `${fit.whoLineHeight}px`, marginBottom: fit.whoGap } : undefined}>
              {who}
            </span>
          ) : null}{" "}
          {item.mediaLabel ? (
            <span className="bubble__media" style={fit ? { height: fit.mediaHeight, marginBottom: fit.mediaGap } : undefined}>
              {item.kind === "audio" ? (
                <>
                  <Icon name="play" />
                  <span className="miniwave">
                    {(item.peaks ? resamplePeaks(item.peaks, bars) : waveValues(item.id, bars)).map((value, bar) => (
                      <i key={bar} style={vars({ "--v": Math.max(0.12, value).toFixed(2) })} />
                    ))}
                  </span>
                </>
              ) : item.kind === "video" ? (
                <span className="minivid">
                  <Icon name="play" />
                </span>
              ) : (
                <Icon name="essay" />
              )}
              {showMediaLabel ? <span className="num">{item.mediaLabel}</span> : null}
            </span>
          ) : null}{" "}
          {fit ? (
            fit.lines.map((line, lineIndex) => {
              // Ein getrenntes Wort: der Trennstrich kommt aus dem Stylesheet, damit das Wort im Text ganz bleibt.
              // Eine Adresse läuft ohne Strich weiter – auch zwischen ihren Zeilen steht kein Leerzeichen.
              const hyphenated = fit.hyphenated[lineIndex] === true;
              const runsOn = hyphenated || fit.joined[lineIndex] === true;
              return (
                <Fragment key={lineIndex}>
                  <span className={cx("bubble__ln", hyphenated && "bubble__ln--hy")} style={{ fontSize: fit.textSize, lineHeight: `${fit.lineHeight}px` }}>
                    {hyphenated ? line.slice(0, -1) : line}
                  </span>
                  {runsOn ? null : " "}
                </Fragment>
              );
            })
          ) : (
            <span className="bubble__text">{item.text}</span>
          )}
        </span>
      </span>
    </Link>
  );
}

function InviteBubble({ href, index, fitted }: { href: string; index: number; fitted: boolean }) {
  return (
    <Link
      className="bubble bubble--invite"
      href={href}
      style={vars({ "--i": index, "--rot": 170 })}
      aria-label="Dein Gedanke? Thinkle erstellen: Was geht dir durch den Kopf?"
      draggable={false}
      data-kind="invite"
      data-fit={fitted ? "" : undefined}
    >
      <span className="bubble__glass glass">
        <span className="bubble__in" aria-hidden="true">
          <span className="bubble__plus">
            <Icon name="plus" />
          </span>
          <span className="bubble__label">
            Dein
            <br />
            Gedanke?
          </span>
        </span>
      </span>
    </Link>
  );
}
