"use client";

/**
 * Die beweglichen Teile der Stilprobe (/stilprobe): alles, was einen Klick braucht, um seinen
 * Zustand zu zeigen. Nur für die Stilprobe gedacht – zugleich ein Beispiel, wie die Bausteine
 * in einer Client-Komponente benutzt werden.
 */
import { useEffect, useRef, useState } from "react";

import { Button, IconButton } from "./button";
import { Dialog, Sheet } from "./dialog";
import { Checkbox, Input, Textarea } from "./field";
import { Icon } from "./icon";
import { useLoginPrompt } from "./login-prompt-dialog";
import { Menu, MenuButton, MenuLabel, MenuLink, MenuSeparator } from "./menu";
import { useToast } from "./toast";
import { TopicChip, type TopicLike } from "./topic";
import { Waveform } from "./waveform";

/** Dialog (Rückfrage) und Blatt (Formular), geöffnet aus Knöpfen. */
export function OverlayDemo() {
  const [dialog, setDialog] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [tall, setTall] = useState(false);
  const toast = useToast();
  const reason = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="sp__row">
      <Button onClick={() => setDialog(true)}>Dialog öffnen</Button>
      <Button onClick={() => setSheet(true)}>Blatt öffnen</Button>
      <Button onClick={() => setTall(true)}>Hohes Blatt öffnen</Button>

      <Dialog
        open={dialog}
        onClose={() => setDialog(false)}
        title="Thinkle löschen?"
        footer={
          <>
            <Button variant="quiet" onClick={() => setDialog(false)}>
              Abbrechen
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setDialog(false);
                toast("Die Thinkle ist gelöscht.", { tone: "success" });
              }}
            >
              Löschen
            </Button>
          </>
        }
      >
        <p className="sheet__text">Die Thinkle und ihre Resonanz verschwinden für alle. Die Antworten anderer bleiben stehen. Das lässt sich nicht rückgängig machen.</p>
      </Dialog>

      <Sheet
        open={sheet}
        onClose={() => setSheet(false)}
        title="Beitrag melden"
        initialFocus={reason}
        footer={
          <>
            <Button variant="quiet" onClick={() => setSheet(false)}>
              Abbrechen
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setSheet(false);
                toast("Danke. Die Moderation sieht sich den Beitrag an.");
              }}
            >
              Melden
            </Button>
          </>
        }
      >
        <div className="form">
          <fieldset>
            <legend className="field__label">Was stimmt nicht?</legend>
            <Checkbox type="radio" name="sp-grund" label="Spam oder Werbung" defaultChecked />
            <Checkbox type="radio" name="sp-grund" label="Beleidigung oder Herabwürdigung" />
            <Checkbox type="radio" name="sp-grund" label="Etwas anderes" />
          </fieldset>
          <Textarea ref={reason} label="Was sollen wir wissen?" optional rows={3} maxLength={1000} />
        </div>
      </Sheet>

      <Sheet open={tall} onClose={() => setTall(false)} title="Themen wählen" tall size="l">
        <p className="sheet__text">Ein hohes Blatt füllt am iPhone fast den ganzen Bildschirm; sein Inhalt rollt, Kopf und Fuß bleiben stehen.</p>
        <div className="form">
          <Input label="Thema suchen" type="search" placeholder="z. B. Erkenntnis" />
          {Array.from({ length: 12 }, (_, index) => (
            <Checkbox key={index} label={`Beispielzeile ${index + 1}`} help="Damit es etwas zu rollen gibt." />
          ))}
        </div>
      </Sheet>
    </div>
  );
}

/** Meldungen am unteren Rand in allen Tönen. */
export function ToastDemo() {
  const toast = useToast();
  return (
    <div className="sp__row">
      <Button onClick={() => toast("In der Bibliothek.")}>Hinweis</Button>
      <Button onClick={() => toast("Deine Thinkle ist geteilt.", { tone: "success", action: { label: "Ansehen", href: "/stilprobe" } })}>Erfolg mit Link</Button>
      <Button onClick={() => toast("Das hat nicht geklappt. Bitte versuch es noch einmal.", { tone: "error" })}>Fehler</Button>
    </div>
  );
}

/** Die Einladung für Gäste als Dialog. */
export function LoginPromptDemo() {
  const askLogin = useLoginPrompt();
  return (
    <div className="sp__row">
      <Button onClick={() => askLogin("Um Resonanz zu geben, brauchst du ein Konto.")}>Als Gast Resonanz geben</Button>
    </div>
  );
}

/** Ein Menü mit Links, Aktionen und einer gefährlichen Aktion. */
export function MenuDemo() {
  const toast = useToast();
  return (
    <div className="sp__row">
      <Menu label="Mehr zu dieser Thinkle" trigger={<Icon name="mehr" />} triggerClassName="iconbtn" align="start">
        <MenuLabel>Diese Thinkle</MenuLabel>
        <MenuButton icon="link" onClick={() => toast("Link kopiert.")}>
          Link kopieren
        </MenuButton>
        <MenuLink href="/stilprobe" icon="bearbeiten">
          Bearbeiten
        </MenuLink>
        <MenuButton icon="melden" onClick={() => toast("Danke. Die Moderation sieht sich den Beitrag an.")}>
          Melden
        </MenuButton>
        <MenuSeparator />
        <MenuButton icon="loeschen" danger onClick={() => toast("Die Thinkle ist gelöscht.", { tone: "success" })}>
          Löschen
        </MenuButton>
      </Menu>
      <Menu label="Sortierung" trigger={<>Sortierung</>} triggerClassName="btn btn--secondary btn--s" align="start">
        <MenuLink href="/stilprobe" current>
          Neueste zuerst
        </MenuLink>
        <MenuLink href="/stilprobe">Meiste Resonanz</MenuLink>
      </Menu>
    </div>
  );
}

/** Umschalter: Resonanz, Folgen, Bibliothek, Themen wählen, laufende Aktion. */
export function ToggleDemo({ topics }: { topics: TopicLike[] }) {
  const [resonance, setResonance] = useState(false);
  const [following, setFollowing] = useState(false);
  const [saved, setSaved] = useState(true);
  const [picked, setPicked] = useState<string[]>(topics.slice(0, 1).map((topic) => topic.slug));
  const [busy, setBusy] = useState(false);
  const count = 248 + (resonance ? 1 : 0);
  return (
    <>
      <div className="sp__row">
        <button type="button" className="reso" aria-pressed={resonance} aria-label={resonance ? `Resonanz zurücknehmen. Jetzt ${count} Resonanz.` : `Resonanz geben. Bisher ${count} Resonanz.`} onClick={() => setResonance(!resonance)}>
          <span className="reso__orb glass glass--s">
            <span className="num">{count}</span>
          </span>{" "}
          Resonanz
        </button>
        <button type="button" className="btn btn--follow" aria-pressed={following} onClick={() => setFollowing(!following)}>
          {following ? "Du folgst" : "Folgen"}
        </button>
        <IconButton icon="bibliothek" label={saved ? "Aus der Bibliothek entfernen" : "In die Bibliothek"} pressed={saved} onClick={() => setSaved(!saved)} />
        <Button
          variant="primary"
          busy={busy}
          onClick={() => {
            if (busy) return;
            setBusy(true);
            window.setTimeout(() => setBusy(false), 2400);
          }}
        >
          Teilen
        </Button>
      </div>
      <div className="chips" role="group" aria-label="Themen wählen">
        {topics.map((topic) => (
          <TopicChip
            key={topic.slug}
            topic={topic}
            pressed={picked.includes(topic.slug)}
            onClick={() => setPicked((current) => (current.includes(topic.slug) ? current.filter((slug) => slug !== topic.slug) : [...current, topic.slug]))}
          />
        ))}
      </div>
    </>
  );
}

/** Abspieler mit Wellenform: der Fortschritt wandert durch die Balken. */
export function PlayerDemo() {
  const [progress, setProgress] = useState(0.35);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearInterval(timer.current);
    },
    [],
  );
  function toggle() {
    if (timer.current !== null) {
      window.clearInterval(timer.current);
      timer.current = null;
      setPlaying(false);
      return;
    }
    setPlaying(true);
    timer.current = window.setInterval(() => setProgress((value) => (value >= 1 ? 0 : Math.min(1, value + 0.02))), 120);
  }
  return (
    <div className="player">
      <button type="button" className="player__btn" aria-label={playing ? "Pause" : "Audio abspielen, 1 Minute 42"} onClick={toggle}>
        <Icon name={playing ? "pause" : "play"} />
      </button>
      <Waveform seed="stilprobe" bars={46} progress={progress} />
      <span className="player__time num">1:42</span>
    </div>
  );
}
